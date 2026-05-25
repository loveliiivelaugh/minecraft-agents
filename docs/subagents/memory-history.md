# Memory and History Plan

## Scope

This plan covers only the memory/history workstream for the local Paper survival setup in this repo. It starts from the current local JSON/JSONL runtime and lays out a practical path toward a richer long-running memory substrate for one primary bot companion, with room for later multi-bot expansion.

## Current State In Repo

The current autonomy memory model is intentionally small and lives under `.runtime/minecraft-cli/runtime/autonomy/`.

- `state/snapshot.json`
  - Written by `RuntimeStore.writeSnapshot()` in `autonomy/src/state/runtimeStore.ts`
  - Holds the latest merged `RuntimeSnapshot`
  - Snapshot shape is defined in `autonomy/src/types.ts`
  - Tracks:
    - bot status: position, health, hunger, inventory, tools, current action, stuck, last action timestamp
    - players: username, position, threat proximity, recent chat, recent requests
    - world: time, weather, biome, nearby resources/hostiles/passives/structures, base anchors, shelter
    - goal state: active goal, subgoals, mode, mission phase, checklist, priorities, cooldowns, directives

- `state/autonomy.json`
  - Written by `RuntimeStore.writeAutonomyState()`
  - Holds runtime control state such as `running`, `lastDecisionAt`, `lastPlannerAt`, and `lastSummary`

- `events/events.jsonl`
  - Append-only event log written by `RuntimeStore.appendEvent()`
  - Read back by `RuntimeStore.readRecentEvents()`
  - Event envelope today is:
    - `id`
    - `ts`
    - `type`
    - `detail`
  - Event types today:
    - `chat_received`
    - `chat_sent`
    - `action_started`
    - `action_completed`
    - `action_failed`
    - `damage_taken`
    - `enemy_detected`
    - `item_gathered`
    - `item_deposited`
    - `structure_built`
    - `player_moved_far`
    - `bot_stuck`
    - `mode_changed`
    - `planner_note`

The live observation loop currently hydrates the latest snapshot from the bot daemon in `autonomy/src/harness/liveHarness.ts`. The CLI exposes only a thin retrieval layer today, mainly `bot memory recent` via `autonomy/src/cli.ts` and the bridge in `minecraft-cli/src/cli.js`.

## What Is Missing

### Player History

The repo stores only the latest player view plus short `recentChat` and `recentRequests` arrays inside the snapshot. Missing pieces:

- no durable per-player event stream
- no threat/assistance timeline for the main player
- no record of player-issued directives becoming tasks or being completed
- no relationship between player location patterns and bot escort/defense behavior
- no trust/priority model for future multi-player or multi-bot coordination

### Bot History

The bot has only latest-state memory plus generic events. Missing pieces:

- no durable task ledger showing what the bot attempted, resumed, abandoned, or completed
- no travel history
- no failure taxonomy for pathing, combat retreat, starvation risk, stuck loops, disconnects, or inventory mistakes
- no session/restart continuity beyond whatever can be inferred from `snapshot.json`
- no explicit “current work item” or resumable task record

### Resource History

The system sees current inventory and nearby resources but does not persist economy history. Missing pieces:

- no append-only ledger of gathered, crafted, consumed, deposited, withdrawn, or lost items
- no chest/container inventory history
- no stockpile trend data for wood, food, stone, tools, and later metals
- no attribution of resources to source area, biome, or task
- no notion of reserved materials for planned structures

### Build History

The system records a small amount of base state and can emit `structure_built`, but there is no real settlement memory. Missing pieces:

- no build queue
- no canonical structure registry
- no record of where and when structures were placed
- no relationship between structures and higher-level town districts
- no as-built footprint map for roads, storage, farms, utility pads, or civic zones
- no durable progression record from camp to town to city

## Near-Term Append-Only Memory Schema Improvements

Keep near-term memory local and append-only, compatible with the current repo style.

### 1. Expand the Event Envelope

Evolve `EventEntry` instead of replacing it. Add optional fields that preserve current simplicity:

- `source`
  - `autonomy`
  - `live-harness`
  - `mock-harness`
  - `cli`
  - `planner`
  - `bot-daemon`
- `actor`
  - bot name now
  - later player username or crew bot id
- `sessionId`
  - groups events across one bot runtime span
- `taskId`
  - links low-level events to a durable task
- `location`
  - `{ x, y, z, dimension? }`
- `refs`
  - structure id, player id, container id, zone id, or plan id
- `metrics`
  - small numeric summary fields without bloating `detail`

This keeps JSONL readable while making retrieval much more useful.

### 2. Split Memory Into Small Append-Only Logs

Do not force everything into `events.jsonl`. Keep `events.jsonl` as the general log, then add focused ledgers beside it:

- `events/tasks.jsonl`
  - task created, task started, task paused, task resumed, task failed, task completed
