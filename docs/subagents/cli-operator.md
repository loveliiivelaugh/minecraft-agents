# CLI / Operator Control Plane Plan

## Scope

This workstream is only about the local operator CLI surface in `minecraft-cli` and its bridge into the autonomy package. The goal is a thin, JSON-first, operator-oriented control plane that makes the bot safe to inspect, steer, recover, and run daily on a local Paper survival server.

## Current CLI Surface And Strengths

The current entrypoint in `minecraft-cli/src/cli.js` already matches the desired house style well:

- Plain Node ESM with a single operator-facing command surface.
- JSON-first output via `printJson`.
- Saved local config with environment overrides.
- Thin command routing rather than a heavy framework.
- Clean split between:
  - `server` lifecycle control
  - `bot` daemon control
  - autonomy bridge commands delegated to `autonomy/src/cli.ts`
- Existing safety-oriented primitives:
  - `doctor`
  - `server backup`
  - `server status`
  - `bot status`
  - `bot stop`
  - `bot stop-action`
  - `bot raw`

Current useful commands already in place:

- `minecraft doctor`
- `minecraft config path|show|set`
- `minecraft server start|status|stop|console|backup`
- `minecraft bot start|status|stop|say|players|follow|goto|stop-action|raw`
- `minecraft bot observe|inventory|nearby`
- `minecraft bot base set|status`
- `minecraft bot goal set`
- `minecraft bot gather <wood|stone|food>`
- `minecraft bot build shelter`
- `minecraft bot deposit|escort|defend`
- `minecraft bot memory recent`
- `minecraft bot autonomy start|stop|status|tick`

Why this is a strong base:

- The CLI already knows how to read live daemon state from `~/.config/minecraft-cli/runtime/*.json`.
- The autonomy package already maintains its own runtime state, snapshot, and event log under `~/.config/minecraft-cli/runtime/autonomy/`.
- `runAutonomyCommand()` is already the right seam for adding higher-level inspect/plan/report commands without bloating the bot daemon.

## Gaps For Daily Autonomy Operations

The current CLI can trigger individual actions, but it is not yet a full daily operator surface for a 24/7 town-building companion. The biggest gaps are below.

### Missing high-value inspect commands

- `minecraft bot summary`
  - One compact merged summary from live bot state plus autonomy state.
  - Should answer: is it connected, healthy, hungry, safe, busy, and what is it trying to do right now?

- `minecraft bot task status`
  - Current objective, active routine, active build, pending queue item, last completed task, last failed task.

- `minecraft bot town status`
  - Base anchor, known structures, next planned structure, required materials, current district/zone.

- `minecraft bot resources status`
  - Inventory plus stored materials summary.
  - Useful for deciding whether to gather, craft, deposit, or build.

- `minecraft bot player status`
  - Known player, last seen position, escort/defend posture, threat posture, pending assist needs.

- `minecraft bot memory summary`
  - Recent event digest rather than raw event rows only.

- `minecraft bot history recent`
  - More operator-friendly alias/expansion of `memory recent` with filters and limits.

- `minecraft bot history resources`
  - Resource inflow/outflow view once the memory lane lands richer ledgers.

- `minecraft bot history builds`
  - Structure/build milestones and placement history.

### Missing steering commands

- `minecraft bot autonomy run`
  - Start the real continuous autonomy worker once that daemon exists.
  - Distinct from the live bot connection daemon.

- `minecraft bot autonomy pause`
  - Pause planning/actuation without killing the Minecraft connection.

- `minecraft bot autonomy resume`
  - Resume from paused state.

- `minecraft bot mode set <escort|defend|gather|build|idle|autonomy>`
  - Clean explicit operator override surface.

- `minecraft bot priority set <protect-player|support-player|town-build|stockpile>`
  - Lightweight top-level steering without rewriting a long freeform goal.

- `minecraft bot goal show`
  - Operators need to inspect the current goal as easily as setting it.

- `minecraft bot base clear`
  - Helpful for rehoming a settlement.

- `minecraft bot zone set <name> ...`
  - Early seam for spatial/town planning visibility.

- `minecraft bot structure queue`
  - Inspect upcoming town-build work.

- `minecraft bot structure start <template>`
  - Manual kickoff for a deterministic structure build.

