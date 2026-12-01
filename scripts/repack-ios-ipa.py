#!/usr/bin/env python3
"""流式重打包与校验 iOS .ipa，可更新 bundle、资源和版本号，同时保留条目元数据。"""

from __future__ import annotations

import argparse
import copy
import datetime
import json
import os
import pathlib
import plistlib
import re
import shutil
import struct
import sys
import time
import zipfile
from typing import Any

# Hermes bytecode header: 8-byte magic + 4-byte little-endian uint32 version.
HERMES_MAGIC = bytes.fromhex("c61fbc03c103191f")
HERMES_HEADER_LEN = 12

UNIX_CREATE_SYSTEM = 3
UNIX_FILE_ATTR_0644 = 0o100644 << 16
UNIX_DIR_ATTR_0755 = (0o040755 << 16) | 0x10
COPY_CHUNK_SIZE = 1024 * 1024

PRECOMPRESSED_EXTENSIONS = frozenset(
    {
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".webp",
        ".heic",
        ".mp4",
        ".m4a",
        ".mp3",
        ".aac",
        ".mov",
        ".zip",
        ".gz",
        ".br",
        ".woff2",
    }
)


class RepackError(RuntimeError):
    """可预期且应直接向用户汇报的重打包或校验错误。"""


def format_hex(data: bytes) -> str:
    return " ".join(f"{b:02x}" for b in data)


def parse_hermes_header(header: bytes, label: str) -> tuple[bytes, int]:
    if len(header) < HERMES_HEADER_LEN:
        raise RepackError(
            f"{label} 长度不足 {HERMES_HEADER_LEN} 字节（实际 {len(header)} 字节），不是合法的 Hermes 字节码文件。"
        )
    prefix = header[:HERMES_HEADER_LEN]
    if prefix[:8] != HERMES_MAGIC:
        raise RepackError(
            f"{label} 不是 Hermes 字节码（可能仍为未编译的纯 JS bundle）。"
            f"期望魔数：{format_hex(HERMES_MAGIC)}，实际前 12 字节：{format_hex(prefix)}"
        )
    (version,) = struct.unpack("<I", prefix[8:12])
    return prefix, version


def read_file_head(path: pathlib.Path, length: int = HERMES_HEADER_LEN) -> bytes:
    with path.open("rb") as fh:
        return fh.read(length)


def read_zip_entry_head(zf: zipfile.ZipFile, name: str, length: int = HERMES_HEADER_LEN) -> bytes:
    with zf.open(name, "r") as fh:
        return fh.read(length)


def strip_zip64_extra(extra: bytes) -> bytes:
    """移除原条目中的 ZIP64 扩展块（0x0001），避免重压缩后尺寸字段冲突。"""
    if not extra:
        return b""
    out = bytearray()
    pos = 0
    total = len(extra)
    while pos + 4 <= total:
        header_id, data_size = struct.unpack_from("<HH", extra, pos)
        end = pos + 4 + data_size
        if end > total:
            return bytes(extra)
        if header_id != 0x0001:
            out.extend(extra[pos:end])
        pos = end
    return bytes(out)


def safe_zip_date_time(date_time: tuple[int, int, int, int, int, int]) -> tuple[int, int, int, int, int, int]:
    if not date_time or date_time[0] < 1980:
        return (1980, 1, 1, 0, 0, 0)
    return date_time


def now_zip_date_time() -> tuple[int, int, int, int, int, int]:
    now = datetime.datetime.now()
    if now.year < 1980:
        return (1980, 1, 1, 0, 0, 0)
    return (now.year, now.month, now.day, now.hour, now.minute, now.second)


