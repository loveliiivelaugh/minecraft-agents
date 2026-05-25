# Project Overview

## Summary

This repository is a local-first Minecraft companion workspace. The aim is not
just to spawn a bot, but to build a teammate loop:

- a human plays on a local private server
- a bot connects as a helper
- the operator can inspect and steer it
- the autonomy layer keeps state and pushes long-running progress
- the system gradually becomes resilient enough to run for long stretches

## Architecture

### `minecraft-cli/`

The primary control surface. This package is intentionally thin and
operator-oriented:

- Node ESM
- JSON-first command output
- saved config and runtime pointers
- server lifecycle commands
- bot lifecycle and bridge commands
- autonomy passthrough commands

This is the safest entrypoint for daily use.

### `autonomy/`

The autonomy layer is where the long-running teammate logic lives:

- persistent snapshot/state storage
- append-only event history
- deterministic survival and utility skills
- autonomy daemon and tick loop
- town/build queue logic
- posture and memory reporting
- planner harness seam for future higher-level planning

The important design choice here is additive layering: the autonomy package does
not replace the CLI, it sits behind it.

### `agents/`

The original minimal Mineflayer starter package. It is still useful as a simple
bot entrypoint and dependency reference, but it is no longer the whole project.

### `server/`

The local Paper server lives here. In practice:

- `server/paperclip.jar` is the manually installed Paper jar
- `server/run/` is the mutable local world/runtime area
- `server/backups/` holds local world backups

This is intentionally local and ignored from public source control.

### `app/`

The cockpit app gives the project an operator UI:

- `app/backend/`
  - Bun + Hono service
  - overview route
  - command dispatch route
  - SSE realtime stream
  - telemetry ingest and session routes
- `app/frontend/`
  - React + Vite cockpit shell
  - route structure for home/docs
  - API client wiring for the backend

This layer is the beginning of an actual control room for the project.

## What The User Is Trying To Build

The repo points toward a specific kind of Minecraft system:

- local and private first
- one main player first
- one main companion bot first
- survival usefulness before flashy planning
- deterministic execution before broad AI delegation
- visible operator controls instead of hidden background magic

That means the project is less about "autoplaying Minecraft" and more about
building a dependable companion that can:

- protect the player
- escort or regroup with the player
- gather or deposit resources
- build a basic settlement over time
- remember what it has done
- stay inspectable and recoverable

## Technology Choices

- Java 21 for the local Paper server runtime
- Paper `1.21.11` as the current server target
- Node.js for the thin CLI and starter bot tooling
- Mineflayer for bot connectivity
- Bun + TypeScript for the autonomy engine and backend
- React + Vite + MUI for the cockpit frontend
- local JSON/JSONL files for runtime state and memory

## Runtime Model

The project keeps mutable operator/runtime state inside the workspace:

- `.runtime/minecraft-cli/config.json`
- `.runtime/minecraft-cli/runtime/`
- `.runtime/minecraft-cli/runtime/autonomy/`

That choice keeps the system local, inspectable, and easier to back up or move.
