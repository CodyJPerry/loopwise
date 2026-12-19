# Claude Command Runner
# Install just: brew install just / scoop install just / cargo install just
# Then run: just <command>

# Windows uses PowerShell; Unix recipes run under the default sh
set windows-shell := ["powershell.exe", "-NoLogo", "-Command"]

# Show available commands
default:
    @just --list

# ─── Launch Claude Code ───────────────────────

# Start Claude (optionally with a slash command)
# Examples:
#   just cc              → launches claude
#   just cc team-plan    → launches claude with /team-plan
[unix]
cc *CMD:
    @if [ -z "{{CMD}}" ]; then claude; elif [ -f ".claude/commands/{{CMD}}.md" ]; then claude "/{{CMD}}"; else echo "Error: .claude/commands/{{CMD}}.md not found"; echo ""; echo "Available commands:"; for f in .claude/commands/*.md; do echo "  $(basename "$f" .md)"; done; exit 1; fi

[windows]
cc *CMD:
    @if ("{{CMD}}" -eq "") { claude } elseif (Test-Path ".claude/commands/{{CMD}}.md") { claude "/{{CMD}}" } else { Write-Host "Error: .claude/commands/{{CMD}}.md not found"; Write-Host ""; Write-Host "Available commands:"; Get-ChildItem ".claude/commands/*.md" | ForEach-Object { Write-Host "  $($_.BaseName)" }; exit 1 }

# Start Claude with Agent Teams enabled (required for /team-build)
# Examples:
#   just team            → launches claude with Agent Teams
#   just team team-plan  → launches with Agent Teams + /team-plan
[unix]
team *CMD:
    @export CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1; if [ -z "{{CMD}}" ]; then claude; elif [ -f ".claude/commands/{{CMD}}.md" ]; then claude "/{{CMD}}"; else echo "Error: .claude/commands/{{CMD}}.md not found"; exit 1; fi

[windows]
team *CMD:
    @$env:CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS = "1"; if ("{{CMD}}" -eq "") { claude } elseif (Test-Path ".claude/commands/{{CMD}}.md") { claude "/{{CMD}}" } else { Write-Host "Error: .claude/commands/{{CMD}}.md not found"; exit 1 }

# ─── Utilities ────────────────────────────────

# List available slash commands
[unix]
commands:
    @echo "Available commands:"; for f in .claude/commands/*.md; do echo "  $(basename "$f" .md)"; done

[windows]
commands:
    @Write-Host "Available commands:"; Get-ChildItem ".claude/commands/*.md" | ForEach-Object { Write-Host "  $($_.BaseName)" }

# ─── Guide ────────────────────────────────────

# Serve the .claude guide with live reload and page transitions (Ctrl+C to stop)
guide *PORT:
    @node claude-guide/serve.mjs {{ if PORT == "" { "" } else { "--port " + PORT } }}

# Build the guide without serving it
guide-build:
    @node claude-guide/build.mjs

# Build and open the static files directly, no server (offline)
guide-open:
    @node claude-guide/build.mjs --open

# Fail if the guide has drifted from the live .claude tree
guide-check:
    @node claude-guide/build.mjs --check

# ─── Loopwise ─────────────────────────────────

# Start Postgres, apply migrations, then run web + worker
dev:
    docker compose up -d --wait
    pnpm db:migrate
    pnpm dev

# Start Postgres only
db:
    docker compose up -d --wait

# Check Docker, Postgres, pdftotext, yt-dlp and the Claude CLI
doctor:
    pnpm run doctor

# End-to-end smoke run (real URL, real Claude CLI call; deletes its topic unless --keep)
smoke *ARGS:
    pnpm smoke {{ARGS}}
