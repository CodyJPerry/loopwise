import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const envPath = path.join(root, ".env");
const examplePath = path.join(root, ".env.example");

if (!existsSync(envPath)) {
  copyFileSync(examplePath, envPath);
  console.log("Created .env from .env.example");
} else {
  console.log(".env already exists, keeping it");
}

let env = readFileSync(envPath, "utf8");
const tokenLine = /^LOOPWISE_CAPTURE_TOKEN=(.*)$/m;
const current = tokenLine.exec(env)?.[1]?.trim();

if (current) {
  console.log("LOOPWISE_CAPTURE_TOKEN already set, keeping it");
} else {
  const token = randomBytes(24).toString("hex");
  env = tokenLine.test(env)
    ? env.replace(tokenLine, `LOOPWISE_CAPTURE_TOKEN=${token}`)
    : `${env.trimEnd()}\nLOOPWISE_CAPTURE_TOKEN=${token}\n`;
  writeFileSync(envPath, env, { mode: 0o600 });
  console.log("Generated LOOPWISE_CAPTURE_TOKEN (paste it into the extension options page)");
}

// .env holds the capture token: owner read/write only, whether new or pre-existing.
chmodSync(envPath, 0o600);

console.log(`
Next steps:
  1. Make sure the claude CLI is installed and logged in (run: claude)
  2. docker compose up -d
  3. pnpm db:migrate
  4. pnpm dev        (http://127.0.0.1:3737)
  5. pnpm doctor     (checks Docker, Postgres, pdftotext, yt-dlp, API key)
`);
