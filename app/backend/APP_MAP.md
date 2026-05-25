## Backend App Map

## Overview
Bun + Hono API server with optional OpenAPI docs.

## Entry Flow
1) `backend/src/index.ts` creates `OpenAPIHono` app
2) Global middleware: logger, CORS, secure headers, bearer auth
3) API routes mounted from `backend/src/routes`

## Route Map
- `GET /` -> service metadata
- `GET /health` -> health check
- `GET /api/v1/minecraft/*` -> Minecraft cockpit, telemetry, and realtime APIs

## Auth Model
- Optional global bearer auth: `Authorization: Bearer ${MASTER_API_KEY}`
- Docs/routes are not exposed in production unless `EXPOSE_API_DOCS=true`

## External Clients
- None by default (add as needed)

## Contracts
See `docs/CONTRACTS.md` for endpoint details and payloads.
