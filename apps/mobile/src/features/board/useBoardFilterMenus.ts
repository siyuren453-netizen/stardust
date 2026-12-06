import { useGT } from "gt-react-native";
import { useMemo, type Dispatch, type SetStateAction } from "react";
import { Keyboard } from "react-native";

import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar";
import type { BoardFilterSheetHostOption } from "./BoardFilterSheet";
import { DEFAULT_BOARD_TAB_FILTERS, RANGE_OPTIONS, type BoardTabFilters } from "./boardHelpers";
import { triggerLightSelectionHaptic } from "./boardHaptics";

export function useBoardFilterMenus({
  activeFilters,
  setActiveFilters,
  rangeShortLabel,
  setNowMs,
  setFilterSheetOpen,
  hostOptions,
  collabHostId,
  setCollabHostId,
}: {
  readonly activeFilters: BoardTabFilters;
  readonly setActiveFilters: Dispatch<SetStateAction<BoardTabFilters>>;
  readonly rangeShortLabel: string;
  readonly setNowMs: Dispatch<SetStateAction<number>>;
  readonly setFilterSheetOpen: Dispatch<SetStateAction<boolean>>;
  readonly hostOptions: readonly BoardFilterSheetHostOption[];
  readonly collabHostId: string | null;
  readonly setCollabHostId: Dispatch<SetStateAction<string | null>>;
}) {
  const gt = useGT();

  const taskFilterMenu: AppBarMenu = useMemo(() => {
    const customized =
      activeFilters.range !== "all" ||
      activeFilters.environmentId !== null ||
      activeFilters.projectKey !== null ||
      activeFilters.bucket !== "all";
    const items: AppBarMenuItem[] = [
      {
        id: "range-group",
        title: gt("Time range"),
        inline: true,
        items: RANGE_OPTIONS.map((option) => ({
          id: `range:${option.value}`,
          title: option.label,
          selected: activeFilters.range === option.value,
          onPress: () => {
            triggerLightSelectionHaptic();
            setActiveFilters((prev) => ({ ...prev, range: option.value }));
            setNowMs(Date.now());
          },
        })),
      },
      {
        id: "open-filter-sheet",
        title: gt("More filters…"),
        icon: "slider.horizontal.3",
        onPress: () => {
          triggerLightSelectionHaptic();
          Keyboard.dismiss();
          setFilterSheetOpen(true);
        },
      },
      ...(customized
        ? [
            {
              id: "reset-filters",
              title: gt("Reset all filters"),
              icon: "arrow.counterclockwise",
              destructive: true,
              onPress: () => {
                triggerLightSelectionHaptic();
                setActiveFilters(DEFAULT_BOARD_TAB_FILTERS);
              },
            } satisfies AppBarMenuItem,
          ]
        : []),
    ];
    return {
      title: gt("Filters · {range}", { range: rangeShortLabel }),
      icon: customized
        ? "line.3.horizontal.decrease.circle.fill"
        : "line.3.horizontal.decrease.circle",
      items,
    };
  }, [activeFilters, rangeShortLabel, gt, setActiveFilters, setFilterSheetOpen, setNowMs]);

  const collabHostMenu: AppBarMenu | null = useMemo(() => {
    if (hostOptions.length <= 1) return null;
    const customized = collabHostId !== null;
    return {
      title: gt("Filter hosts"),
      icon: customized
        ? "line.3.horizontal.decrease.circle.fill"
        : "line.3.horizontal.decrease.circle",
      items: [
        {
          id: "collab-host:all",
          title: gt("All online hosts"),
          selected: collabHostId === null,
          onPress: () => setCollabHostId(null),
        },
        ...hostOptions.map((host) => ({
          id: `collab-host:${host.environmentId}`,
          title: host.label,
          subtitle: host.online ? gt("Online") : gt("Offline"),
          selected: collabHostId === host.environmentId,
          onPress: () => setCollabHostId(host.environmentId),
        })),
      ],
    };
  }, [collabHostId, gt, hostOptions, setCollabHostId]);

  return { taskFilterMenu, collabHostMenu };
}