def clone_zip_info(info: zipfile.ZipInfo) -> zipfile.ZipInfo:
    cloned = zipfile.ZipInfo(
        filename=info.filename,
        date_time=safe_zip_date_time(info.date_time),
    )
    cloned.compress_type = info.compress_type
    cloned.comment = info.comment
    cloned.extra = strip_zip64_extra(info.extra)
    cloned.create_system = info.create_system
    cloned.create_version = info.create_version
    cloned.extract_version = info.extract_version
    cloned.reserved = info.reserved
    # Clear data-descriptor flag (bit 3) so newly written headers stay self-consistent.
    cloned.flag_bits = info.flag_bits & ~0x08
    cloned.volume = info.volume
    cloned.internal_attr = info.internal_attr
    cloned.external_attr = info.external_attr
    return cloned


def copy_compressed_entry(
    zin: zipfile.ZipFile, zout: zipfile.ZipFile, info: zipfile.ZipInfo, end_offset: int
) -> None:
    if zin.fp is None or zout.fp is None:
        raise RepackError("IPA 文件已关闭。")
    # Keep the local header and data descriptor together with the compressed bytes.
    # ZipFile writes a new central directory from these relocated entries when closed.
    moved = copy.copy(info)
    moved.extra = strip_zip64_extra(moved.extra)
    zout.fp.seek(zout.start_dir)
    moved.header_offset = zout.fp.tell()
    zin.fp.seek(info.header_offset)
    remaining = end_offset - info.header_offset
    if remaining < info.compress_size + 30:
        raise RepackError(f"ZIP 条目边界损坏：{info.filename}")
    while remaining > 0:
        chunk = zin.fp.read(min(remaining, COPY_CHUNK_SIZE))
        if not chunk:
            raise RepackError(f"ZIP 条目提前结束：{info.filename}")
        zout.fp.write(chunk)
        remaining -= len(chunk)
    zout.start_dir = zout.fp.tell()
    zout.filelist.append(moved)
    zout.NameToInfo[moved.filename] = moved


def is_unix_symlink(info: zipfile.ZipInfo) -> bool:
    return ((info.external_attr >> 16) & 0o170000) == 0o120000


def is_unix_executable(info: zipfile.ZipInfo) -> bool:
    if info.is_dir() or is_unix_symlink(info):
        return False
    return bool((info.external_attr >> 16) & 0o111)


def detect_app_dir(infos: list[zipfile.ZipInfo]) -> str:
    app_names: set[str] = set()
    for info in infos:
        parts = info.filename.split("/")
        if len(parts) >= 2 and parts[0] == "Payload" and parts[1].endswith(".app"):
            app_names.add(parts[1])
    if not app_names:
        raise RepackError("未在 IPA 中找到 Payload/<App>.app/ 目录。")
    if len(app_names) > 1:
        names = ", ".join(sorted(app_names))
        raise RepackError(f"IPA 中存在多个 .app 目录，无法确定目标应用：{names}")
    app_name = next(iter(app_names))
    return f"Payload/{app_name}/"


def decode_info_plist(raw: bytes, plist_name: str) -> dict[str, Any]:
    try:
        data = plistlib.loads(raw)
    except Exception as exc:
        raise RepackError(f"解析 {plist_name} 失败：{exc}") from exc
    if not isinstance(data, dict):
        raise RepackError(f"{plist_name} 的根节点必须是字典。")
    return data


def read_info_plist(zf: zipfile.ZipFile, app_dir: str) -> dict[str, Any]:
    plist_name = f"{app_dir}Info.plist"
    try:
        raw = zf.read(plist_name)
    except KeyError:
        return {}
    return decode_info_plist(raw, plist_name)


def resolve_executable_arcname(app_dir: str, info_plist: dict[str, Any]) -> str:
    app_name = app_dir.rstrip("/").split("/")[-1]
    fallback = app_name[:-4] if app_name.endswith(".app") else app_name
    executable = info_plist.get("CFBundleExecutable")
    if isinstance(executable, str) and executable.strip():
        return f"{app_dir}{executable.strip()}"
    return f"{app_dir}{fallback}"


def is_asset_entry(filename: str, app_dir: str) -> bool:
    assets_prefix = f"{app_dir}assets/"
    return filename == assets_prefix or filename == assets_prefix.rstrip("/") or filename.startswith(assets_prefix)


