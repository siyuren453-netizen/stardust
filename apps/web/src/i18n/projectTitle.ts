import type { Project } from "../types";

export function getProjectDisplayTitle(
  project: Pick<Project, "isScratch" | "title">,
  noProjectTitle: string,
): string {
  return project.isScratch && project.title === "No project" ? noProjectTitle : project.title;
}
