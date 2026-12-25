// @effect-diagnostics nodeBuiltinImport:off - This adapter invokes the local executable directly.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";
import * as Clock from "effect/Clock";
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
  readonly attachment: (input: {
    readonly accountId: string;
    readonly uid: string | number;
    readonly folder: string;
    readonly index: number;
  }) => Effect.Effect<
    {
      readonly path: string;
      readonly filename: string;
      readonly contentType: string;
      readonly size: number;
    },
    MailButlerCommandError
  >;
};
export type MailButlerChangeEvent = {
  readonly operation: "sync" | "action";
  readonly accountId?: string | undefined;
  readonly action?: string | undefined;
  readonly updatedAt: number;
};

const mailButlerListeners = new Set<(event: MailButlerChangeEvent) => void>();

export function subscribeMailButlerChanges(
  listener: (event: MailButlerChangeEvent) => void,
): () => void {
  mailButlerListeners.add(listener);
  return () => {
    mailButlerListeners.delete(listener);
  };
}

export function publishMailButlerChange(event: MailButlerChangeEvent): void {
  for (const listener of mailButlerListeners) {
    try {
      listener(event);
    } catch {
      // Isolate listener failures so other SSE subscribers still receive mail updates.
    }
  }
}

type MailButlerServiceOptions = {
  readonly executable?: string;
  readonly runner?: typeof execFile;
  readonly onChange?: (event: MailButlerChangeEvent) => void;
};
const decodeJsonUnknown = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

export const makeService = (options: MailButlerServiceOptions = {}): MailButlerService => {
  const executable = options.executable ?? process.env.MAIL_BUTLER_BIN ?? DEFAULT_EXECUTABLE;
  const runner = options.runner ?? execFile;
  const onChange = options.onChange ?? publishMailButlerChange;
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
  const attachment = Effect.fn("MailButlerService.attachment")(function* (input: {
    readonly accountId: string;
    readonly uid: string | number;
    readonly folder: string;
    readonly index: number;
  }) {
    const path = NodePath.join(
      NodeOS.tmpdir(),
      `mail-butler-attachment-${NodeCrypto.randomUUID()}`,
    );
    const metadata = yield* query(
      [
        "web-attachment",
        `--account-id=${input.accountId}`,
        `--uid=${String(input.uid)}`,
        `--folder=${input.folder}`,
        `--index=${String(input.index)}`,
        `--out=${path}`,
      ],
      60_000,
    );
    if (typeof metadata !== "object" || metadata === null) {
      return yield* new MailButlerCommandError({ cause: new Error("附件响应无效") });
    }
    const row = metadata as Record<string, unknown>;
    if (
      typeof row.filename !== "string" ||
      typeof row.contentType !== "string" ||
      typeof row.size !== "number"
    ) {
      return yield* new MailButlerCommandError({ cause: new Error("附件响应无效") });
    }
    return { path, filename: row.filename, contentType: row.contentType, size: row.size };
  });
  const sync = (input: MailButlerSyncInput) =>
    syncLock.withPermits(1)(
      run(
        [
          "web-sync",
          ...(input.accountId ? [`--account-id=${input.accountId}`] : []),
          ...(input.full ? ["--full"] : []),
        ],
        60_000,
      ).pipe(
        Effect.tap(() =>
          Clock.currentTimeMillis.pipe(
            Effect.map((updatedAt) =>
              onChange({
                operation: "sync",
                ...(input.accountId ? { accountId: input.accountId } : {}),
                updatedAt,
              }),
            ),
          ),
        ),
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
    ).pipe(
      Effect.tap(() =>
        Clock.currentTimeMillis.pipe(
          Effect.map((updatedAt) =>
            onChange({
              operation: "action",
              accountId: input.accountId,
              action: input.action,
              updatedAt,
            }),
          ),
        ),
      ),
    );
  return { status, messages, detail, sync, action, attachment };
};
export const service = makeService();
