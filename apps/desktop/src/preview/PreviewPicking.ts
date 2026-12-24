import { previewPinKey } from "@t3tools/shared/previewPins";
import { PreviewPinSchema } from "@t3tools/contracts";
import { DesktopPreviewAnnotationVoiceEventSchema } from "@t3tools/contracts";
import type {
  DesktopPreviewAnnotationTheme,
  DesktopPreviewAnnotationVoiceConfig,
  DesktopPreviewAnnotationVoiceState,
  PreviewAnnotationPayload,
  PreviewAnnotationRect,
  PreviewAnnotationSubmissionResult,
} from "@t3tools/contracts";
import { webContents } from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SynchronizedRef from "effect/SynchronizedRef";
import {
  PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL,
  PREVIEW_PIN_STATE_CHANNEL,
} from "../ipc/channels.ts";
import {
  PIN_REQUEST_CHANNEL,
  PIN_COMMAND_CHANNEL,
  PIN_STATE_CHANNEL,
  ANNOTATION_CAPTURED_CHANNEL,
  ANNOTATION_SEND_ENABLED_CHANNEL,
  ANNOTATION_VOICE_EVENT_CHANNEL,
  ANNOTATION_VOICE_STATE_CHANNEL,
  ANNOTATION_THEME_CHANNEL,
  CANCEL_PICK_CHANNEL,
  ELEMENT_PICKED_CHANNEL,
  START_PICK_CHANNEL,
} from "./GuestProtocol.ts";
import { isPreviewAnnotationPayload } from "./PickedElementPayload.ts";
import { type PickSession, type PreviewState } from "./PreviewState.ts";
import { type PreviewManagerError } from "./PreviewErrors.ts";

