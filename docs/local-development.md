# Local Development

## Prerequisites

Install these first:

- Java 21
- Node.js 20 or newer
- Bun
- Minecraft Java Edition
- Prism Launcher
- a Paper `1.21.11` server jar placed at `server/paperclip.jar`

Current versions verified in this workspace:

- Java `21.0.11`
- Node `v25.7.0`
- npm `11.10.1`
- Bun `1.3.9`

For manual install notes, see:

- [Manual Installs](manual-installs.md)

## Recommended Local Model

Use this repo as a private local lab:

- bind the server to `127.0.0.1`
- keep the world disposable or backed up
- use a dedicated Prism instance
- keep experiments separate from any public or long-lived multiplayer world

## Install Dependencies

### `minecraft-cli/`

```bash
cd minecraft-cli
npm install
```

### `agents/`

```bash
cd agents
npm install
```

### `autonomy/`

```bash
cd autonomy
bun install
```

### `app/backend/`

```bash
cd app/backend
bun install
```

### `app/frontend/`

```bash
cd app/frontend
pnpm install
```

## Verify The Machine

From the repo root:

```bash
./scripts/check-env.sh
```

That checks the workspace path, Node, npm, Java, the Paper jar, and the agent
package presence.

## Start The Local Server

You have two main ways to start it.

### Simple script

```bash
./scripts/start-server.sh
```

That script:

- creates `server/run/` if needed
- writes `eula.txt` if missing
- writes a local-only `server.properties` if missing
- starts Paper with `--nogui`

The bootstrap defaults are local-dev oriented:

- `server-ip=127.0.0.1`
- `server-port=25565`
- `online-mode=false`
- `gamemode=survival`

### Through the CLI

```bash
cd minecraft-cli
node ./bin/minecraft.js server start
node ./bin/minecraft.js server status
node ./bin/minecraft.js server stop
```

The CLI route is better once you want consistent status reporting and command
dispatch through the repo-local runtime.

## Join The World From Minecraft

1. Open Prism Launcher.
2. Launch your dedicated `1.21.11` instance.
3. Add a multiplayer server pointing to `127.0.0.1:25565`.
4. Join the world.

Why `1.21.11`:

- the existing local Paper runtime assets in `server/run/` are already on
  `1.21.11`
- matching client/server versions is the least surprising setup

## Start The Bot

### Basic starter bot

```bash
cd agents
cp .env.example .env
node src/bot.mjs
```

Key env values:

- `MC_HOST=127.0.0.1`
- `MC_PORT=25565`
- `MC_USERNAME=codex-bot`
- optional `MC_VERSION=1.21.11`

### Operator CLI

```bash
cd minecraft-cli
node ./bin/minecraft.js doctor
node ./bin/minecraft.js bot status
node ./bin/minecraft.js bot summary
node ./bin/minecraft.js bot observe
node ./bin/minecraft.js bot nearby
```

### Autonomy layer

```bash
cd autonomy
bun run bot -- bot autonomy status
bun run bot -- bot autonomy tick
```

Or through the CLI bridge:

```bash
cd minecraft-cli
node ./bin/minecraft.js bot autonomy status
node ./bin/minecraft.js bot autonomy tick
```

## Run The Cockpit App

### Backend

```bash
cd app/backend
bun run dev
```

Default dev backend:

- `http://127.0.0.1:5101`

Important note:

- `MASTER_API_KEY` is optional for local operator tooling
- do not expose it in frontend builds

### Frontend

```bash
cd app/frontend
pnpm dev
```

Open the Vite dev URL it prints, usually:

- `http://127.0.0.1:5173`

## Useful Daily Commands

### CLI

```bash
cd minecraft-cli
node ./bin/minecraft.js doctor
node ./bin/minecraft.js server status
node ./bin/minecraft.js bot status
node ./bin/minecraft.js bot summary
node ./bin/minecraft.js bot posture
node ./bin/minecraft.js bot town status
node ./bin/minecraft.js bot town queue
```

### Autonomy

```bash
cd autonomy
bun test
bun run bot -- bot memory summary
bun run bot -- bot memory history gather
bun run bot -- bot logistics status
```

## Runtime Files

Important local state lives under:

- `.runtime/minecraft-cli/config.json`
- `.runtime/minecraft-cli/runtime/`
- `.runtime/minecraft-cli/runtime/autonomy/`

This is where bot/server state, autonomy state, daemon files, and event history
are stored during local development.

## Backups

Before major experiments, back up the world:

```bash
./scripts/backup-world.sh
```

Backups are written to:

- `server/backups/`

They are ignored from source control.
