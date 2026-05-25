# Minecraft Cockpit App

This directory holds the operator-facing app layer for the Minecraft workspace.
It is no longer just a generic full-stack starter. Its job is to give the local
server, bot, autonomy loop, and telemetry pipeline a visible control room.

## Structure

- `backend/`
  - Bun + Hono API for overview, command dispatch, realtime updates, and
    telemetry
- `frontend/`
  - React + Vite cockpit UI
- `docs/CONTRACTS.md`
  - backend route and payload notes

## Quickstart

### Backend

```bash
cd backend
bun install
bun run dev
```

### Frontend

```bash
cd frontend
pnpm install
pnpm dev
```

## Current Role In The Repo

The app currently provides:

- combined Minecraft overview payloads
- command dispatch to the local bot/runtime
- realtime SSE updates
- telemetry ingest and session inspection
- a basic frontend cockpit shell for operator use

For broader repo context, start at:

- [`../README.md`](../README.md)
