// @effect-diagnostics nodeBuiltinImport:off - This adapter invokes the local executable directly.
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
const DEFAULT_EXECUTABLE = NodePath.join(NodeOS.homedir(), ".local", "bin", "mail-butler");
const folders = [
  "inbox",
  "todo",
  "bills",
  "security",
  "builds",
  "promo",
  "archive",
  "all",
] as const;
const folderLabels = [
  "收件箱",
  "待办",
  "账单订单",
  "安全",
  "构建通知",
  "推广简报",
  "其他归档",
  "全部邮件",
];
const emptyStatus = () => ({
  installed: false,
  daemonRunning: false,
  lastSyncAt: null,
  accounts: [],
  folders: folders.map((key, index) => ({
    key,
    label: folderLabels[index],
    count: 0,
    unreadCount: 0,
  })),
  totalUnread: 0,
});
export type MailButlerMessagesInput = {
  readonly accountId?: string;
  readonly folder?: string;
  readonly query?: string;
  readonly unreadOnly?: boolean;
  readonly flaggedOnly?: boolean;
  readonly limit?: number;
  readonly offset?: number;
};
export type MailButlerDetailInput = {
  readonly accountId: string;
  readonly uid: string | number;
  readonly folder?: string;
};
export type MailButlerSyncInput = { readonly accountId?: string; readonly full?: boolean };
export type MailButlerActionInput = {
  readonly accountId: string;
  readonly uids: ReadonlyArray<string>;
  readonly action: string;
  readonly sourceFolder?: string;
  readonly targetFolder?: string;
};
export class MailButlerCommandError extends Schema.TaggedError<
  MailButlerCommandError,
  { readonly brand: unique symbol }
>()("MailButlerCommandError", {
  cause: Schema.Unknown,
}) {}
export type MailButlerService = {
  readonly status: Effect.Effect<unknown, MailButlerCommandError>;
  readonly messages: (
    input: MailButlerMessagesInput,
  ) => Effect.Effect<unknown, MailButlerCommandError>;
  readonly detail: (input: MailButlerDetailInput) => Effect.Effect<unknown, MailButlerCommandError>;
  readonly sync: (input: MailButlerSyncInput) => Effect.Effect<unknown, MailButlerCommandError>;
  readonly action: (input: MailButlerActionInput) => Effect.Effect<unknown, MailButlerCommandError>;
};
type MailButlerServiceOptions = {
  readonly executable?: string;
  readonly runner?: typeof execFile;
};
const decodeJsonUnknown = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const makeService = (options: MailButlerServiceOptions = {}): MailButlerService => {
  const executable = options.executable ?? process.env.MAIL_BUTLER_BIN ?? DEFAULT_EXECUTABLE;
  const runner = options.runner ?? execFile;
  const syncLock = Semaphore.makeUnsafe(1);
  const queryLimit = Semaphore.makeUnsafe(4);
  const run = (args: ReadonlyArray<string>, timeout: number) =>
    Effect.tryPromise({
      try: async (signal) =>
        String(
          (
            await runner(executable, [...args], {
              signal,
              timeout,
              killSignal: "SIGKILL",
              maxBuffer: 8 * 1024 * 1024,
              windowsHide: true,
            })
          ).stdout,
        ),
      catch: (cause) => new MailButlerCommandError({ cause }),
    }).pipe(
      Effect.flatMap((stdout) =>
        decodeJsonUnknown(stdout).pipe(
          Effect.mapError((cause) => new MailButlerCommandError({ cause })),
        ),
      ),
    );
  const query = (args: ReadonlyArray<string>, timeout: number) =>
    queryLimit.withPermits(1)(run(args, timeout));
  const status = query(["web-status"], 20_000).pipe(
    Effect.catchTags({
      MailButlerCommandError: (error) =>
        (error.cause as NodeJS.ErrnoException)?.code === "ENOENT"
          ? Effect.succeed(emptyStatus())
          : Effect.fail(error),
    }),
  );
  const messages = Effect.fn("MailButlerService.messages")(function* (
    input: MailButlerMessagesInput,
  ) {
    const args = ["web-messages"];
    if (input.accountId) args.push(`--account-id=${input.accountId}`);
    if (input.folder) args.push(`--folder=${input.folder}`);
    if (input.query) args.push(`--query=${input.query}`);
    if (input.unreadOnly) args.push("--unread-only");
    if (input.flaggedOnly) args.push("--flagged-only");
    if (input.limit !== undefined) args.push(`--limit=${String(input.limit)}`);
    if (input.offset !== undefined) args.push(`--offset=${String(input.offset)}`);
    return yield* query(args, 20_000);
  });
  const detail = (input: MailButlerDetailInput) =>
    query(
      [
        "web-detail",
        `--account-id=${input.accountId}`,
        `--uid=${String(input.uid)}`,
        ...(input.folder ? [`--folder=${input.folder}`] : []),
      ],
      60_000,
    );
  const sync = (input: MailButlerSyncInput) =>
    syncLock.withPermits(1)(
      run(
        [
          "web-sync",
          ...(input.accountId ? [`--account-id=${input.accountId}`] : []),
          ...(input.full ? ["--full"] : []),
        ],
        60_000,
      ),
    );
  const action = (input: MailButlerActionInput) =>
    query(
      [
        "web-action",
        `--account-id=${input.accountId}`,
        `--uids=${input.uids.join(",")}`,
        `--action=${input.action}`,
        ...(input.sourceFolder ? [`--source-folder=${input.sourceFolder}`] : []),
        ...(input.targetFolder ? [`--target-folder=${input.targetFolder}`] : []),
      ],
      60_000,
    );
  return { status, messages, detail, sync, action };
};
export const service = makeService();