const normalizeCaptureRect = (value: unknown): PreviewAnnotationRect | null => {
  if (typeof value !== "object" || value === null) return null;
  const rect = value as Record<string, unknown>;
  const x = rect["x"];
  const y = rect["y"];
  const width = rect["width"];
  const height = rect["height"];
  if (
    typeof x !== "number" ||
    !Number.isFinite(x) ||
    typeof y !== "number" ||
    !Number.isFinite(y) ||
    typeof width !== "number" ||
    !Number.isFinite(width) ||
    typeof height !== "number" ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return { x, y, width, height };
};

// capturePage returns a 1x NativeImage containing device pixels, so crop() uses
// CSS coordinates scaled by the guest's devicePixelRatio (including page zoom).
const cropAnnotationScreenshot = (
  image: Electron.NativeImage,
  cropRect: PreviewAnnotationRect | null,
  devicePixelRatio: number,
  targetRects: ReadonlyArray<PreviewAnnotationRect>,
): PreviewAnnotationPayload["screenshot"] => {
  const full = image.getSize();
  if (full.width <= 0 || full.height <= 0) return null;
  const scale = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  // Padding or a union of offscreen targets can overlap an empty viewport area.
  // A zero-width/height SVG line can still paint at the top or left edge.
  if (
    targetRects.length > 0 &&
    !targetRects.some(
      (rect) =>
        (rect.width > 0 || rect.height > 0) &&
        rect.x * scale < full.width &&
        rect.y * scale < full.height &&
        (rect.width === 0 ? rect.x >= 0 : rect.x + rect.width > 0) &&
        (rect.height === 0 ? rect.y >= 0 : rect.y + rect.height > 0),
    )
  ) {
    return null;
  }
  if (!cropRect) {
    return {
      dataUrl: image.toDataURL(),
      width: full.width,
      height: full.height,
      cropRect: { x: 0, y: 0, width: full.width, height: full.height },
    };
  }
  const x = Math.max(0, Math.floor(cropRect.x * scale));
  const y = Math.max(0, Math.floor(cropRect.y * scale));
  const right = Math.min(full.width, Math.ceil((cropRect.x + cropRect.width) * scale));
  const bottom = Math.min(full.height, Math.ceil((cropRect.y + cropRect.height) * scale));
  // A target scrolled out of view has no pixels in this capture. Clamping its
  // origin onto the edge would attach an unrelated strip as a successful crop.
  if (right <= x || bottom <= y) return null;
  const cropped = image.crop({
    x,
    y,
    width: right - x,
    height: bottom - y,
  });
  const size = cropped.getSize();
  if (size.width <= 0 || size.height <= 0) return null;
  return { dataUrl: cropped.toDataURL(), width: size.width, height: size.height, cropRect };
};

const decodeAnnotationVoiceEvent = Schema.decodeUnknownOption(
  DesktopPreviewAnnotationVoiceEventSchema,
);

const decodePreviewPin = Schema.decodeUnknownSync(PreviewPinSchema);

const validatePreviewPins = Schema.decodeSync(Schema.Array(PreviewPinSchema));

export function makePreviewPicking({
  annotationSendEnabled,
  annotationThemeRef,
  attempt,
  attemptPromise,
  capturePageWithRetry,
  mainWindowRef,
  pickSessionsRef,
  pinStore,
  replaceMap,
  requireWebContents,
  runFork,
  runPromise,
  tabsRef,
  withWebContentsIfAvailable,
}: PreviewState) {
  const cancelPickElement = Effect.fn("PreviewManager.cancelPickElement")(function* (
    tabId: string,
  ) {
    const session = (yield* Ref.get(pickSessionsRef)).get(tabId);
    if (session) yield* session.cancel;
    else
      yield* withWebContentsIfAvailable("cancelPickElement", tabId, (wc) =>
        wc.send(CANCEL_PICK_CHANNEL),
      ).pipe(Effect.ignore);
  });

  const setAnnotationTheme = Effect.fn("PreviewManager.setAnnotationTheme")(function* (
    theme: DesktopPreviewAnnotationTheme,
  ) {
    yield* Ref.set(annotationThemeRef, theme);
    const tabs = yield* SynchronizedRef.get(tabsRef);
    yield* Effect.forEach(
      tabs.values(),
      (tab) => {
        if (tab.webContentsId == null) return Effect.void;
        const wc = webContents.fromId(tab.webContentsId);
        return !wc || wc.isDestroyed()
          ? Effect.void
          : attempt(
              {
                operation: "setAnnotationTheme",
                tabId: tab.tabId,
                webContentsId: tab.webContentsId,
              },
              () => wc.send(ANNOTATION_THEME_CHANNEL, theme),
            ).pipe(Effect.ignore);
      },
      { discard: true },
    );
  });

  const setAnnotationSendEnabled = Effect.fn("PreviewManager.setAnnotationSendEnabled")(function* (
    tabId: string,
    enabled: boolean,
  ) {
    annotationSendEnabled.set(tabId, enabled);
    const tab = (yield* SynchronizedRef.get(tabsRef)).get(tabId);
    if (tab?.webContentsId == null) return;
    const wc = webContents.fromId(tab.webContentsId);
    if (!wc || wc.isDestroyed()) return;
    yield* attempt({ operation: "setAnnotationSendEnabled", tabId, webContentsId: wc.id }, () => {
      wc.send(ANNOTATION_SEND_ENABLED_CHANNEL, enabled);
    });
  });

  // Voice state reaches a guest only while its pick session, by id, still owns the tab.
  const updateAnnotationVoice = Effect.fn("PreviewManager.updateAnnotationVoice")(function* (
    state: DesktopPreviewAnnotationVoiceState,
  ) {
    const sessions = yield* Ref.get(pickSessionsRef);
    if (sessions.get(state.tabId)?.voiceSessionId !== state.sessionId) return;
    const wc = yield* requireWebContents(state.tabId);
    yield* attempt({ operation: "annotationVoice.update", tabId: state.tabId }, () =>
      wc.send(ANNOTATION_VOICE_STATE_CHANNEL, state),
    );
  });

  const pendingPinBatches = new Map<string, { key: string; ids: readonly string[] }>();

  const pinAction = Effect.fn("PreviewManager.pinAction")(function* (
    tabId: string,
    action: "send" | "accepted" | "close",
    ids: readonly string[],
  ) {
    if (action === "send" || action === "close") {
      const closing = action === "close" ? (yield* Ref.get(pickSessionsRef)).get(tabId) : undefined;
      const wc = yield* requireWebContents(tabId);
      if (action === "close" || annotationSendEnabled.get(tabId) === true)
        yield* attempt({ operation: "pinAction", tabId }, () =>
          wc.send(PIN_COMMAND_CHANNEL, action),
        );
      if (closing) {
        yield* Effect.sleep(500);
        if ((yield* Ref.get(pickSessionsRef)).get(tabId) === closing) yield* closing.cancel;
      }
      return;
    }
    const batch = pendingPinBatches.get(tabId);
    if (!batch || ids.length !== batch.ids.length || ids.some((id) => !batch.ids.includes(id)))
      return;
    yield* attemptPromise({ operation: "pinAccepted", tabId }, async () => {
      await pinStore.markSent(batch.key, ids);
      if (pendingPinBatches.get(tabId) === batch) pendingPinBatches.delete(tabId);
    });
  });

  const pickElement = Effect.fn("PreviewManager.pickElement")(function* (
    tabId: string,
    voice?: DesktopPreviewAnnotationVoiceConfig,
    pins = false,
  ) {
    const wc = yield* requireWebContents(tabId);
    yield* cancelPickElement(tabId);
    const annotationTheme = yield* Ref.get(annotationThemeRef);
    return yield* Effect.callback<PreviewAnnotationSubmissionResult | null, PreviewManagerError>(
      (resume) => {
        const session: PickSession = {
          voiceSessionId: voice?.sessionId,
          cancel: Effect.suspend(() => cancelPickSession()),
        };
        const cleanup = Effect.fn("PreviewManager.cleanupPickElement")(function* () {
          yield* attempt({ operation: "pickElement.cleanup", tabId, webContentsId: wc.id }, () => {
            wc.ipc.removeListener(ELEMENT_PICKED_CHANNEL, onMessage);
            if (pins) {
              wc.ipc.removeHandler(PIN_REQUEST_CHANNEL);
              wc.ipc.removeListener(PIN_STATE_CHANNEL, onPinState);
            }
            wc.ipc.removeListener(ANNOTATION_VOICE_EVENT_CHANNEL, onVoiceEvent);
            wc.off("destroyed", onDestroyed);
            wc.off("did-start-navigation", onNavigated);
            if (pins) wc.off("did-finish-load", onPinLoaded);
          }).pipe(Effect.ignore);
          // A newer session may already own the slot when this one is cancelled.
          yield* Ref.update(pickSessionsRef, (sessions) =>
            sessions.get(tabId) === session
              ? replaceMap(sessions, (copy) => {
                  copy.delete(tabId);
                })
              : sessions,
          );
        });
        let settled = false;
        const claimSettle = (): boolean => {
          if (settled) return false;
          settled = true;
          return true;
        };
        const finishPick = Effect.fn("PreviewManager.finishPickElement")(function* (
          payload: PreviewAnnotationSubmissionResult | null,
        ) {
          yield* cleanup();
          resume(Effect.succeed(payload));
        });
        const settlePick = Effect.fn("PreviewManager.settlePickElement")(function* (
          payload: PreviewAnnotationSubmissionResult | null,
        ) {
          if (!claimSettle()) return;
          yield* finishPick(payload);
        });
        const settle = (payload: PreviewAnnotationSubmissionResult | null) => {
          runFork(settlePick(payload));
        };
        const cancelPickSession = Effect.fn("PreviewManager.cancelPickSession")(function* () {
          if (!claimSettle()) return;
          yield* cleanup();
          const tabs = yield* SynchronizedRef.get(tabsRef);
          const activeTab = tabs.get(tabId);
          if (activeTab?.webContentsId != null) {
            const activeWc = webContents.fromId(activeTab.webContentsId);
            if (activeWc && !activeWc.isDestroyed()) {
              yield* attempt(
                {
                  operation: "cancelPickElement",
                  tabId,
                  webContentsId: activeWc.id,
                },
                () => activeWc.send(CANCEL_PICK_CHANNEL),
              ).pipe(Effect.ignore);
            }
          }
          resume(Effect.succeed(null));
        });
        const onPinState = (_event: Electron.IpcMainEvent, count: unknown) => {
          if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 100)
            return;
          runFork(
            Ref.get(mainWindowRef).pipe(
              Effect.tap((main) =>
                Effect.sync(() => {
                  if (Option.isSome(main) && !main.value.isDestroyed())
                    main.value.webContents.send(PREVIEW_PIN_STATE_CHANNEL, tabId, count);
                }),
              ),
            ),
          );
        };
        const onPinRequest = async (_event: Electron.IpcMainInvokeEvent, request: unknown) => {
          if (settled || typeof request !== "object" || request === null)
            throw new Error("批注会话已关闭");
          const input = request as Record<string, unknown>;
          const key = previewPinKey(wc.getURL());
          if (input.action === "load") return pinStore.load(key);
          if (input.action === "add") return pinStore.add(key, decodePreviewPin(input.pin));
          if (input.action === "setFixed") {
            if (
              input.pageKey !== key ||
              typeof input.id !== "string" ||
              typeof input.fixed !== "boolean"
            )
              throw new Error("批注页面或状态不匹配");
            return pinStore.setFixed(key, input.id, input.fixed);
          }
          if (input.action === "capture") {
            const rect = normalizeCaptureRect(input.rect);
            if (!rect) throw new Error("批注截图范围无效");
            const image = await runPromise(
              capturePageWithRetry(
                { operation: "capturePin", tabId, webContentsId: wc.id },
                tabId,
                wc,
              ),
            );
            return cropAnnotationScreenshot(
              image,
              rect,
              typeof input.ratio === "number" ? input.ratio : 1,
              [rect],
            );
          }
          throw new Error("不支持的批注操作");
        };
        const onMessage = (_event: Electron.IpcMainEvent, ...args: unknown[]): void => {
          const payload = args[0];
          if (!isPreviewAnnotationPayload(payload)) {
            settle(null);
            return;
          }
          if (pins) {
            if (annotationSendEnabled.get(tabId) !== true || !payload.pins?.length) return;
            try {
              validatePreviewPins(payload.pins);
            } catch {
              return;
            }
            const key = previewPinKey(wc.getURL());
            if (payload.pins.some((pin) => pin.pageKey !== key || pin.status !== "unsent")) return;
            pendingPinBatches.set(tabId, { key, ids: payload.pins.map((pin) => pin.id) });
            settle({ annotation: payload, submission: "send" });
            return;
          }
          const cropRect = normalizeCaptureRect(args[1]);
          const submission =
            args[2] === "send" && annotationSendEnabled.get(tabId) === true ? "send" : "attach";
          const devicePixelRatio = typeof args[3] === "number" ? args[3] : 1;
          const targetRects = [
            ...payload.elements.map((target) => target.rect),
            ...payload.regions.map((target) => target.rect),
            ...payload.strokes.map((target) => target.bounds),
          ];
          runFork(
            capturePageWithRetry(
              { operation: "captureAnnotationScreenshot", tabId, webContentsId: wc.id },
              tabId,
              wc,
            ).pipe(
              Effect.map((image) =>
                cropAnnotationScreenshot(image, cropRect, devicePixelRatio, targetRects),
              ),
              Effect.tapError((error) =>
                Effect.logWarning("preview annotation screenshot failed").pipe(
                  Effect.annotateLogs({ tabId, webContentsId: wc.id, error: error.message }),
                ),
              ),
              Effect.withSpan("PreviewManager.captureAnnotationScreenshot"),
              Effect.match({
                onFailure: (): PreviewAnnotationSubmissionResult => ({
                  annotation: payload,
                  submission,
                  screenshotFailed: true,
                }),
                onSuccess: (screenshot): PreviewAnnotationSubmissionResult =>
                  screenshot === null
                    ? { annotation: payload, submission, screenshotFailed: true }
                    : { annotation: { ...payload, screenshot }, submission },
              }),
              Effect.flatMap((result) => {
                // Late captures must not signal an overlay that may now belong to a newer pick.
                if (!claimSettle()) return Effect.void;
                return attempt(
                  { operation: "pickElement.captureComplete", tabId, webContentsId: wc.id },
                  () => {
                    if (!wc.isDestroyed()) wc.send(ANNOTATION_CAPTURED_CHANNEL);
                  },
                ).pipe(Effect.ignore, Effect.andThen(finishPick(result)));
              }),
            ),
          );
        };
        // Only this guest's listener sees these; the renderer still checks the session id.
        const onVoiceEvent = (_event: Electron.IpcMainEvent, value: unknown) => {
          const decoded = decodeAnnotationVoiceEvent(value);
          if (settled || !voice || Option.isNone(decoded)) return;
          if (decoded.value.sessionId !== voice.sessionId) return;
          runFork(
            Effect.gen(function* () {
              const window = yield* Ref.get(mainWindowRef);
              if (Option.isNone(window) || window.value.isDestroyed()) return;
              yield* attempt({ operation: "annotationVoice.forward", tabId }, () =>
                window.value.webContents.send(
                  PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL,
                  tabId,
                  decoded.value,
                ),
              ).pipe(Effect.ignore);
            }),
          );
        };
        const onPinLoaded = () => {
          if (!pins || settled || wc.isDestroyed()) return;
          runFork(
            Ref.get(annotationThemeRef).pipe(
              Effect.tap((theme) =>
                attempt({ operation: "pins.reanchor", tabId }, () =>
                  wc.send(
                    START_PICK_CHANNEL,
                    theme,
                    annotationSendEnabled.get(tabId) === true,
                    undefined,
                    true,
                  ),
                ),
              ),
              Effect.ignore,
            ),
          );
        };
        const onDestroyed = () => settle(null);
        const onNavigated = (
          event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
        ) => {
          if (event.isMainFrame && !pins) settle(null);
        };
        const registerPickElement = Effect.fn("PreviewManager.registerPickElement")(function* () {
          // Atomically swap/cancel overlapping picks so another pick cannot claim a transient empty slot.
          const replaced = yield* Ref.modify(pickSessionsRef, (sessions) => [
            sessions.get(tabId) ?? null,
            replaceMap(sessions, (copy) => {
              copy.set(tabId, session);
            }),
          ]);
          if (replaced) yield* replaced.cancel;
          // A newer pick may cancel during teardown; do not leak listeners or start an abandoned overlay.
          if (settled) return;
          yield* attempt({ operation: "pickElement.register", tabId, webContentsId: wc.id }, () => {
            wc.ipc.on(ELEMENT_PICKED_CHANNEL, onMessage);
            if (pins) {
              wc.ipc.handle(PIN_REQUEST_CHANNEL, onPinRequest);
              wc.ipc.on(PIN_STATE_CHANNEL, onPinState);
            }
            if (voice) wc.ipc.on(ANNOTATION_VOICE_EVENT_CHANNEL, onVoiceEvent);
            wc.once("destroyed", onDestroyed);
            wc.on("did-start-navigation", onNavigated);
            if (pins) wc.on("did-finish-load", onPinLoaded);
            if (!wc.isFocused()) wc.focus();
            wc.send(
              START_PICK_CHANNEL,
              annotationTheme,
              annotationSendEnabled.get(tabId) === true,
              voice,
              ...(pins ? [true] : []),
            );
          });
        });
        runFork(
          registerPickElement().pipe(
            Effect.catch((error: PreviewManagerError) => {
              if (!claimSettle()) return Effect.void;
              resume(Effect.fail(error));
              return cleanup();
            }),
          ),
        );
        return session.cancel;
      },
    );
  });
  return {
    cancelPickElement,
    pickElement,
    pinAction,
    updateAnnotationVoice,
    setAnnotationTheme,
    setAnnotationSendEnabled,
  };
}
