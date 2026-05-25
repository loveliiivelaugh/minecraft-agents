# Setup Plan

This file is the compact intent-and-phasing note for the repo.

## Human Play Stack

- Minecraft Java Edition
- a dedicated Prism Launcher instance
- optional Fabric client instance for future recorder/mod work

## Local Server Stack

- Java 21
- Paper `1.21.11`
- local-only host binding on `127.0.0.1`
- live world/runtime under `server/run/`

## Agent Stack

- `minecraft-cli/` for operator control
- `agents/` for the basic Mineflayer bot
- `autonomy/` for state, memory, skills, and planning
- `app/` for cockpit and telemetry

## First Durable Milestone

Success for the current phase means:

1. The local Paper server starts reliably on port `25565`.
2. A human can join with a matching `1.21.11` client.
3. The bot can join and respond through the local control plane.
4. The autonomy layer can observe, persist state, and run safe tick-driven work.
5. The cockpit can show runtime overview and accept commands.

## Local Security Posture

- Keep the server bound to `127.0.0.1` for development.
- Keep this world private and disposable.
- Do not commit `server/run/`, `.runtime/`, real `.env` files, or local backups.
- Treat offline mode as a local-dev convenience only, not a public server model.

## Near-Term Build Order

1. Keep the local server + bot loop reliable.
2. Deepen live survival skills and recovery behaviors.
3. Improve memory/history and town queue continuity.
4. Tighten cockpit visibility and realtime telemetry.
5. Add sparse, budgeted higher-level planning only where it clearly helps.
