// Runs `next <command>` bound to 127.0.0.1 on LOOPWISE_PORT (default 3737).
// Started with `node --env-file-if-exists=../../.env` so the root .env supplies the port.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const command = process.argv[2] ?? "dev";
const port = process.env.LOOPWISE_PORT || "3737";
const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");

const child = spawn(process.execPath, [nextBin, command, "-H", "127.0.0.1", "-p", port], {
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
