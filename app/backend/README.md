# Minecraft Cockpit Backend

This backend is the Bun + Hono control-plane service for the local Minecraft
workspace.

## What It Does

- exposes runtime overview data
- dispatches local Minecraft commands
- streams realtime updates
- accepts and summarizes telemetry

## Useful Routes

- `GET /` -> service metadata
- `GET /health` -> health check
- `GET /api/v1/minecraft/overview` -> combined cockpit overview
- `GET /api/v1/minecraft/ws` -> realtime stream
- `POST /api/v1/minecraft/command` -> command dispatch
- `GET /api/v1/minecraft/telemetry` -> telemetry overview

See:

- [`../docs/CONTRACTS.md`](../docs/CONTRACTS.md)
