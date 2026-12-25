export class InputError extends Error {}
export interface GuardBarkSender {
  (notification: {
    readonly title: string;
    readonly body: string;
    readonly url: string;
  }): Promise<{ readonly ok: boolean }>;
}
export function createGuard(
  dir?: string,
  options?: { readonly sendBark?: GuardBarkSender },
): {
  readonly tick: (date?: Date, options?: { readonly sendBark?: GuardBarkSender }) => Promise<void>;
  readonly run: (operation: string, body: unknown) => Promise<unknown>;
};
export function installed(): Promise<boolean>;
export function exitAlert(
  now?: number,
): Promise<
  { readonly title: string; readonly body: string; readonly delivered: () => void } | undefined
>;
