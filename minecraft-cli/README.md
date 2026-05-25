# minecraft-cli

Thin local Minecraft CLI in the `~/infra/cli` house style:

- plain Node ESM
- JSON-first output
- saved config under `.runtime/minecraft-cli/config.json` inside the workspace by default
- dedicated commands for local server and bot workflows

## Commands

```bash
node ./bin/minecraft.js doctor
node ./bin/minecraft.js config show
node ./bin/minecraft.js server start
node ./bin/minecraft.js server status
node ./bin/minecraft.js server stop
node ./bin/minecraft.js server console "say hello"
node ./bin/minecraft.js server backup
node ./bin/minecraft.js bot start
node ./bin/minecraft.js bot status
node ./bin/minecraft.js bot summary
node ./bin/minecraft.js bot posture
node ./bin/minecraft.js bot stop
node ./bin/minecraft.js bot say "hello world"
node ./bin/minecraft.js bot players
node ./bin/minecraft.js bot follow steve
node ./bin/minecraft.js bot goto 10 65 10
node ./bin/minecraft.js bot stop-action
node ./bin/minecraft.js bot observe
node ./bin/minecraft.js bot nearby
node ./bin/minecraft.js bot inventory
node ./bin/minecraft.js bot base status
node ./bin/minecraft.js bot base set 12 64 -8
node ./bin/minecraft.js bot goal set "support mwoodward before night"
node ./bin/minecraft.js bot gather wood
node ./bin/minecraft.js bot build shelter
node ./bin/minecraft.js bot deposit
node ./bin/minecraft.js bot memory recent --limit 5
node ./bin/minecraft.js bot memory latest
node ./bin/minecraft.js bot town status
node ./bin/minecraft.js bot town queue
node ./bin/minecraft.js bot autonomy status
node ./bin/minecraft.js bot autonomy tick
```

`bot summary` is the compact operator snapshot. It combines the live bot daemon state with autonomy runtime status, the current threat posture, the current/next civic work item, and, when available, the most recent autonomy memory event.

`bot posture` is a read-only threat report. It stays JSON-first and reports the current posture (`critical`, `guarded`, `watchful`, or `stable`), nearby hostile pressure, recovery risk, and whether the bot has a safe fallback shelter/base path.

`bot town status` and `bot town queue` are the first build-queue operator surfaces. They stay read-only and JSON-first:

- `bot town status` reports the active inspired build project, pending brief, queue counts, `currentWork`, `nextWork`, and a compact summary string.
- `bot town queue` lists translated non-built briefs that are ready to queue next, and still returns a useful empty payload when nothing is queued yet.

## Config

Defaults:

- workspace path: parent of this package
- host: `127.0.0.1`
- port: `25565`
- bot username: `codex-bot`
- Java bin: `/opt/homebrew/opt/openjdk@21/bin/java`

Set or override:

```bash
node ./bin/minecraft.js config set --workspace-path /path/to/workspace
node ./bin/minecraft.js config set --bot-username builder-bot
```

Environment overrides:

- `MINECRAFT_WORKSPACE_PATH`
- `MC_HOST`
- `MC_PORT`
- `MC_USERNAME`
- `MC_STARTUP_MESSAGE`
- `JAVA_BIN`

## Notes

- This is configured for local-only development by default.
- The server tool expects the Paper jar at `server/paperclip.jar`.
- Runtime status and logs live under `.runtime/minecraft-cli/runtime/`.
- Autonomy state now lives under `.runtime/minecraft-cli/runtime/autonomy/`.
- The autonomy subcommands bridge into the Bun + TypeScript package at `../autonomy`.
- The summary, posture, memory-reporting, and town/build queue commands degrade cleanly: if the autonomy bridge or a subcommand is missing, they return structured JSON with `available: false` instead of crashing the whole CLI.
