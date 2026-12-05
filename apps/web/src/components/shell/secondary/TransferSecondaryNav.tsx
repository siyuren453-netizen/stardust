import { Link, useLocation } from "@tanstack/react-router";
import {
  DownloadIcon,
  FileTextIcon,
  FolderIcon,
  HardDriveIcon,
  HomeIcon,
  InboxIcon,
  MonitorIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useUiText } from "../../../i18n/useUiText";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { fetchHostFsRoots, type HostFsRoot } from "../../../custom/fileTransferClient";

function iconForRoot(root: HostFsRoot) {
  if (root.kind === "drive") return HardDriveIcon;
  switch (root.id) {
    case "downloads":
      return DownloadIcon;
    case "documents":
      return FileTextIcon;
    case "desktop":
      return MonitorIcon;
    case "home":
      return HomeIcon;
    default:
      return FolderIcon;
  }
}

export function TransferSecondaryNav() {
  const text = useUiText();
  const place = useLocation({ select: (location) => location.search.place });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [loadedRoots, setLoadedRoots] = useState<{
    readonly environmentId: string | null;
    readonly roots: readonly HostFsRoot[];
  }>({ environmentId: null, roots: [] });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads dynamic host filesystem roots for the active machine so quick locations never hardcode machine-specific paths
  useEffect(() => {
    if (!primaryEnvironmentId) {
      return;
    }
    const controller = new AbortController();
    void fetchHostFsRoots({
      environmentId: primaryEnvironmentId,
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return;
      setLoadedRoots({
        environmentId: primaryEnvironmentId,
        roots: result.ok ? result.data.roots : [],
      });
    });
    return () => controller.abort();
  }, [primaryEnvironmentId]);

  const roots = loadedRoots.environmentId === primaryEnvironmentId ? loadedRoots.roots : [];

  const locations = [
    { key: "box", label: text("Transfer box"), place: undefined, icon: InboxIcon },
    ...roots.slice(0, 8).map((root) => ({
      key: root.id,
      label: root.label,
      place: root.id,
      icon: iconForRoot(root),
    })),
  ];

  return (
    <nav aria-label={text("Quick locations")} className="grid gap-0.5">
      {locations.map((entry) => (
        <Link
          key={entry.key}
          to="/transfer"
          search={{ place: entry.place }}
          aria-current={place === entry.place ? "page" : undefined}
          activeOptions={{ exact: true, includeSearch: true, explicitUndefined: true }}
          className="flex h-7.5 items-center gap-2.25 rounded-composer-control px-2 text-stardust-body text-muted-foreground hover:bg-accent aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:ring-1 aria-[current=page]:ring-inset aria-[current=page]:ring-border"
        >
          <entry.icon aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{entry.label}</span>
        </Link>
      ))}
    </nav>
  );
}