def collect_preserved_unix_attrs(
    infos: list[zipfile.ZipInfo],
    app_dir: str,
    replace_assets: bool,
) -> dict[str, tuple[int, int]]:
    bundle_arcname = f"{app_dir}main.jsbundle"
    preserved: dict[str, tuple[int, int]] = {}
    for info in infos:
        if info.filename == bundle_arcname:
            continue
        if replace_assets and is_asset_entry(info.filename, app_dir):
            continue
        if is_unix_executable(info) or is_unix_symlink(info):
            preserved[info.filename] = (info.create_system, info.external_attr)
    return preserved


def collect_assets(
    assets_dir: pathlib.Path,
    allow_empty: bool = False,
) -> tuple[list[str], list[tuple[str, pathlib.Path]]]:
    if not assets_dir.exists():
        raise RepackError(f"资源目录不存在：{assets_dir}")
    if not assets_dir.is_dir():
        raise RepackError(f"资源路径不是目录：{assets_dir}")

    root_resolved = assets_dir.resolve()
    files: list[tuple[str, pathlib.Path]] = []
    dir_set: set[str] = set()

    for current_root, dirnames, filenames in os.walk(root_resolved):
        dirnames.sort()
        filenames.sort()
        current_path = pathlib.Path(current_root)
        for fname in filenames:
            file_path = current_path / fname
            if file_path.is_symlink():
                resolved_target = file_path.resolve()
                try:
                    resolved_target.relative_to(root_resolved)
                except ValueError as exc:
                    raise RepackError(f"资源目录中存在越界符号链接：{file_path}") from exc
            rel_parts = file_path.relative_to(root_resolved).parts
            if any(part in ("", ".", "..") or "\\" in part for part in rel_parts):
                raise RepackError(f"检测到非法资源相对路径：{file_path}")
            rel_posix = "/".join(rel_parts)
            files.append((rel_posix, file_path))
            for idx in range(1, len(rel_parts)):
                dir_set.add("/".join(rel_parts[:idx]))

    if not files and not allow_empty:
        raise RepackError(
            f"资源目录中没有任何文件：{assets_dir}。"
            "请确认已指向 expo export:embed 导出的 assets 子目录，或传入 --allow-empty-assets。"
        )

    files.sort(key=lambda item: item[0])
    dirs = sorted(dir_set)
    return dirs, files


def choose_asset_compress_type(path: pathlib.Path) -> int:
    if path.suffix.lower() in PRECOMPRESSED_EXTENSIONS:
        return zipfile.ZIP_STORED
    return zipfile.ZIP_DEFLATED


def make_unix_dir_info(arcname: str, date_time: tuple[int, int, int, int, int, int]) -> zipfile.ZipInfo:
    if not arcname.endswith("/"):
        arcname += "/"
    zinfo = zipfile.ZipInfo(filename=arcname, date_time=date_time)
    zinfo.create_system = UNIX_CREATE_SYSTEM
    zinfo.external_attr = UNIX_DIR_ATTR_0755
    zinfo.compress_type = zipfile.ZIP_STORED
    return zinfo


def make_unix_file_info(
    arcname: str,
    date_time: tuple[int, int, int, int, int, int],
    compress_type: int,
) -> zipfile.ZipInfo:
    zinfo = zipfile.ZipInfo(filename=arcname, date_time=date_time)
    zinfo.create_system = UNIX_CREATE_SYSTEM
    zinfo.external_attr = UNIX_FILE_ATTR_0644
    zinfo.compress_type = compress_type
    return zinfo


