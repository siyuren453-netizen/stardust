import { loadWindowsForegroundApi } from "../electron/WindowsForeground.ts";
import { auditTokenPid, type MacProcessAuditToken } from "./MacProcessAuditToken.ts";

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const PROCESS_TERMINATE = 0x0001;
const SYNCHRONIZE = 0x00100000;
const WAIT_TIMEOUT = 258;

export async function loadWindowsProcessIdentity(): Promise<MacProcessAuditToken> {
  const [{ DataType, load, open }, windows] = await Promise.all([
    import("ffi-rs"),
    loadWindowsForegroundApi(),
  ]);
  const kernel = "t3-recovery-kernel32";
  const ntdll = "t3-recovery-ntdll";
  open({ library: kernel, path: "kernel32.dll" });
  open({ library: ntdll, path: "ntdll.dll" });

  const withProcess = <A>(pid: number, access: number, read: (handle: bigint) => A) => {
    const handle = load({
      library: kernel,
      funcName: "OpenProcess",
      retType: DataType.BigInt,
      paramsType: [DataType.U32, DataType.I32, DataType.U32],
      paramsValue: [access | SYNCHRONIZE, 0, pid],
    }) as bigint;
    if (handle === 0n) return undefined;
    try {
      return read(handle);
    } finally {
      load({
        library: kernel,
        funcName: "CloseHandle",
        retType: DataType.I32,
        paramsType: [DataType.BigInt],
        paramsValue: [handle],
      });
    }
  };

  const tokenForHandle = (handle: bigint, pid: number) => {
    const token = Buffer.alloc(32);
    const wait = load({
      library: kernel,
      funcName: "WaitForSingleObject",
      retType: DataType.U32,
      paramsType: [DataType.BigInt, DataType.U32],
      paramsValue: [handle, 0],
    });
    if (wait !== WAIT_TIMEOUT) return undefined;
    const ok = load({
      library: kernel,
      funcName: "GetProcessTimes",
      retType: DataType.I32,
      paramsType: [
        DataType.BigInt,
        DataType.U8Array,
        DataType.U8Array,
        DataType.U8Array,
        DataType.U8Array,
      ],
      paramsValue: [
        handle,
        token.subarray(0, 8),
        Buffer.alloc(8),
        Buffer.alloc(8),
        Buffer.alloc(8),
      ],
    });
    if (ok === 0) return undefined;
    token.writeUInt32LE(pid, 20);
    return token.toString("hex");
  };

  return {
    read: (pid) =>
      withProcess(pid, PROCESS_QUERY_LIMITED_INFORMATION, (handle) => tokenForHandle(handle, pid)),
    executable: (pid) => windows.getProcessImagePath(pid) || undefined,
    parent: (pid) =>
      withProcess(pid, PROCESS_QUERY_LIMITED_INFORMATION, (handle) => {
        // PROCESS_BASIC_INFORMATION occupies six pointer-sized fields on x64 and arm64.
        const info = Buffer.alloc(48);
        const status = load({
          library: ntdll,
          funcName: "NtQueryInformationProcess",
          retType: DataType.I32,
          paramsType: [
            DataType.BigInt,
            DataType.U32,
            DataType.U8Array,
            DataType.U32,
            DataType.U8Array,
          ],
          paramsValue: [handle, 0, info, info.length, Buffer.alloc(4)],
        });
        return status === 0 ? Number(info.readBigUInt64LE(40)) : undefined;
      }),
    signal(token) {
      const pid = auditTokenPid(token);
      withProcess(pid, PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, (handle) => {
        if (tokenForHandle(handle, pid) !== token) return;
        // The same handle binds the check and termination to one kernel process.
        load({
          library: kernel,
          funcName: "TerminateProcess",
          retType: DataType.I32,
          paramsType: [DataType.BigInt, DataType.U32],
          paramsValue: [handle, 1],
        });
      });
    },
  };
}
