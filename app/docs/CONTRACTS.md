## API Contracts

## Base URL and Auth
- Base URL (dev): `http://127.0.0.1:5101`
- Optional global auth header: `Authorization: Bearer <MASTER_API_KEY>`

Security note:
- `MASTER_API_KEY` is for non-browser clients and operator tooling only.
- Frontend builds must not expose or inject `MASTER_API_KEY`.

## Common Headers
- `Content-Type: application/json`
- `Accept: application/json`

## Routes
- `GET /` -> service metadata
- `GET /health` -> health check
- `GET /api/v1/minecraft/overview` -> combined Minecraft cockpit overview
- `GET /api/v1/minecraft/ws` -> SSE realtime channel
- `POST /api/v1/minecraft/command` -> bot/operator command dispatch
- `GET /api/v1/minecraft/telemetry` -> telemetry overview
- `POST /api/v1/minecraft/telemetry/events` -> telemetry ingest
- `GET /api/v1/minecraft/telemetry/sessions/:sessionId` -> session detail

## Example Requests
### Health check
```
GET /health
```

### Cockpit overview
```
GET /api/v1/minecraft/overview
```

### Telemetry ingest
```
POST /api/v1/minecraft/telemetry/events
Content-Type: application/json

{
  "sessionId": "mwoodward-demo-001",
  "source": "fabric-client-recorder",
  "player": "mwoodward",
  "events": [
    {
      "kind": "player_tick",
      "tick": 1842,
      "sequence": 1842,
      "controls": { "forward": true, "sprint": true },
      "camera": { "yaw": 178.2, "pitch": 4.5, "fov": 70 },
      "hud": { "health": 20, "food": 18, "oxygen": 20, "selectedHotbarSlot": 1 },
      "movement": { "onGround": true, "sprinting": true, "sneaking": false, "jumping": false },
      "inventory": [{ "slot": 0, "name": "oak_log", "count": 12 }],
      "hotbar": [{ "slot": 0, "name": "stone_axe", "count": 1 }],
      "recorder": { "kind": "fabric-mod", "version": "0.1.0" },
      "playerState": {
        "position": { "x": 21.3, "y": 64, "z": 128.1 }
      },
      "worldState": { "dimension": "overworld" },
      "action": { "type": "walk" }
    }
  ]
}
```

### Demo sender
From `app/backend`:
```
bun run telemetry:demo --player mwoodward --session practice-loop-01
```

This demo sender is a local stand-in for the future client mod. It posts recorder-shaped events so the cockpit can show live capture freshness, controls, camera, HUD, and movement summaries end to end.