- `minecraft bot structure hold|resume|cancel <id>`
  - Recovery surface when a build goes wrong or the player interrupts.

### Missing safe manual-action surfaces

- `minecraft bot return-to-base`
- `minecraft bot deposit all`
- `minecraft bot resupply`
- `minecraft bot unstuck`
- `minecraft bot sleep`
- `minecraft bot retreat`
- `minecraft bot protect-player`
- `minecraft bot escort stop`

These should stay thin and command existing harness/engine capabilities rather than embedding gameplay logic in the CLI.

## Observability, Status, And Reporting Needs

For a daily-run operator surface, status needs to move from raw files and one-off commands to structured summaries.

### Required status views

- Live daemon view from `minecraft-cli/runtime`:
  - bot running
  - bot connected
  - current live action
  - position
  - health
  - food
  - players online
  - last chat
  - last error
  - last update timestamp

- Autonomy engine view from `autonomy/runtime`:
  - autonomy running
  - paused/manual override state
  - last decision timestamp
  - last planner timestamp
  - last summary
  - active goal
  - active plan step
  - build queue size
  - known base/town anchor

- Combined operator summary:
  - overall status `healthy|degraded|stopped|needs-attention`
  - reason for degraded state
  - recommended next operator action

### Reporting commands to add

- `minecraft doctor --verbose`
  - Expand beyond presence/running checks into runtime path validation and state-file sanity.

- `minecraft bot report daily`
  - Daily operator digest:
  - uptime window
  - resources gathered
  - items deposited
  - structures started/completed
  - threats encountered
  - interruptions/failures

- `minecraft bot report incident`
  - Focused diagnostic pack when something went wrong.

- `minecraft bot logs tail`
  - Thin access to recent daemon log lines.

- `minecraft bot logs errors`
  - Quick last-error focused output.

These should remain JSON-first, with optional human formatting only later if needed.

## Recovery And Manual Override Surfaces

For 24/7 operation, safe recovery commands matter as much as feature commands.

### Needed recovery surfaces

- `minecraft bot reconnect`
  - Restart live bot connection cleanly.

- `minecraft bot recover`
  - Higher-level safe recovery wrapper:
  - stop current action
  - re-observe
  - return to base or safe idle
  - optionally resume autonomy

- `minecraft bot autonomy reset-state`
  - Reset only autonomy state when planning gets wedged.

- `minecraft bot task cancel`
  - Cancel current planned task without stopping the daemon entirely.

- `minecraft bot task retry`
  - Re-run the current or last failed task.

- `minecraft bot quarantine`
  - Put the system into safe manual-only mode.

- `minecraft bot raw --no-wait`
  - Useful for advanced operator intervention without forcing a result handshake.

### Safety expectations

- Every destructive or state-resetting command should be explicit and narrow.
- Recovery commands should report exactly what they changed.
- Restart/recovery commands should prefer preserving:
  - live position context
  - active goal
  - recent memory history
  - build queue

## Town Planning And Memory Summary Exposure

The CLI should expose town planning and memory as concise operator summaries, not raw internal blobs.

### Town planning surfaces

Add thin read-only views first:

- `minecraft bot town summary`
  - town anchor
  - named zones
  - known structures
  - next structure
  - material blockers
  - current civilization stage

- `minecraft bot town queue`
  - ordered planned structures/tasks

- `minecraft bot town site <x> <y> <z>`
  - inspect whether a site is reserved, occupied, risky, or planned

- `minecraft bot town plan`
  - current plan package generated by deterministic planner or sparse AI planner

Then add steering:

- `minecraft bot town priority set <housing|storage|roads|farms|walls|workshops>`
- `minecraft bot town zone create ...`
- `minecraft bot town zone list`

### Memory summary surfaces

Start with practical operator value:

- `minecraft bot memory recent [--limit N]`
  - existing command, expanded with filters later

- `minecraft bot memory summary`
  - recent events condensed into:
  - what happened
  - what changed
  - what needs attention

- `minecraft bot memory player`
  - player interactions, assist patterns, recent threats around player

- `minecraft bot memory world`
  - discovered resources, structures, hazards, explored sectors

