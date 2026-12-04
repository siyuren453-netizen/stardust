import { Link, useLocation } from "@tanstack/react-router";
import {
  DownloadIcon,
  FileTextIcon,
  FolderIcon,
  InboxIcon,
  PackageIcon,
  SmartphoneIcon,
} from "lucide-react";
import { useUiText } from "../../../i18n/useUiText";

export function TransferSecondaryNav() {
  const text = useUiText();
  const place = useLocation({ select: (location) => location.search.place });
  const locations = [
    { label: text("Transfer box"), place: undefined, icon: InboxIcon },
    { label: text("Release packages"), place: "releases", icon: PackageIcon },
    { label: text("Mobile builds"), place: "mobile-releases", icon: SmartphoneIcon },
    { label: text("Downloads location"), place: "downloads", icon: DownloadIcon },
    { label: text("Documents location"), place: "documents", icon: FileTextIcon },
    { label: "D:\\ai", place: "workspace", icon: FolderIcon },
  ];
  return (
    <nav aria-label={text("Quick locations")} className="grid gap-0.5">
      {locations.map((entry) => (
        <Link
          key={entry.label}
          to="/transfer"
          search={{ place: entry.place }}
          aria-current={place === entry.place ? "page" : undefined}
          activeOptions={{ exact: true, includeSearch: true, explicitUndefined: true }}
          className="flex h-7.5 items-center gap-2.25 rounded-composer-control px-2 text-stardust-body text-muted-foreground hover:bg-accent aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:ring-1 aria-[current=page]:ring-inset aria-[current=page]:ring-border"
        >
          <entry.icon aria-hidden className="size-4" />
          <span className="truncate">{entry.label}</span>
        </Link>
      ))}
    </nav>
  );
}
