#!/usr/bin/env python3
"""scripts/repack-ios-ipa.test.py — repack-ios-ipa.py 与 repack-ios-ipa.ps1 单元测试。"""

from __future__ import annotations

import pathlib
import plistlib
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile

SCRIPTS_DIR = pathlib.Path(__file__).resolve().parent
REPACK_PY = SCRIPTS_DIR / "repack-ios-ipa.py"
REPACK_PS1 = SCRIPTS_DIR / "repack-ios-ipa.ps1"

HERMES_MAGIC = bytes.fromhex("c61fbc03c103191f")
UNIX_SYSTEM = 3
MODE_EXEC_0755 = 0o100755 << 16
MODE_FILE_0644 = 0o100644 << 16
MODE_SYMLINK_0777 = 0o120777 << 16
MODE_DIR_0755 = (0o040755 << 16) | 0x10


def make_fake_hbc(version: int, body: bytes = b"hermes-bytecode-payload") -> bytes:
    return HERMES_MAGIC + struct.pack("<I", version) + body


def write_zip_entry(
    zf: zipfile.ZipFile,
    arcname: str,
    data: bytes,
    *,
    external_attr: int,
    create_system: int = UNIX_SYSTEM,
    compress_type: int = zipfile.ZIP_DEFLATED,
    extra: bytes = b"",
    flag_bits: int = 0,
) -> None:
    zinfo = zipfile.ZipInfo(arcname, (2026, 11, 29, 10, 0, 0))
    zinfo.create_system = create_system
    zinfo.external_attr = external_attr
    zinfo.compress_type = zipfile.ZIP_STORED if arcname.endswith("/") else compress_type
    zinfo.extra = extra
    zinfo.flag_bits = flag_bits
    zf.writestr(zinfo, data)


def build_mini_ipa(
    ipa_path: pathlib.Path,
    *,
    app_name: str = "Glimmer",
    executable_name: str | None = None,
    bundle_id: str = "com.siyu.glimmer",
    hbc_version: int = 99,
    exec_attr: int = MODE_EXEC_0755,
    include_backslash_entry: bool = False,
    plist_format: plistlib.PlistFormat = plistlib.FMT_BINARY,
) -> None:
    exec_name = executable_name or app_name
    app_dir = f"Payload/{app_name}.app/"
    plist_bytes = plistlib.dumps(
        {
            "CFBundleName": app_name,
            "CFBundleDisplayName": "微光",
            "CFBundleIdentifier": bundle_id,
            "CFBundleExecutable": exec_name,
            "CFBundleShortVersionString": "2.4.0",
            "CFBundleVersion": "42",
            "ExampleExtra": {"data": b"\x00\xff", "enabled": True, "names": ["微光"]},
        },
        fmt=plist_format,
    )
    ut_extra = b"UT\x05\x00\x03\x11\x22\x33\x44"
    zip64_extra = struct.pack("<HHQQ", 0x0001, 16, 128, 128)

    with zipfile.ZipFile(ipa_path, "w", allowZip64=True) as zf:
        write_zip_entry(zf, "Payload/", b"", external_attr=MODE_DIR_0755)
        write_zip_entry(zf, app_dir, b"", external_attr=MODE_DIR_0755)
        write_zip_entry(
            zf,
            f"{app_dir}Info.plist",
            plist_bytes,
            external_attr=MODE_FILE_0644,
            compress_type=zipfile.ZIP_DEFLATED,
        )
        write_zip_entry(
            zf,
            f"{app_dir}{exec_name}",
            b"\xcf\xfa\xed\xfe" + b"\x00" * 256,
            external_attr=exec_attr,
            compress_type=zipfile.ZIP_DEFLATED,
            extra=ut_extra + zip64_extra,
        )
        write_zip_entry(
            zf,
            f"{app_dir}Frameworks/",
            b"",
            external_attr=MODE_DIR_0755,
        )
        write_zip_entry(
            zf,
            f"{app_dir}Frameworks/Demo.framework/",
            b"",
            external_attr=MODE_DIR_0755,
        )
        write_zip_entry(
            zf,
            f"{app_dir}Frameworks/Demo.framework/Versions/A/Demo",
            b"\xcf\xfa\xed\xfe" + b"\xaa" * 128,
            external_attr=MODE_EXEC_0755,
            compress_type=zipfile.ZIP_DEFLATED,
        )
        write_zip_entry(
            zf,
            f"{app_dir}Frameworks/Demo.framework/Demo",
            b"Versions/Current/Demo",
            external_attr=MODE_SYMLINK_0777,
            compress_type=zipfile.ZIP_STORED,
        )
        write_zip_entry(
            zf,
            f"{app_dir}main.jsbundle",
            make_fake_hbc(hbc_version, b"old-bundle-content" * 32),
            external_attr=MODE_FILE_0644,
            compress_type=zipfile.ZIP_DEFLATED,
        )
        write_zip_entry(zf, f"{app_dir}assets/", b"", external_attr=MODE_DIR_0755)
        write_zip_entry(zf, f"{app_dir}assets/assets/", b"", external_attr=MODE_DIR_0755)
        write_zip_entry(
            zf,
            f"{app_dir}assets/assets/old.png",
            b"\x89PNG\r\n\x1a\nold",
            external_attr=MODE_FILE_0644,
            compress_type=zipfile.ZIP_STORED,
        )
        write_zip_entry(
            zf,
            f"{app_dir}assets/__node_modules/oldpkg/old-icon.png",
            b"\x89PNG\r\n\x1a\nold2",
            external_attr=MODE_FILE_0644,
            compress_type=zipfile.ZIP_STORED,
        )
        if include_backslash_entry:
            # Assign filename after ZipInfo.__init__ so Windows zipfile writes a real '\' byte into the archive.
            bad_info = zipfile.ZipInfo("placeholder", (2026, 11, 29, 10, 0, 0))
            bad_info.filename = f"{app_dir}assets\\bad.png"
            bad_info.create_system = UNIX_SYSTEM
            bad_info.external_attr = MODE_FILE_0644
            bad_info.compress_type = zipfile.ZIP_STORED
            zf.writestr(bad_info, b"\x89PNG\r\n\x1a\nbad")


