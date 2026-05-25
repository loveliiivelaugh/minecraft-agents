# Minecraft Teammate Autonomy

A Bun + TypeScript autonomy package layered on top of the existing
`minecraft-cli` workspace.

This first version focuses on:

- persistent bot, player, world, mission, and base state
- append-only event history
- a deterministic first-night checklist before looser base-expansion behavior
- deterministic skills for the first survival milestone
- curated inspiration discovery, build-brief translation, and a deterministic local town build queue for creative base expansion
- a first civic structure execution slice so queued `storage_annex` briefs grow the town with a visible utility build instead of shelter reuse
- a local autonomy engine with mode selection
- a mock harness so we can iterate on behavior before wiring a live bot
- a Pi-compatible planner harness interface for later higher-level planning

## Commands

```bash
cd autonomy
bun run bot -- bot observe
bun run bot -- bot nearby
bun run bot -- bot inventory
bun run bot -- bot base set 12 64 -8
bun run bot -- bot base status
bun run bot -- bot goal set "support mwoodward and build shelter before night"
bun run bot -- bot gather wood
bun run bot -- bot build shelter
bun run bot -- bot inspiration add-source https://example.com/reference "Reference"
bun run bot -- bot inspiration discover
bun run bot -- bot inspiration translate
bun run bot -- bot inspiration project
bun run bot -- bot deposit
bun run bot -- bot autonomy start
bun run bot -- bot autonomy stop
bun run bot -- bot autonomy status
bun run bot -- bot autonomy tick
bun run bot -- bot memory recent
bun run bot -- bot memory summary
bun run bot -- bot memory history gather
bun run bot -- bot posture status
bun run bot -- bot town status
bun run bot -- bot town queue
```

`memory recent` still returns the raw recent JSONL events. The new reporting
commands stay on the same local event log:

- `memory summary [limit]` counts recent events by type and rolls up gathered,
  deposited, and built activity from the last `limit` events.
- `memory history gather|deposit|build [limit]` returns a compact recent
  operator-facing history for one activity category.
- `posture status` reports the current threat posture, hostile pressure, and
  whether the bot has a safe fallback shelter/base path.
- `town status` reports the active inspired build project, pending brief, queue
  depth, `currentWork`, `nextWork`, and a compact operator summary even when
  nothing is queued yet.
- `town queue` lists translated non-built briefs that are ready to become the
  next town/base expansion project.

## Runtime layout

The engine persists local state under:

`.runtime/minecraft-cli/runtime/autonomy/`

- `state/*.json`
- `events/*.jsonl`
- `goals/*.json`
- `world/*.json`
- `player/*.json`
- `daemon.pid`
- `daemon.state.json`
- `daemon.log`

`bot autonomy start` now launches a detached autonomy daemon that:

- observes through the existing harness
- calls the current autonomy engine once per loop
- persists heartbeat and loop status
- sleeps between ticks
- stops cleanly on `bot autonomy stop`

It also reads the live bot daemon state from:

`.runtime/minecraft-cli/runtime/bot.state.json`

That lets the autonomy layer observe the real bot daemon state while we keep the
actual execution harness simple and incremental.

The current live-only survival actions stay intentionally narrow:

- `pickup_items` pulls in nearby dropped items within a short radius
- `eat_food` consumes stocked safe foods when hunger is low
- `return_to_base` uses an explicit live return action instead of a generic move
- `avoid_hostiles` uses only safe movement, return, and food recovery actions to break contact or tighten up around the player instead of taking risky fights
- `escort_player_to_cover` moves to a tighter shelter-facing guard position when hostiles are nearby
- `recover_safely` prefers falling back to shelter/base and eating stocked food before resuming risk

The current queue-driven civic execution path is intentionally narrow:

- `storage_annex` builds in deterministic `shell` then `roof` execution phases
- the live daemon places a small open-front annex / stockpile footprint, with an added chest when one is already stocked
- other inspired structure types still fall back to the existing minimal phased behavior for now

## Pi harness direction

The planner adapter lives behind `src/planner/piPlanner.ts`.

This version does not require Pi to be installed, but it is shaped for the
`pi -p ... --mode json` workflow described in the Pi quickstart:

- install: `npm install -g --ignore-scripts @earendil-works/pi-coding-agent`
- run in project dir: `pi`
- one-shot mode: `pi -p "..." --mode json`

Reference:
[Pi Quickstart](https://pi.dev/docs/latest/quickstart)
