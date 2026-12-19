// Subprocess helper: execFile with an argument array (never a shell), a timeout, and a
// bounded output buffer.
import { execFile } from "node:child_process";

export type RunResult = { stdout: string; stderr: string; code: number | null };

export class CommandMissingError extends Error {
  constructor(readonly command: string) {
    super(`${command} is not installed`);
    this.name = "CommandMissingError";
  }
}

export class CommandTimeoutError extends Error {
  constructor(readonly command: string) {
    super(`${command} timed out`);
    this.name = "CommandTimeoutError";
  }
}

export function run(
  command: string,
  args: string[],
  options: { timeoutMs: number; maxBufferBytes?: number },
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        timeout: options.timeoutMs,
        killSignal: "SIGKILL",
        maxBuffer: options.maxBufferBytes ?? 64 * 1024 * 1024,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (!error) return resolve({ stdout, stderr, code: 0 });
        const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: unknown };
        if (failure.code === "ENOENT") return reject(new CommandMissingError(command));
        if (failure.killed) return reject(new CommandTimeoutError(command));
        const code = typeof failure.code === "number" ? failure.code : null;
        resolve({ stdout: String(stdout), stderr: String(stderr), code });
      },
    );
  });
}
