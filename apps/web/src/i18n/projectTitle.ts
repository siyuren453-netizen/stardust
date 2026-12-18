import type { Project } from "../types";

export function getProjectDisplayTitle(
  project: Pick<Project, "isScratch" | "title">,
  noProjectTitle: string,
): string {
  return project.isScratch ? noProjectTitle : project.title;
}