- `minecraft bot memory goals`
  - goal transitions and why they changed

The CLI should avoid exposing vector/graph/temporal internals directly at first. It should expose operator-relevant summaries that can later be backed by richer memory systems.

## First Implementation Sequence

### Phase 1: Operator summary and inspection baseline

Goal: make the system easy to inspect every day without changing core autonomy behavior.

Add:

- `minecraft bot summary`
- `minecraft bot goal show`
- `minecraft bot task status`
- `minecraft bot memory summary`
- `minecraft bot logs tail`
- `minecraft doctor --verbose`

Implementation notes:

- Mostly CLI wiring and aggregation.
- Reuse existing `summarizeBot()`, autonomy state, snapshot, config, and event log.
- Low risk and immediately useful.

### Phase 2: Recovery and override controls

Goal: make the bot safe to operate when something stalls or the player needs control.

Add:

- `minecraft bot autonomy pause|resume`
- `minecraft bot reconnect`
- `minecraft bot recover`
- `minecraft bot task cancel|retry`
- `minecraft bot return-to-base`
- `minecraft bot retreat`

Implementation notes:

- Some commands will initially be thin wrappers around existing stop/restart and autonomy state toggles.
- More advanced behavior can stub cleanly while the runtime and skills lanes catch up.

### Phase 3: Town and resource operator views

Goal: expose the civilization-building work in a way that is visible and steerable.

Add:

- `minecraft bot town summary`
- `minecraft bot town queue`
- `minecraft bot resources status`
- `minecraft bot structure queue`
- `minecraft bot structure start <template>`

Implementation notes:

- Depends on the memory/town planner lanes producing stable state fields.
- CLI should shape the output, not own the planning logic.

### Phase 4: Daily reports and historical summaries

Goal: help the operator understand progress over long unattended runs.

Add:

- `minecraft bot report daily`
- `minecraft bot history recent`
- `minecraft bot history resources`
- `minecraft bot history builds`
- `minecraft bot logs errors`

Implementation notes:

- Start with JSON summaries generated from `events.jsonl`.
- Promote to richer ledgers once the memory lane lands them.

### Phase 5: Multi-bot and crew-ready control seams

Goal: avoid painting the CLI into a single-bot corner.

Prepare for:

- `minecraft bot list`
- `minecraft bot use <id>`
- `minecraft crew status`
- `minecraft crew hire-plan`

Implementation notes:

- Do not build this first.
- Keep naming and payload shapes compatible with future multi-agent expansion.

## Concrete File Targets Likely Involved

Primary CLI files:

- `minecraft-cli/src/cli.js`
- `minecraft-cli/src/args.js`
- `minecraft-cli/src/output.js`
- `minecraft-cli/README.md`

Runtime/state aggregation files:

- `minecraft-cli/src/runtime-state.js`
- `minecraft-cli/src/runtime-paths.js`
- `minecraft-cli/src/bot-daemon.js`

Autonomy bridge and state files:

- `autonomy/src/cli.ts`
- `autonomy/src/state/runtimeStore.ts`
- `autonomy/src/lib/runtimePaths.ts`
- `autonomy/src/engine/autonomy.ts`

Likely new helper modules if the CLI grows:

- `minecraft-cli/src/commands/bot-summary.js`
- `minecraft-cli/src/commands/bot-report.js`
- `minecraft-cli/src/commands/bot-recovery.js`

Those helper modules are not required immediately, but they are the likely next step once `cli.js` becomes crowded.

## Questions

No blocking questions for this planning pass. The safest assumption is to keep the CLI single-bot, local-first, JSON-first, and thin, while exposing enough structure that future town planner, memory, and runtime lanes can plug into it cleanly.

## Recommended First Patch Set

1. Add `minecraft bot summary` that merges live bot state, autonomy state, current goal, and base anchor into one compact JSON response.
2. Add `minecraft bot goal show` so the current mission is inspectable without opening runtime files.
3. Add `minecraft bot memory summary` as a condensed event digest on top of `readRecentEvents()`.
4. Add `minecraft bot logs tail` to expose recent daemon log lines safely.
5. Extend `minecraft doctor` with a verbose mode that reports runtime file presence, stale PID/state mismatches, and autonomy runtime paths.
