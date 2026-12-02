let activeTaskCount = 0;

export function getDesktopActiveTaskCount(): number {
  return activeTaskCount;
}

export function setDesktopActiveTaskCount(count: number): void {
  activeTaskCount = count;
}