def inspect_base_ipa(base_ipa: pathlib.Path) -> dict[str, Any]:
    if not base_ipa.is_file():
        raise RepackError(f"基座 IPA 不存在：{base_ipa}")
    with zipfile.ZipFile(base_ipa, "r") as zf:
        infos = zf.infolist()
        app_dir = detect_app_dir(infos)
        info_plist = read_info_plist(zf, app_dir)
        bundle_arcname = f"{app_dir}main.jsbundle"
        try:
            bundle_info = zf.getinfo(bundle_arcname)
        except KeyError as exc:
            raise RepackError(f"基座 IPA 缺少 {bundle_arcname}") from exc
        header, version = parse_hermes_header(
            read_zip_entry_head(zf, bundle_arcname),
            f"基座 IPA 中的 {bundle_arcname}",
        )
        return {
            "app_dir": app_dir,
            "bundle_id": info_plist.get("CFBundleIdentifier", ""),
            "display_name": info_plist.get("CFBundleDisplayName", ""),
            "executable": resolve_executable_arcname(app_dir, info_plist),
            "bundle_size": bundle_info.file_size,
            "hbc_version": version,
            "hbc_header_hex": header.hex(),
            "entry_count": len(infos),
            "ipa_size": base_ipa.stat().st_size,
        }


def assert_raw_zip_headers_have_no_backslash(
    ipa_path: pathlib.Path,
    infos: list[zipfile.ZipInfo],
) -> None:
    """直接检查 ZIP Local File Header 原始文件名，避免 Windows 上 ZipInfo 静默将反斜杠转成正斜杠。"""
    with ipa_path.open("rb") as fh:
        for info in infos:
            fh.seek(info.header_offset)
            lfh = fh.read(30)
            if len(lfh) < 30 or lfh[:4] != b"PK\x03\x04":
                raise RepackError(f"ZIP 本地文件头损坏：{info.filename}")
            (name_len,) = struct.unpack_from("<H", lfh, 26)
            raw_name = fh.read(name_len)
            if b"\\" in raw_name:
                decoded = raw_name.decode("utf-8", errors="replace")
                raise RepackError(f"检测到非法反斜杠路径：{decoded}")


