# Minecraft Companion Workspace

This workspace is a local-first Minecraft automation lab centered on one goal:
build a reliable companion bot that can help a human player on a private local
Minecraft Java server, then gradually grow into a longer-running autonomous
teammate with memory, planning, and a visible operator cockpit.

The repo is intentionally split into small, additive layers instead of one big
rewrite:

- `minecraft-cli/`
  - the main operator-first control plane
- `autonomy/`
  - Bun + TypeScript autonomy engine, memory, and planner harness
- `agents/`
  - the earlier Mineflayer starter bot package
- `server/`
  - local Paper server location and world runtime area
- `app/`
  - backend/frontend cockpit for overview, commands, and telemetry
- `docs/`
  - project docs, setup notes, and roadmap
- `scripts/`
  - lightweight local helper scripts

## What This Project Is Trying To Do

The current direction is:

1. Run a local Paper Minecraft server on `127.0.0.1`.
2. Connect a Mineflayer-based bot that can observe, follow, gather, deposit,
   build basic shelter, and protect the main player.
3. Layer a deterministic autonomy engine on top so the bot can keep working
   coherently between manual interventions.
4. Add memory, posture/status reporting, civic build queues, and later sparse
   higher-level planning.
5. Expose the system through a small cockpit app so the whole loop is easier to
   inspect and steer.

## Current Status

Today the repo already includes:

- a working Node CLI for server and bot lifecycle control
- a Bun autonomy package with persistent state, JSONL event history, survival
  skills, memory summaries, and town/build queue reporting
- a local Paper server workflow with repo-local runtime state
- a cockpit backend with overview, command, SSE realtime, and telemetry routes
- a cockpit frontend with a basic `Minecraft Cockpit` shell
- planning docs for runtime, live skills, memory, town growth, and AI planning

The biggest gaps are still live-skill richness, 24/7 resiliency, and tighter
integration between the cockpit, telemetry capture, and the real bot runtime.

## Quick Start

Use the full setup guide here:

- [Local Setup](docs/local-development.md)

Useful first commands:

```bash
./scripts/check-env.sh

cd minecraft-cli
node ./bin/minecraft.js doctor
node ./bin/minecraft.js server start
node ./bin/minecraft.js bot status

cd autonomy
bun test
bun run bot -- bot autonomy status
```

## Docs

- [Project Overview](docs/project-overview.md)
- [Current State And Roadmap](docs/current-state-and-roadmap.md)
- [Local Development](docs/local-development.md)
- [Manual Installs](docs/manual-installs.md)
- [Subagent Planning Notes](docs/subagents/README.md)

## Public Repo Safety

This workspace is now documented and ignored as if it will be published from a
fresh repo root:

- local runtime state is kept under `.runtime/` and ignored
- live server world/runtime content under `server/run/` is ignored
- the Paper jar under `server/paperclip.jar` is ignored
- backups, logs, temp homes, and built frontend assets are ignored
- example env files stay in the repo, but real `.env` files are not included

Before the first public push, run one more local audit from the repo root:

```bash
gitleaks detect --source . --no-git --redact
```

If you create a brand-new Git repo for this workspace, also review commit author
metadata before the first push.
