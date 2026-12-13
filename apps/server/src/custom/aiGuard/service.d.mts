export function createGuard(dir?: string): {
  readonly tick: () => Promise<void>;
  readonly run: (operation: string, body: unknown) => Promise<unknown>;
};
export function installed(): boolean;
