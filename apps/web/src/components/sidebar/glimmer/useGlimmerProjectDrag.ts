import {
  PointerSensor,
  closestCorners,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragCancelEvent,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import type { SidebarProjectSortOrder } from "@t3tools/contracts/settings";
import { useRef } from "react";
import { getProjectOrderKey } from "../../../logicalProject";
import type { SidebarProjectSnapshot } from "../../../sidebarProjectGrouping";
import type { Project } from "../../../types";

export function useGlimmerProjectDrag(input: {
  readonly sidebarProjectSortOrder: SidebarProjectSortOrder;
  readonly sidebarProjects: readonly SidebarProjectSnapshot[];
  readonly orderedProjects: readonly Project[];
  readonly reorderProjects: (
    orderedProjectKeys: readonly string[],
    activeMemberKeys: readonly string[],
    overMemberKeys: readonly string[],
  ) => void;
}) {
  const { sidebarProjectSortOrder, sidebarProjects, orderedProjects, reorderProjects } = input;
  const dragInProgressRef = useRef(false);
  const suppressProjectClickAfterDragRef = useRef(false);
  const suppressProjectClickForContextMenuRef = useRef(false);

  const projectDnDSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const projectCollisionDetection: CollisionDetection = (args) => {
    const pointerCollisions = pointerWithin(args);
    if (pointerCollisions.length > 0) {
      return pointerCollisions;
    }
    return closestCorners(args);
  };

  const handleProjectDragEnd = (event: DragEndEvent) => {
    if (sidebarProjectSortOrder !== "manual") {
      dragInProgressRef.current = false;
      return;
    }
    dragInProgressRef.current = false;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const providerGroup = (id: string | number) => {
      try {
        const decoded = JSON.parse(String(id));
        return decoded[0] === "provider-project" ? decoded[1] : null;
      } catch {
        return null;
      }
    };
    if (providerGroup(active.id) !== providerGroup(over.id)) return;
    const sourceKey = (id: string | number) => {
      try {
        const decoded = JSON.parse(String(id));
        return decoded[0] === "provider-project"
          ? decoded[2]
          : decoded[0] === "project-first"
            ? decoded[1]
            : id;
      } catch {
        return id;
      }
    };
    const activeProject = sidebarProjects.find(
      (project) => project.projectKey === sourceKey(active.id),
    );
    const overProject = sidebarProjects.find(
      (project) => project.projectKey === sourceKey(over.id),
    );
    if (!activeProject || !overProject || activeProject.environmentId !== overProject.environmentId)
      return;
    const activeMemberKeys = activeProject.memberProjects.map(
      (member) => member.physicalProjectKey,
    );
    const overMemberKeys = overProject.memberProjects.map((member) => member.physicalProjectKey);
    reorderProjects(orderedProjects.map(getProjectOrderKey), activeMemberKeys, overMemberKeys);
  };

  const handleProjectDragStart = (_event: DragStartEvent) => {
    if (sidebarProjectSortOrder !== "manual") {
      return;
    }
    dragInProgressRef.current = true;
    suppressProjectClickAfterDragRef.current = true;
  };

  const handleProjectDragCancel = (_event: DragCancelEvent) => {
    dragInProgressRef.current = false;
  };

  return {
    dragInProgressRef,
    suppressProjectClickAfterDragRef,
    suppressProjectClickForContextMenuRef,
    projectDnDSensors,
    projectCollisionDetection,
    handleProjectDragStart,
    handleProjectDragEnd,
    handleProjectDragCancel,
  };
}