def verify_ipa(
    ipa_path: pathlib.Path,
    expected_hbc_header: bytes | None = None,
    base_ipa: pathlib.Path | None = None,
    expected_preserved_attrs: dict[str, tuple[int, int]] | None = None,
    expected_asset_files: list[str] | None = None,
    expected_version: str | None = None,
) -> dict[str, Any]:
    if not ipa_path.is_file():
        raise RepackError(f"待校验 IPA 不存在：{ipa_path}")

    ipa_size = ipa_path.stat().st_size
    if ipa_size <= 0:
        raise RepackError(f"待校验 IPA 文件为空：{ipa_path}")

    derived_expected_header = expected_hbc_header
    derived_preserved_attrs = expected_preserved_attrs
    base_bundle_size: int | None = None

    if base_ipa is not None:
        if not base_ipa.is_file():
            raise RepackError(f"对照基座 IPA 不存在：{base_ipa}")
        with zipfile.ZipFile(base_ipa, "r") as base_zf:
            base_infos = base_zf.infolist()
            base_app_dir = detect_app_dir(base_infos)
            base_bundle_name = f"{base_app_dir}main.jsbundle"
            if base_bundle_name not in base_zf.namelist():
                raise RepackError(f"对照基座 IPA 缺少 {base_bundle_name}")
            base_bundle_size = base_zf.getinfo(base_bundle_name).file_size
            if derived_expected_header is None:
                derived_expected_header, _ = parse_hermes_header(
                    read_zip_entry_head(base_zf, base_bundle_name),
                    f"基座 IPA 中的 {base_bundle_name}",
                )
            if derived_preserved_attrs is None:
                derived_preserved_attrs = collect_preserved_unix_attrs(
                    base_infos,
                    base_app_dir,
                    replace_assets=True,
                )

    with zipfile.ZipFile(ipa_path, "r") as zf:
        bad_entry = zf.testzip()
        if bad_entry is not None:
            raise RepackError(f"IPA ZIP 完整性校验失败，损坏条目：{bad_entry}")

        infos = zf.infolist()
        if not infos:
            raise RepackError("IPA 不包含任何 ZIP 条目。")

        assert_raw_zip_headers_have_no_backslash(ipa_path, infos)

        seen: set[str] = set()
        for info in infos:
            name = info.filename
            if "\\" in name:
                raise RepackError(f"检测到非法反斜杠路径：{name}")
            if name.startswith("/"):
                raise RepackError(f"检测到绝对路径条目：{name}")
            parts = [part for part in name.split("/") if part]
            if ".." in parts:
                raise RepackError(f"检测到路径穿越条目：{name}")
            if name in seen:
                raise RepackError(f"检测到重复 ZIP 条目：{name}")
            seen.add(name)

        app_dir = detect_app_dir(infos)
        info_plist = read_info_plist(zf, app_dir)
        if expected_version is not None and any(
            info_plist.get(key) != expected_version
            for key in ("CFBundleShortVersionString", "CFBundleVersion")
        ):
            raise RepackError(f"输出 IPA 的 Info.plist 版本号与 {expected_version} 不一致。")
        executable_arcname = resolve_executable_arcname(app_dir, info_plist)

        try:
            exec_info = zf.getinfo(executable_arcname)
        except KeyError as exc:
            raise RepackError(f"缺少主可执行文件：{executable_arcname}") from exc
        if exec_info.is_dir():
            raise RepackError(f"主可执行文件条目异常为目录：{executable_arcname}")
        if exec_info.create_system != UNIX_CREATE_SYSTEM or not is_unix_executable(exec_info):
            raise RepackError(
                f"主可执行文件 {executable_arcname} 缺少 Unix 可执行权限位"
                f"（create_system={exec_info.create_system}, external_attr=0x{exec_info.external_attr:08x}）。"
            )

        bundle_arcname = f"{app_dir}main.jsbundle"
        try:
            bundle_info = zf.getinfo(bundle_arcname)
        except KeyError as exc:
            raise RepackError(f"IPA 缺少 {bundle_arcname}") from exc
        if bundle_info.is_dir() or bundle_info.file_size < HERMES_HEADER_LEN:
            raise RepackError(
                f"{bundle_arcname} 体积异常：{bundle_info.file_size} 字节。"
            )
        if bundle_info.create_system != UNIX_CREATE_SYSTEM:
            raise RepackError(
                f"{bundle_arcname} 缺少 Unix 属性标记（create_system={bundle_info.create_system}）。"
            )

        actual_header, actual_version = parse_hermes_header(
            read_zip_entry_head(zf, bundle_arcname),
            f"输出 IPA 中的 {bundle_arcname}",
        )
        if derived_expected_header is not None and actual_header != derived_expected_header:
            _, expected_version = parse_hermes_header(derived_expected_header, "基座 main.jsbundle")
            raise RepackError(
                f"Hermes 字节码头部不匹配！基座为 HBC v{expected_version} ({format_hex(derived_expected_header)})，"
                f"输出为 HBC v{actual_version} ({format_hex(actual_header)})。"
            )

        if derived_preserved_attrs is not None:
            info_map = {info.filename: info for info in infos}
            for arcname, (exp_sys, exp_ext) in derived_preserved_attrs.items():
                actual = info_map.get(arcname)
                if actual is None:
                    raise RepackError(f"丢失基座保留条目：{arcname}")
                if actual.create_system != exp_sys or actual.external_attr != exp_ext:
                    raise RepackError(
                        f"保留条目权限/属性被篡改：{arcname} "
                        f"(期望 sys={exp_sys}, ext=0x{exp_ext:08x}；实际 sys={actual.create_system}, ext=0x{actual.external_attr:08x})"
                    )

        asset_files = [
            info.filename
            for info in infos
            if info.filename.startswith(f"{app_dir}assets/") and not info.is_dir()
        ]
        if expected_asset_files is not None:
            expected_set = {f"{app_dir}assets/{rel}" for rel in expected_asset_files}
            actual_set = set(asset_files)
            if actual_set != expected_set:
                missing = sorted(expected_set - actual_set)[:5]
                extra = sorted(actual_set - expected_set)[:5]
                raise RepackError(
                    f"输出 IPA 的 assets 文件列表与预期不一致（缺失示例：{missing}，多余示例：{extra}）。"
                )

        executable_count = sum(1 for info in infos if is_unix_executable(info))
        symlink_count = sum(1 for info in infos if is_unix_symlink(info))

        warnings: list[str] = []
        if base_bundle_size is not None and base_bundle_size >= 1024 * 1024:
            if bundle_info.file_size < base_bundle_size * 0.1:
                warnings.append(
                    f"新 main.jsbundle 体积（{bundle_info.file_size} 字节）不足基座（{base_bundle_size} 字节）的 10%，请确认编译产物完整。"
                )

        return {
            "ipa_path": str(ipa_path),
            "ipa_size": ipa_size,
            "app_dir": app_dir,
            "bundle_id": info_plist.get("CFBundleIdentifier", ""),
            "executable": executable_arcname,
            "entry_count": len(infos),
            "bundle_size": bundle_info.file_size,
            "hbc_version": actual_version,
            "hbc_header_hex": actual_header.hex(),
            "asset_file_count": len(asset_files),
            "executable_count": executable_count,
            "symlink_count": symlink_count,
            "warnings": warnings,
        }


