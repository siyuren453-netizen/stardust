import type { Project } from "../types";

export function getProjectDisplayTitle(
  project: Pick<Project, "isScratch" | "title"> & {
    readonly hasCustomTitle?: boolean | undefined;
  },
  noProjectTitle: string,
): string {
  return project.hasCustomTitle !== true && project.title === "No project"
    ? noProjectTitle
    : project.title;
}
