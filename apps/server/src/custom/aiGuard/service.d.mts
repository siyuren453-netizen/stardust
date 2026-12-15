export class InputError extends Error {}
export function createGuard(dir?: string): {
  readonly tick: () => Promise<void>;
  readonly run: (operation: string, body: unknown) => Promise<unknown>;
};
export function installed(): boolean;
export function exitAlert(
  now?: number,
): { readonly title: string; readonly body: string; readonly delivered: () => void } | undefined;