def repack_ipa(
    base_ipa: pathlib.Path,
    bundle_path: pathlib.Path,
    out_ipa: pathlib.Path,
    assets_dir: pathlib.Path | None = None,
    allow_empty_assets: bool = False,
    version: str | None = None,
) -> dict[str, Any]:
    if version is not None and not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise RepackError("--version 必须是主版本.次版本.修订号，例如 2.5.5。")
    if not base_ipa.is_file():
        raise RepackError(f"基座 IPA 不存在：{base_ipa}")
    if not bundle_path.is_file():
        raise RepackError(f"新 main.jsbundle 文件不存在：{bundle_path}")

    bundle_size = bundle_path.stat().st_size
    if bundle_size < HERMES_HEADER_LEN:
        raise RepackError(f"新 main.jsbundle 体积异常（{bundle_size} 字节）：{bundle_path}")

    new_header, new_version = parse_hermes_header(
        read_file_head(bundle_path),
        f"新 bundle ({bundle_path.name})",
    )

    replace_assets = assets_dir is not None
    asset_dirs: list[str] = []
    asset_files: list[tuple[str, pathlib.Path]] = []
    if assets_dir is not None:
        asset_dirs, asset_files = collect_assets(assets_dir, allow_empty=allow_empty_assets)

    started = time.monotonic()
    with zipfile.ZipFile(base_ipa, "r") as zin:
        base_infos = zin.infolist()
        offsets = sorted(info.header_offset for info in base_infos)
        entry_ends = dict(zip(offsets, [*offsets[1:], zin.start_dir]))
        app_dir = detect_app_dir(base_infos)
        bundle_arcname = f"{app_dir}main.jsbundle"
        plist_arcname = f"{app_dir}Info.plist"
        updated_plist = None
        if version is not None:
            try:
                raw_plist = zin.read(plist_arcname)
            except KeyError as exc:
                raise RepackError(f"基座 IPA 缺少 {plist_arcname}，无法更新版本号。") from exc
            info_plist = decode_info_plist(raw_plist, plist_arcname)
            info_plist["CFBundleShortVersionString"] = version
            info_plist["CFBundleVersion"] = version
            plist_format = plistlib.FMT_BINARY if raw_plist.startswith(b"bplist00") else plistlib.FMT_XML
            updated_plist = plistlib.dumps(info_plist, fmt=plist_format, sort_keys=False)

        try:
            base_bundle_info = zin.getinfo(bundle_arcname)
        except KeyError as exc:
            raise RepackError(f"基座 IPA 缺少 {bundle_arcname}，无法执行替换。") from exc

        base_header, base_version = parse_hermes_header(
            read_zip_entry_head(zin, bundle_arcname),
            f"基座 IPA 中的 {bundle_arcname}",
        )
        if new_header != base_header:
            raise RepackError(
                f"Hermes HBC 版本或魔数不匹配，拒绝打包！\n"
                f"  基座 {bundle_arcname}：HBC v{base_version} ({format_hex(base_header)})\n"
                f"  新生成 bundle：HBC v{new_version} ({format_hex(new_header)})\n"
                f"请确认使用的 hermesc.exe 与基座 IPA 内置的 hermesvm.framework 版本完全一致。"
            )

        bundle_compress_type = (
            base_bundle_info.compress_type
            if base_bundle_info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
            else zipfile.ZIP_DEFLATED
        )
        preserved_attrs = collect_preserved_unix_attrs(
            base_infos,
            app_dir,
            replace_assets=replace_assets,
        )

        out_ipa.parent.mkdir(parents=True, exist_ok=True)
        tmp_out = out_ipa.with_name(f".{out_ipa.name}.tmp.{os.getpid()}")
        stamp = now_zip_date_time()

        try:
            with zipfile.ZipFile(tmp_out, "w", allowZip64=True) as zout:
                kept_count = 0
                skipped_asset_count = 0

                for info in base_infos:
                    if info.filename == bundle_arcname:
                        continue
                    if replace_assets and is_asset_entry(info.filename, app_dir):
                        skipped_asset_count += 1
                        continue

                    if updated_plist is not None and info.filename == plist_arcname:
                        zout.writestr(clone_zip_info(info), updated_plist)
                    else:
                        copy_compressed_entry(zin, zout, info, entry_ends[info.header_offset])
                    kept_count += 1

                bundle_zinfo = make_unix_file_info(
                    bundle_arcname,
                    date_time=stamp,
                    compress_type=bundle_compress_type,
                )
                with bundle_path.open("rb") as src, zout.open(bundle_zinfo, "w") as dst:
                    shutil.copyfileobj(src, dst, COPY_CHUNK_SIZE)

                if replace_assets:
                    if asset_files:
                        zout.writestr(make_unix_dir_info(f"{app_dir}assets/", stamp), b"")
                        for rel_dir in asset_dirs:
                            zout.writestr(
                                make_unix_dir_info(f"{app_dir}assets/{rel_dir}/", stamp),
                                b"",
                            )
                    for rel_posix, abs_path in asset_files:
                        arcname = f"{app_dir}assets/{rel_posix}"
                        asset_zinfo = make_unix_file_info(
                            arcname,
                            date_time=stamp,
                            compress_type=choose_asset_compress_type(abs_path),
                        )
                        with abs_path.open("rb") as src, zout.open(asset_zinfo, "w") as dst:
                            shutil.copyfileobj(src, dst, COPY_CHUNK_SIZE)

            verification = verify_ipa(
                tmp_out,
                expected_hbc_header=base_header,
                expected_preserved_attrs=preserved_attrs,
                expected_asset_files=[rel for rel, _ in asset_files] if replace_assets else None,
                expected_version=version,
            )
            os.replace(tmp_out, out_ipa)
        except Exception:
            if tmp_out.exists():
                try:
                    tmp_out.unlink()
                except OSError:
                    pass
            raise

    elapsed = time.monotonic() - started
    verification["ipa_path"] = str(out_ipa)
    verification["kept_entries"] = kept_count
    verification["replaced_old_asset_entries"] = skipped_asset_count
    verification["replace_assets"] = replace_assets
    verification["elapsed_seconds"] = round(elapsed, 2)
    return verification


