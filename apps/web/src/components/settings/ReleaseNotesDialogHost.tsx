import {
  decodeGlimmerReleaseNotesManifest,
  normalizeGlimmerVersion,
  resolvePendingGlimmerReleaseNotes,
  resolveVisibleGlimmerReleaseNotes,
  splitGlimmerReleaseNoteLead,
  tokenizeGlimmerReleaseNoteInline,
  type GlimmerReleaseNoteEntry,
} from "@t3tools/shared/glimmerReleaseNotes";
import { T, Var } from "gt-react";
import { MegaphoneIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { glimmerReleaseNotes } from "virtual:glimmer-release-notes";

import { APP_VERSION } from "../../branding";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { closeReleaseNotesDialog, useReleaseNotesState } from "../../state/releaseNotes";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

const FULLWIDTH_COLON = "\uFF1A";
const MAX_HIGHLIGHT_ITEMS = 4;

interface HighlightEntryItem {
  readonly heading: string;
  readonly raw: string;
}

function extractEntryHighlights(entry: GlimmerReleaseNoteEntry): {
  readonly items: ReadonlyArray<HighlightEntryItem>;
  readonly totalCount: number;
  readonly hasMoreDetails: boolean;
} {
  const queues = entry.sections.map((section) => ({
    heading: section.heading,
    items: [...section.items],
  }));
  const totalCount = queues.reduce((sum, q) => sum + q.items.length, 0);
  const picked: HighlightEntryItem[] = [];
  let cursor = 0;
  while (picked.length < MAX_HIGHLIGHT_ITEMS) {
    let advanced = false;
    for (const queue of queues) {
      const next = queue.items[cursor];
      if (next !== undefined) {
        picked.push({ heading: queue.heading, raw: next });
        advanced = true;
        if (picked.length >= MAX_HIGHLIGHT_ITEMS) break;
      }
    }
    if (!advanced) break;
    cursor += 1;
  }
  const hasMoreDetails =
    totalCount > picked.length ||
    entry.sections.length > 1 ||
    picked.some((item) => {
      const { lead, body } = splitGlimmerReleaseNoteLead(item.raw);
      return Boolean(lead && body.length > 90);
    });
  return { items: picked, totalCount, hasMoreDetails };
}

function ReleaseNoteInlineText({ text }: { readonly text: string }) {
  const parts = tokenizeGlimmerReleaseNoteInline(text);
  return (
    <>
      {parts.map((part) =>
        part.kind === "code" ? (
          <code
            key={`${part.kind}-${part.offset}`}
            className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground"
          >
            {part.value}
          </code>
        ) : part.kind === "bold" ? (
          <strong key={`${part.kind}-${part.offset}`} className="font-medium text-foreground">
            {part.value}
          </strong>
        ) : (
          <Fragment key={`${part.kind}-${part.offset}`}>{part.value}</Fragment>
        ),
      )}
    </>
  );
}

function ReleaseNoteEntryHighlights({
  entry,
  showVersionHeader,
  showDivider,
}: {
  readonly entry: GlimmerReleaseNoteEntry;
  readonly showVersionHeader: boolean;
  readonly showDivider: boolean;
}) {
  const { items } = extractEntryHighlights(entry);
  return (
    <section
      data-release-notes-mode="highlights"
      className={showDivider ? "space-y-3 border-t border-border/60 pt-4" : "space-y-3"}
    >
      {showVersionHeader ? (
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-medium text-foreground">
            {`v${entry.version}`}
          </span>
          {entry.date ? <span className="text-xs text-muted-foreground">{entry.date}</span> : null}
        </div>
      ) : null}

      <ul className="space-y-2.5">
        {items.map((item) => {
          const { lead, body } = splitGlimmerReleaseNoteLead(item.raw);
          return (
            <li
              key={`${entry.version}-${item.heading}-${item.raw}`}
              className="flex items-start gap-2.5 text-sm leading-relaxed text-foreground/90"
            >
              <span
                aria-hidden="true"
                className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/70"
              />
              <span className="min-w-0 flex-1 break-words">
                {lead ? (
                  <>
                    <strong className="font-medium text-foreground">
                      <ReleaseNoteInlineText text={lead} />
                    </strong>
                    {FULLWIDTH_COLON}
                    <span className="text-muted-foreground">
                      <ReleaseNoteInlineText text={body} />
                    </span>
                  </>
                ) : (
                  <ReleaseNoteInlineText text={body} />
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ReleaseNoteEntryBlock({
  entry,
  showVersionHeader,
  showDivider,
}: {
  readonly entry: GlimmerReleaseNoteEntry;
  readonly showVersionHeader: boolean;
  readonly showDivider: boolean;
}) {
  return (
    <section
      data-release-notes-mode="full"
      className={showDivider ? "space-y-3 border-t border-border/60 pt-4" : "space-y-3"}
    >
      {showVersionHeader ? (
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-medium text-foreground">
            {`v${entry.version}`}
          </span>
          {entry.date ? <span className="text-xs text-muted-foreground">{entry.date}</span> : null}
        </div>
      ) : null}

      <div className="space-y-3.5">
        {entry.sections.map((section) => (
          <div key={`${entry.version}-${section.heading || "general"}`} className="space-y-2">
            {section.heading ? (
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground">
                {section.heading}
              </h3>
            ) : null}
            <ul className="space-y-2.5">
              {section.items.map((item) => {
                const { lead, body } = splitGlimmerReleaseNoteLead(item);
                return (
                  <li
                    key={`${entry.version}-${section.heading}-${item}`}
                    className="flex items-start gap-2.5 text-sm leading-relaxed text-foreground/90"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/70"
                    />
                    <span className="min-w-0 flex-1 break-words">
                      {lead ? (
                        <>
                          <strong className="font-medium text-foreground">
                            <ReleaseNoteInlineText text={lead} />
                          </strong>
                          {FULLWIDTH_COLON}
                          <span className="text-muted-foreground">
                            <ReleaseNoteInlineText text={body} />
                          </span>
                        </>
                      ) : (
                        <ReleaseNoteInlineText text={body} />
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

export interface ReleaseNotesDialogHostProps {
  readonly allowAutoOpen?: boolean;
  readonly currentVersion?: string;
  readonly entries?: ReadonlyArray<GlimmerReleaseNoteEntry>;
}

const DEFAULT_ENTRIES = decodeGlimmerReleaseNotesManifest(glimmerReleaseNotes).entries;
const DEFAULT_ALLOW_AUTO_OPEN = import.meta.env.MODE !== "test";

export function ReleaseNotesDialogHost({
  allowAutoOpen = DEFAULT_ALLOW_AUTO_OPEN,
  currentVersion,
  entries = DEFAULT_ENTRIES,
}: ReleaseNotesDialogHostProps) {
  const storeState = useReleaseNotesState();
  const desktopState = useDesktopUpdateState();
  const [showEarlier, setShowEarlier] = useState(false);
  const [showFullNotes, setShowFullNotes] = useState(false);

  const activeVersion = normalizeGlimmerVersion(
    currentVersion ?? desktopState?.currentVersion ?? APP_VERSION,
  );
  const pendingEntries = resolvePendingGlimmerReleaseNotes({
    currentVersion: activeVersion,
    lastSeenVersion: storeState.lastSeenVersion,
    entries,
  });
  const allVisibleEntries = resolveVisibleGlimmerReleaseNotes({
    currentVersion: activeVersion,
    entries,
  });

  const isAutoOpen = allowAutoOpen && pendingEntries.length > 0;
  const isOpen = storeState.manualOpen || isAutoOpen;
  const isUpgradeAnnouncement = isAutoOpen && !storeState.manualOpen;

  const primaryEntries = isUpgradeAnnouncement
    ? pendingEntries
    : allVisibleEntries.length > 0
      ? [allVisibleEntries[0]!]
      : [];
  const displayedEntries = showEarlier ? allVisibleEntries : primaryEntries;
  const latestEntry = displayedEntries[0] ?? null;
  const hasEarlierEntries = allVisibleEntries.length > primaryEntries.length;
  const hasExpandableDetails = displayedEntries.some(
    (entry) => extractEntryHighlights(entry).hasMoreDetails,
  );
  const showEntryHeaders = displayedEntries.length > 1;

  const handleClose = () => {
    setShowEarlier(false);
    setShowFullNotes(false);
    closeReleaseNotesDialog(activeVersion ?? latestEntry?.version ?? null);
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          {latestEntry ? (
            <div className="mb-1 flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                <MegaphoneIcon className="size-3.5" aria-hidden="true" />
                <span>{`v${latestEntry.version}`}</span>
              </span>
              {latestEntry.date ? (
                <span className="text-xs text-muted-foreground">{latestEntry.date}</span>
              ) : null}
            </div>
          ) : null}
          <DialogTitle>
            {isUpgradeAnnouncement && latestEntry ? (
              <T>
                Glimmer updated to v<Var>{latestEntry.version}</Var>
              </T>
            ) : (
              <T>What's new in Glimmer</T>
            )}
          </DialogTitle>
          <DialogDescription>
            {isUpgradeAnnouncement && primaryEntries.length > 1 ? (
              <T>
                Highlights from your last <Var>{primaryEntries.length}</Var> updates.
              </T>
            ) : isUpgradeAnnouncement ? (
              <T>Here is what changed in this update.</T>
            ) : (
              <T>Recent improvements and fixes in this version.</T>
            )}
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          {displayedEntries.length > 0 ? (
            <div className="space-y-4">
              {displayedEntries.map((entry, index) =>
                showFullNotes ? (
                  <ReleaseNoteEntryBlock
                    key={entry.version}
                    entry={entry}
                    showVersionHeader={showEntryHeaders && index > 0}
                    showDivider={index > 0}
                  />
                ) : (
                  <ReleaseNoteEntryHighlights
                    key={entry.version}
                    entry={entry}
                    showVersionHeader={showEntryHeaders && index > 0}
                    showDivider={index > 0}
                  />
                ),
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              <T>No release notes are available for this build yet.</T>
            </p>
          )}
        </DialogPanel>

        <DialogFooter>
          {hasExpandableDetails || hasEarlierEntries ? (
            <div className="flex flex-wrap items-center gap-1 sm:me-auto">
              {hasExpandableDetails ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowFullNotes((current) => !current)}
                >
                  {showFullNotes ? <T>Highlights only</T> : <T>View full notes</T>}
                </Button>
              ) : null}
              {hasEarlierEntries ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowEarlier((current) => !current)}
                >
                  {showEarlier ? <T>Latest only</T> : <T>Earlier versions</T>}
                </Button>
              ) : null}
            </div>
          ) : null}
          <DialogAction onClick={handleClose}>
            {isUpgradeAnnouncement ? <T>Got it</T> : <T>Done</T>}
          </DialogAction>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
