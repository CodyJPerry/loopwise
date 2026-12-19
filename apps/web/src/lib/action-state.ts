/** What every form-backing server action returns. Safe to import from client components. */
export type ActionState =
  | { status: "idle" }
  | { status: "success"; message?: string }
  | { status: "error"; message: string; fieldErrors?: Partial<Record<string, string>> };

export const IDLE: ActionState = { status: "idle" };