def print_verify_summary(summary: dict[str, Any], heading: str) -> None:
    size_mb = summary["ipa_size"] / (1024 * 1024)
    bundle_mb = summary["bundle_size"] / (1024 * 1024)
    print(f"[OK] {heading}")
    print(f"  目标文件：{summary['ipa_path']} ({size_mb:.2f} MB)")
    print(f"  应用目录：{summary['app_dir']} (Bundle ID: {summary['bundle_id'] or '未知'})")
    print(
        f"  字节码：HBC v{summary['hbc_version']} "
        f"(header={summary['hbc_header_hex']}, {bundle_mb:.2f} MB)"
    )
    print(
        f"  条目统计：共 {summary['entry_count']} 条，"
        f"assets 文件 {summary['asset_file_count']} 个，"
        f"可执行文件 {summary['executable_count']} 个，"
        f"符号链接 {summary['symlink_count']} 个"
    )
    if "elapsed_seconds" in summary:
        print(f"  重打包与校验耗时：{summary['elapsed_seconds']:.2f} 秒")
    for warning in summary.get("warnings", []):
        print(f"[WARN] {warning}", file=sys.stderr)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="流式替换 iOS .ipa 中的 main.jsbundle 与 assets/，原样保留 Unix 权限与符号链接。"
    )
    parser.add_argument("--base-ipa", type=pathlib.Path, help="基座 .ipa 文件路径")
    parser.add_argument("--bundle", type=pathlib.Path, help="新编译的 Hermes main.jsbundle 路径")
    parser.add_argument(
        "--assets-dir",
        type=pathlib.Path,
        help="新 assets 目录路径（对应 Payload/<App>.app/assets/；省略时保留基座原有 assets）",
    )
    parser.add_argument("--out-ipa", type=pathlib.Path, help="输出（或待校验）的 .ipa 文件路径")
    parser.add_argument("--version", help="更新主应用 Info.plist 中的版本号和构建号，例如 2.5.5")
    parser.add_argument("--verify-only", action="store_true", help="仅校验 IPA 完整性、权限与 HBC 魔数")
    parser.add_argument(
        "--allow-empty-assets",
        action="store_true",
        help="允许 --assets-dir 为空目录（默认拒绝以防误清图标）",
    )
    parser.add_argument(
        "--print-app-info",
        action="store_true",
        help="输出基座 IPA 的 JSON 元数据（app_dir/bundle_id/hbc_version）",
    )
    parser.add_argument(
        "target_ipa",
        nargs="?",
        type=pathlib.Path,
        help="在 --verify-only 模式下可直接以位置参数指定目标 .ipa",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        if args.print_app_info:
            if args.base_ipa is None:
                raise RepackError("--print-app-info 需要配合 --base-ipa 使用。")
            info = inspect_base_ipa(args.base_ipa)
            # Emit pure ASCII JSON so PowerShell 5.1 ConvertFrom-Json never breaks on GBK consoles.
            print(json.dumps(info, ensure_ascii=True))
            return 0

        if args.verify_only:
            target = args.out_ipa or args.target_ipa or args.base_ipa
            if target is None:
                raise RepackError("--verify-only 需要通过 --out-ipa、位置参数或 --base-ipa 指定目标 IPA。")
            base_ref = args.base_ipa if args.base_ipa is not None and args.base_ipa != target else None
            summary = verify_ipa(target, base_ipa=base_ref)
            print_verify_summary(summary, "IPA 校验通过")
            return 0

        missing = [
            flag
            for flag, value in (
                ("--base-ipa", args.base_ipa),
                ("--bundle", args.bundle),
                ("--out-ipa", args.out_ipa),
            )
            if value is None
        ]
        if missing:
            raise RepackError(f"缺少必填参数：{', '.join(missing)}")

        summary = repack_ipa(
            base_ipa=args.base_ipa,
            bundle_path=args.bundle,
            out_ipa=args.out_ipa,
            assets_dir=args.assets_dir,
            allow_empty_assets=args.allow_empty_assets,
            version=args.version,
        )
        print_verify_summary(summary, "IPA 重打包并校验通过")
        return 0
    except RepackError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1
    except zipfile.BadZipFile as exc:
        print(f"[ERROR] 无效的 ZIP/IPA 文件：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
