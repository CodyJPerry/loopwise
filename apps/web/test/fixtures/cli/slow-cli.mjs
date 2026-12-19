#!/usr/bin/env node
// Test stand-in for a `claude -p` call that never answers. Default SIGTERM handling: exits at once.
setTimeout(() => process.exit(0), 60_000);
