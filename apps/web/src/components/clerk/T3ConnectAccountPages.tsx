import { useAuth, useClerk } from "@clerk/react";
import { MessageSquareIcon, ServerIcon, SmartphoneIcon } from "lucide-react";
import { msg, useMessages } from "gt-react";
import { lazy, Suspense, type ReactNode, useState } from "react";
import { createPortal } from "react-dom";

const MobileClientsUserProfilePage = lazy(() =>
  import("./MobileClientsUserProfilePage").then((module) => ({
    default: module.MobileClientsUserProfilePage,
  })),
);
const T3ChatUserProfilePage = lazy(() =>
  import("./T3ChatUserProfilePage").then((module) => ({ default: module.T3ChatUserProfilePage })),
);
const T3ConnectUserProfilePage = lazy(() =>
  import("./T3ConnectUserProfilePage").then((module) => ({
    default: module.T3ConnectUserProfilePage,
  })),
);

export const T3_CONNECT_ACCOUNT_PAGES = [
  {
    label: msg("Mobile clients"),
    url: "mobile-clients",
    icon: <SmartphoneIcon className="size-4" />,
    content: (
      <Suspense fallback={null}>
        <MobileClientsUserProfilePage />
      </Suspense>
    ),
  },
  {
    label: msg("Remote Connect"),
    url: "t3-connect",
    icon: <ServerIcon className="size-4" />,
    content: (
      <Suspense fallback={null}>
        <T3ConnectUserProfilePage />
      </Suspense>
    ),
  },
  {
    label: msg("External Chat"),
    url: "t3-chat",
    icon: <MessageSquareIcon className="size-4" />,
    content: (
      <Suspense fallback={null}>
        <T3ChatUserProfilePage />
      </Suspense>
    ),
  },
] as const;

export type T3ConnectAccountPageUrl = (typeof T3_CONNECT_ACCOUNT_PAGES)[number]["url"];

type PortalTargets = Readonly<Record<string, HTMLDivElement | undefined>>;

/** Keep portals rendered while the modal can open; Clerk owns the custom-page DOM nodes. */
export function useT3ConnectAccountPage(): {
  readonly open: ((page?: T3ConnectAccountPageUrl) => void) | null;
  readonly portals: ReactNode;
} {
  const clerk = useClerk();
  const { isSignedIn } = useAuth();
  const m = useMessages();
  const [targets, setTargets] = useState<PortalTargets>({});

  const open = (page: T3ConnectAccountPageUrl = "t3-connect") => {
    const setTarget = (key: string, element: HTMLDivElement | undefined) =>
      setTargets((current) => ({ ...current, [key]: element }));
    clerk.openUserProfile({
      __experimental_startPath: `/${page}`,
      customPages: T3_CONNECT_ACCOUNT_PAGES.map((page) => ({
        label: m(page.label),
        url: page.url,
        mount: (element: HTMLDivElement) => setTarget(`content:${page.url}`, element),
        unmount: () => setTarget(`content:${page.url}`, undefined),
        mountIcon: (element: HTMLDivElement) => setTarget(`icon:${page.url}`, element),
        unmountIcon: () => setTarget(`icon:${page.url}`, undefined),
      })),
    });
  };

  const portals = T3_CONNECT_ACCOUNT_PAGES.flatMap((page) => {
    const content = targets[`content:${page.url}`];
    const icon = targets[`icon:${page.url}`];
    return [
      content ? createPortal(page.content, content, `content:${page.url}`) : null,
      icon ? createPortal(page.icon, icon, `icon:${page.url}`) : null,
    ];
  });

  return { open: isSignedIn ? open : null, portals };
}