- `events/resources.jsonl`
  - gather, craft, consume, deposit, withdraw, drop, tool-break, pickup
- `events/builds.jsonl`
  - site selected, structure planned, material reserved, structure started, structure completed, structure repaired
- `events/players.jsonl`
  - player request, player assist, player rescue, player threat, player handoff
- `events/nav.jsonl`
  - path failure, stuck recovery, route learned, hazard seen, safe return

These remain append-only JSONL files and match the repo’s local-runtime design.

### 3. Add Durable Sidecar State Files

Keep `snapshot.json` as “latest known world state,” but add derived state files for fast reads:

- `state/task-state.json`
  - current task
  - queued tasks
  - blocked tasks
  - last resumable task
- `state/resource-state.json`
  - current stockpile summary
  - last known chest contents
  - reserved materials by plan
- `state/build-state.json`
  - structure registry
  - active build queue
  - last completed structure
- `state/player-state.json`
  - player profiles and open requests

These are still local JSON and can be rebuilt from logs later if needed.

## Temporal And Spatial Memory Ideas Compatible With Current Repo Style

### Temporal Memory

Use time-bucketed append-only files and simple summaries first.

- daily summaries
  - `world/daily-YYYY-MM-DD.json`
  - totals for gathered resources, crafted items, completed structures, damage taken, and player assists
- shift/session summaries
  - `state/session.json`
  - start time, reconnect count, death count, last completed task, last failed task
- recent windows
  - rolling summaries for last 15 minutes, 1 hour, 6 hours, 24 hours
- task chronology
  - each task should have created/started/updated/completed timestamps

This is enough to answer practical questions like:

- what was the bot doing before restart?
- what did it accomplish overnight?
- is wood income increasing or falling?
- what keeps failing in the last hour?

### Spatial Memory

Start with coordinate-keyed JSON instead of heavy GIS machinery.

- `world/zones.json`
  - named zones such as `base-core`, `east-forest-1`, `north-quarry-1`, `future-farm-1`
  - each zone stores anchor, radius or bounding box, tags, risk, and status
- `world/structures.json`
  - registry keyed by structure id with anchor, footprint, orientation, purpose, status, and district
- `world/containers.json`
  - chest/furnace/crafting-table ids, coordinates, role, and last-known contents summary
- `world/hazards.json`
  - lava, cliffs, caves, mob hot spots, failed routes
- `world/routes.json`
  - safe paths between base and work sites, plus rough travel cost

Spatial memory should stay lightweight:

- coordinate keys can be normalized strings like `overworld:12:64:-8`
- coarse zone geometry is enough for now
- structure footprints can be rectangles plus orientation
- nearby scans can be promoted into durable zones only after repeat confirmation

## Retrieval And Reporting Needs

Both the CLI and the autonomy engine need memory retrieval surfaces that are small, deterministic, and cheap.

### CLI Retrieval Needs

Likely commands to support soon:

- `minecraft bot memory recent`
- `minecraft bot memory tasks`
- `minecraft bot memory resources`
- `minecraft bot memory builds`
- `minecraft bot memory player <name>`
- `minecraft bot memory session`
- `minecraft bot memory town`
- `minecraft bot memory zones`
- `minecraft bot memory failures`

Expected output style should stay JSON-first and operator-oriented:

- “what changed recently?”
- “what is the active task and what is blocked?”
- “how much wood/food/stone do we have and where?”
- “what structures exist and what is next in queue?”
- “what player requests remain open?”

### Autonomy Retrieval Needs

The engine should retrieve small derived summaries, not parse giant logs every tick.

Needed memory reads:

- latest open player requests
- current stockpile status versus thresholds
- pending build queue and reserved materials
- last successful safe shelter and safe route home
- repeated failure patterns for the same task or location
- known resource zones near the current base
- last completed civilization milestone

Important rule: autonomy tick paths should read compact state files or cached summaries, while summarizers rebuild those files from append-only logs out of band.

## Migration Path Toward Richer Memory Systems Later

The long-term memory direction can remain compatible with the local JSONL foundation.

### Structured Memory

Promote sidecar JSON files into well-defined typed stores first:

- tasks
- structures
- containers
- players
- zones
- resource ledgers

This is the first durable substrate and likely enough for a long time.

### Document Memory

Generate periodic narrative summaries from logs:

- settlement diary
- overnight shift report
- player relationship notes
- milestone recap

These can live under a future `documents/` runtime directory and are useful for sparse generative planning prompts.

### Vector Memory

Only add vector retrieval once there is enough text worth embedding:

- player requests and chat patterns
- planner notes
- incident postmortems
- build rationale summaries

Vector retrieval should support fuzzy recall for planning, not core deterministic control.

### Graph Memory

Graph memory becomes useful when the world is large enough that relationships matter:

- player -> request -> task -> structure
- zone -> resource type -> route -> container
- structure -> district -> prerequisite -> upgrade path
- bot -> incident -> recovery strategy

