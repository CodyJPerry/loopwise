#!/usr/bin/env node
// Test stand-in for a `claude -p` call that ignores SIGTERM, so only SIGKILL stops it.
process.on("SIGTERM", () => {});
setTimeout(() => process.exit(0), 60_000);