class RepackIosIpaTest(unittest.TestCase):
    def setUp(self) -> None:
        self._temp = tempfile.TemporaryDirectory()
        self.addCleanup(self._temp.cleanup)
        self.tmp = pathlib.Path(self._temp.name)

    def run_repack_py(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(REPACK_PY), *args],
            capture_output=True,
            text=True,
            check=False,
        )

    def create_new_assets_tree(self, root: pathlib.Path) -> pathlib.Path:
        (root / "assets").mkdir(parents=True, exist_ok=True)
        (root / "__node_modules" / ".pnpm" / "pkg" / "assets").mkdir(parents=True, exist_ok=True)
        (root / "empty-dir").mkdir(parents=True, exist_ok=True)
        (root / "assets" / "new-logo.png").write_bytes(b"\x89PNG\r\n\x1a\nnew-logo")
        (root / "assets" / "manifest.json").write_text('{"ok": true}\n', encoding="utf-8")
        (root / "__node_modules" / ".pnpm" / "pkg" / "assets" / "icon@2x.png").write_bytes(
            b"\x89PNG\r\n\x1a\nnew-icon"
        )
        return root

    def test_repack_preserves_permissions_symlinks_and_replaces_bundle_and_assets(self) -> None:
        base_ipa = self.tmp / "base.ipa"
        out_ipa = self.tmp / "repacked.ipa"
        new_bundle = self.tmp / "new.jsbundle"
        new_assets = self.create_new_assets_tree(self.tmp / "new-assets")

        build_mini_ipa(base_ipa, hbc_version=99)
        new_bundle_bytes = make_fake_hbc(99, b"fresh-glimmer-ui-bytecode" * 64)
        new_bundle.write_bytes(new_bundle_bytes)

        result = self.run_repack_py(
            "--base-ipa",
            str(base_ipa),
            "--bundle",
            str(new_bundle),
            "--assets-dir",
            str(new_assets),
            "--out-ipa",
            str(out_ipa),
        )
        self.assertEqual(result.returncode, 0, f"stdout:\n{result.stdout}\nstderr:\n{result.stderr}")
        self.assertTrue(out_ipa.is_file())

        with zipfile.ZipFile(base_ipa, "r") as base, zipfile.ZipFile(out_ipa, "r") as zf:
            self.assertIsNone(zf.testzip())
            names = zf.namelist()

            for name in names:
                self.assertNotIn("\\", name)

            # Native Mach-O executable and framework executable retain 0755 and UT extra (without stale ZIP64 extra).
            main_exec = zf.getinfo("Payload/Glimmer.app/Glimmer")
            self.assertEqual(main_exec.create_system, UNIX_SYSTEM)
            self.assertEqual(main_exec.external_attr, MODE_EXEC_0755)
            self.assertEqual(main_exec.compress_type, zipfile.ZIP_DEFLATED)
            self.assertEqual(main_exec.extra, b"UT\x05\x00\x03\x11\x22\x33\x44")

            fw_exec = zf.getinfo("Payload/Glimmer.app/Frameworks/Demo.framework/Versions/A/Demo")
            self.assertEqual(fw_exec.create_system, UNIX_SYSTEM)
            self.assertEqual(fw_exec.external_attr, MODE_EXEC_0755)

            def local_record(archive: zipfile.ZipFile, info: zipfile.ZipInfo) -> bytes:
                assert archive.fp is not None
                archive.fp.seek(info.header_offset)
                header = archive.fp.read(30)
                name_len, extra_len = struct.unpack_from("<HH", header, 26)
                return header + archive.fp.read(name_len + extra_len + info.compress_size)

            self.assertEqual(local_record(base, base.getinfo(fw_exec.filename)), local_record(zf, fw_exec))

            # Framework symlink retains 0120777 mode and exact target payload.
            fw_link = zf.getinfo("Payload/Glimmer.app/Frameworks/Demo.framework/Demo")
            self.assertEqual(fw_link.create_system, UNIX_SYSTEM)
            self.assertEqual(fw_link.external_attr, MODE_SYMLINK_0777)
            self.assertEqual(zf.read(fw_link), b"Versions/Current/Demo")

            # New main.jsbundle replaced with 0644 Unix permissions.
            bundle_info = zf.getinfo("Payload/Glimmer.app/main.jsbundle")
            self.assertEqual(bundle_info.create_system, UNIX_SYSTEM)
            self.assertEqual(bundle_info.external_attr, MODE_FILE_0644)
            self.assertEqual(zf.read(bundle_info), new_bundle_bytes)

            # Old assets removed, empty directories skipped, new assets written with POSIX paths and 0644.
            self.assertNotIn("Payload/Glimmer.app/assets/assets/old.png", names)
            self.assertNotIn("Payload/Glimmer.app/assets/__node_modules/oldpkg/old-icon.png", names)
            self.assertNotIn("Payload/Glimmer.app/assets/empty-dir/", names)

            new_logo = zf.getinfo("Payload/Glimmer.app/assets/assets/new-logo.png")
            self.assertEqual(new_logo.create_system, UNIX_SYSTEM)
            self.assertEqual(new_logo.external_attr, MODE_FILE_0644)
            self.assertEqual(new_logo.compress_type, zipfile.ZIP_STORED)
            self.assertEqual(zf.read(new_logo), b"\x89PNG\r\n\x1a\nnew-logo")

            new_json = zf.getinfo("Payload/Glimmer.app/assets/assets/manifest.json")
            self.assertEqual(new_json.compress_type, zipfile.ZIP_DEFLATED)
            self.assertEqual(new_json.external_attr, MODE_FILE_0644)

            new_pkg_icon = zf.getinfo(
                "Payload/Glimmer.app/assets/__node_modules/.pnpm/pkg/assets/icon@2x.png"
            )
            self.assertEqual(new_pkg_icon.create_system, UNIX_SYSTEM)
            self.assertEqual(new_pkg_icon.external_attr, MODE_FILE_0644)

        verify_res = self.run_repack_py("--verify-only", "--base-ipa", str(base_ipa), "--out-ipa", str(out_ipa))
        self.assertEqual(verify_res.returncode, 0, verify_res.stderr)

    def test_repack_updates_both_versions_and_preserves_plist_format_and_metadata(self) -> None:
        new_bundle = self.tmp / "new.jsbundle"
        new_bundle.write_bytes(make_fake_hbc(99))
        plist_path = "Payload/Glimmer.app/Info.plist"
        for name, plist_format, header in (
            ("binary", plistlib.FMT_BINARY, b"bplist00"),
            ("xml", plistlib.FMT_XML, b"<?xml"),
        ):
            with self.subTest(format=name):
                base_ipa = self.tmp / f"base-{name}.ipa"
                out_ipa = self.tmp / f"out-{name}.ipa"
                build_mini_ipa(base_ipa, plist_format=plist_format)
                result = self.run_repack_py(
                    "--base-ipa", str(base_ipa),
                    "--bundle", str(new_bundle),
                    "--out-ipa", str(out_ipa),
                    "--version", "2.5.5",
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                with zipfile.ZipFile(base_ipa) as source, zipfile.ZipFile(out_ipa) as output:
                    original = source.getinfo(plist_path)
                    updated = output.getinfo(plist_path)
                    self.assertEqual(updated.compress_type, original.compress_type)
                    self.assertEqual(updated.external_attr, original.external_attr)
                    self.assertEqual(updated.date_time, original.date_time)
                    raw = output.read(updated)
                    self.assertTrue(raw.startswith(header))
                    expected = plistlib.loads(source.read(original))
                    expected["CFBundleShortVersionString"] = "2.5.5"
                    expected["CFBundleVersion"] = "2.5.5"
                    self.assertEqual(plistlib.loads(raw), expected)

    def test_detects_custom_app_name_without_hardcoding(self) -> None:
        base_ipa = self.tmp / "custom-base.ipa"
        out_ipa = self.tmp / "custom-out.ipa"
        new_bundle = self.tmp / "custom.jsbundle"
        new_assets = self.create_new_assets_tree(self.tmp / "custom-assets")

        build_mini_ipa(
            base_ipa,
            app_name="Aurora",
            executable_name="AuroraBin",
            bundle_id="com.example.aurora",
            hbc_version=99,
        )
        new_bundle.write_bytes(make_fake_hbc(99, b"aurora-bundle"))

        result = self.run_repack_py(
            "--base-ipa",
            str(base_ipa),
            "--bundle",
            str(new_bundle),
            "--assets-dir",
            str(new_assets),
            "--out-ipa",
            str(out_ipa),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        with zipfile.ZipFile(out_ipa, "r") as zf:
            self.assertIn("Payload/Aurora.app/main.jsbundle", zf.namelist())
            self.assertIn("Payload/Aurora.app/assets/assets/new-logo.png", zf.namelist())
            self.assertEqual(zf.getinfo("Payload/Aurora.app/AuroraBin").external_attr, MODE_EXEC_0755)

    def test_rejects_mismatched_hbc_version(self) -> None:
        base_ipa = self.tmp / "base-v99.ipa"
        out_ipa = self.tmp / "should-not-exist.ipa"
        bad_bundle = self.tmp / "v96.jsbundle"
        new_assets = self.create_new_assets_tree(self.tmp / "assets")

        build_mini_ipa(base_ipa, hbc_version=99)
        bad_bundle.write_bytes(make_fake_hbc(96, b"older-hbc"))

        result = self.run_repack_py(
            "--base-ipa",
            str(base_ipa),
            "--bundle",
            str(bad_bundle),
            "--assets-dir",
            str(new_assets),
            "--out-ipa",
            str(out_ipa),
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("v99", result.stderr)
        self.assertIn("v96", result.stderr)
        self.assertFalse(out_ipa.exists())

    def test_rejects_plain_js_bundle_without_hermes_magic(self) -> None:
        base_ipa = self.tmp / "base.ipa"
        out_ipa = self.tmp / "should-not-exist.ipa"
        plain_js = self.tmp / "plain.jsbundle"

        build_mini_ipa(base_ipa, hbc_version=99)
        plain_js.write_text('console.log("not hermes bytecode");\n', encoding="utf-8")

        result = self.run_repack_py(
            "--base-ipa",
            str(base_ipa),
            "--bundle",
            str(plain_js),
            "--out-ipa",
            str(out_ipa),
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Hermes", result.stderr)
        self.assertFalse(out_ipa.exists())

    def test_omitting_assets_dir_keeps_original_assets(self) -> None:
        base_ipa = self.tmp / "base.ipa"
        out_ipa = self.tmp / "bundle-only.ipa"
        new_bundle = self.tmp / "new.jsbundle"

        build_mini_ipa(base_ipa, hbc_version=99)
        new_bundle.write_bytes(make_fake_hbc(99, b"only-js-changed"))

        result = self.run_repack_py(
            "--base-ipa",
            str(base_ipa),
            "--bundle",
            str(new_bundle),
            "--out-ipa",
            str(out_ipa),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        with zipfile.ZipFile(out_ipa, "r") as zf:
            self.assertIn("Payload/Glimmer.app/assets/assets/old.png", zf.namelist())
            self.assertEqual(zf.read("Payload/Glimmer.app/main.jsbundle"), make_fake_hbc(99, b"only-js-changed"))

    def test_verify_only_rejects_backslash_and_lost_executable_bit(self) -> None:
        backslash_ipa = self.tmp / "backslash.ipa"
        build_mini_ipa(backslash_ipa, include_backslash_entry=True)
        res_backslash = self.run_repack_py("--verify-only", "--out-ipa", str(backslash_ipa))
        self.assertNotEqual(res_backslash.returncode, 0)
        self.assertIn("反斜杠", res_backslash.stderr)

        non_exec_ipa = self.tmp / "non-exec.ipa"
        build_mini_ipa(non_exec_ipa, exec_attr=MODE_FILE_0644)
        res_non_exec = self.run_repack_py("--verify-only", "--out-ipa", str(non_exec_ipa))
        self.assertNotEqual(res_non_exec.returncode, 0)
        self.assertIn("可执行权限", res_non_exec.stderr)

    @unittest.skipUnless(sys.platform == "win32", "PowerShell wrapper test runs on Windows only")
    def test_powershell_skip_bundle_compiles_with_hermesc_and_cleans_temp(self) -> None:
        base_ipa = self.tmp / "mini-base.ipa"
        out_ipa = self.tmp / "mini-repacked.ipa"
        plain_js = self.tmp / "mini.js"
        new_assets = self.create_new_assets_tree(self.tmp / "ps-assets")
        temp_root = self.tmp / "ps-temp"

        build_mini_ipa(base_ipa, hbc_version=99)
        plain_js.write_text("var x = 1 + 2; globalThis.__glimmerSmoke = x;\n", encoding="utf-8")

        result = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                str(REPACK_PS1),
                "-BaseIpa",
                str(base_ipa),
                "-OutIpa",
                str(out_ipa),
                "-Version",
                "v2.5.5",
                "-BundlePath",
                str(plain_js),
                "-AssetsDir",
                str(new_assets),
                "-TempDir",
                str(temp_root),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, f"stdout:\n{result.stdout}\nstderr:\n{result.stderr}")
        self.assertTrue(out_ipa.is_file())
        self.assertFalse(temp_root.exists(), "TempDir should be cleaned up automatically in finally")

        with zipfile.ZipFile(out_ipa, "r") as zf:
            self.assertIsNone(zf.testzip())
            info = plistlib.loads(zf.read("Payload/Glimmer.app/Info.plist"))
            self.assertEqual(info["CFBundleShortVersionString"], "2.5.5")
            self.assertEqual(info["CFBundleVersion"], "2.5.5")
            header = zf.read("Payload/Glimmer.app/main.jsbundle")[:12]
            self.assertEqual(header, HERMES_MAGIC + struct.pack("<I", 99))
            self.assertEqual(zf.getinfo("Payload/Glimmer.app/Glimmer").external_attr, MODE_EXEC_0755)
            self.assertEqual(
                zf.getinfo("Payload/Glimmer.app/Frameworks/Demo.framework/Demo").external_attr,
                MODE_SYMLINK_0777,
            )
            self.assertIn("Payload/Glimmer.app/assets/assets/new-logo.png", zf.namelist())
            self.assertNotIn("Payload/Glimmer.app/assets/assets/old.png", zf.namelist())


if __name__ == "__main__":
    unittest.main()