This can be derived from ids already present in JSONL events if we add those ids now.

### Temporal Memory

Later, temporal querying can move from daily summary files into a more formal timeline layer. The key is to include stable timestamps, session ids, and task ids from the start.

### Spatial Memory

Later, zone, route, and structure state can back a real planning map. For now, simple JSON registries with coordinates are enough. The important thing is to start assigning stable ids to zones, structures, and containers.

## First Implementation Sequence

### Phase 0: Normalize The Current Model

- keep `snapshot.json` and `events.jsonl`
- extend event schema with ids and location support
- define a stable runtime folder contract for future ledgers
- add session id generation and propagation

Exit criteria:

- every new event can be traced to a session and optionally a task/location

### Phase 1: Durable Task And Resource Memory

- add `tasks.jsonl` and `resources.jsonl`
- add `state/task-state.json`
- add `state/resource-state.json`
- define task lifecycle events
- define resource flow events

Exit criteria:

- after restart, the bot can report what task it was doing
- CLI can report stockpile trends and recent deposits/gathers

### Phase 2: Player And Assistance History

- add `players.jsonl`
- add `state/player-state.json`
- persist player requests, danger events, assists, escort periods, and unresolved asks

Exit criteria:

- autonomy can prioritize player protection from durable memory, not only live proximity

### Phase 3: Build And Settlement Memory

- add `builds.jsonl`
- add `state/build-state.json`
- add `world/structures.json`, `world/zones.json`, `world/containers.json`
- create a structure registry with ids, footprints, and status
- add reserved materials and build queue state

Exit criteria:

- bot can answer what has been built, what is planned next, and what materials are still needed

### Phase 4: Summaries And Reports

- generate daily summary JSON
- generate concise operator reports for CLI
- generate planner-facing condensed context packets

Exit criteria:

- overnight operation can be reviewed quickly without reading raw JSONL

### Phase 5: Richer Memory Adapters

- add optional document summaries
- add optional vector indexing for notes and requests
- add optional graph export for structures, zones, tasks, and players

Exit criteria:

- generative planning can consume richer context without replacing deterministic control

## Concrete File Targets Likely Involved

Current files likely to be involved first:

- `autonomy/src/types.ts`
- `autonomy/src/events.ts`
- `autonomy/src/state/runtimeStore.ts`
- `autonomy/src/lib/runtimePaths.ts`
- `autonomy/src/cli.ts`
- `autonomy/src/harness/liveHarness.ts`
- `autonomy/src/harness/mockHarness.ts`
- `autonomy/src/engine/autonomy.ts`
- `minecraft-cli/src/cli.js`
- `autonomy/README.md`

Likely new runtime paths and helper files later:

- `autonomy/src/state/taskStore.ts`
- `autonomy/src/state/resourceStore.ts`
- `autonomy/src/state/buildStore.ts`
- `autonomy/src/state/playerStore.ts`
- `autonomy/src/reporting/`
- `autonomy/src/memory/`

Likely new runtime artifacts later:

- `~/.config/minecraft-cli/runtime/autonomy/events/tasks.jsonl`
- `~/.config/minecraft-cli/runtime/autonomy/events/resources.jsonl`
- `~/.config/minecraft-cli/runtime/autonomy/events/builds.jsonl`
- `~/.config/minecraft-cli/runtime/autonomy/events/players.jsonl`
- `~/.config/minecraft-cli/runtime/autonomy/events/nav.jsonl`
- `~/.config/minecraft-cli/runtime/autonomy/state/task-state.json`
- `~/.config/minecraft-cli/runtime/autonomy/state/resource-state.json`
- `~/.config/minecraft-cli/runtime/autonomy/state/build-state.json`
- `~/.config/minecraft-cli/runtime/autonomy/state/player-state.json`
- `~/.config/minecraft-cli/runtime/autonomy/world/zones.json`
- `~/.config/minecraft-cli/runtime/autonomy/world/structures.json`
- `~/.config/minecraft-cli/runtime/autonomy/world/containers.json`
- `~/.config/minecraft-cli/runtime/autonomy/world/hazards.json`
- `~/.config/minecraft-cli/runtime/autonomy/world/routes.json`

## Questions

No blocking questions for this planning pass. The current repo is ready for the near-term JSON/JSONL approach without further clarification.

## Recommended First Patch Set

1. Extend `EventEntry` in `autonomy/src/types.ts` with optional `source`, `actor`, `sessionId`, `taskId`, `location`, `refs`, and `metrics`.
2. Expand `RuntimeStore` and `runtimePaths` so the autonomy package can append to focused ledgers such as `tasks.jsonl` and `resources.jsonl` without breaking `events.jsonl`.
3. Add `state/task-state.json` and `state/resource-state.json` as compact derived summaries for fast CLI and autonomy reads.
4. Add CLI reads for `bot memory tasks` and `bot memory resources` before attempting richer document/vector/graph memory.
