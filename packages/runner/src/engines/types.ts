import type { ChildCaseOutput, ChildRequest, RunStatus } from "../protocol.ts";

export type EngineOutput = {
  status: RunStatus;
  cases: ChildCaseOutput[];
  stdout: string;
  error?: string;
};

/** A language engine living inside the child process. One run at a time. */
export interface Engine {
  /** Optional slow, uninterruptible step (TypeScript type stripping), run before `run`. */
  prepare?(request: ChildRequest): void;
  run(request: ChildRequest): Promise<EngineOutput>;
}
