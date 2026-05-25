# Current State And Roadmap

## Where The Project Is Today

The repo is already past the "single experimental script" stage.

Working pieces in place now:

- local server bootstrap and status handling
- Mineflayer-based bot connectivity
- CLI commands for server, bot, and autonomy operations
- persistent autonomy state and event history
- deterministic first-night and early utility behaviors
- autonomy daemon start/stop/status/tick loop
- memory summaries and recent-history reporting
- posture reporting for threat awareness
- early town/build queue and inspired-structure workflow
- backend overview/command/telemetry APIs
- frontend cockpit shell

## What Is Still Partial

These areas are present but not yet mature:

- live 24/7 reconnect/recovery behavior
- richer real-world skill execution beyond the current narrow action set
- tighter validation that the bot can recover safely after long unattended runs
- deeper settlement execution beyond the current deterministic structure slice
- tighter player-recorder and telemetry capture workflows
- broader cockpit polish and operator affordances

## Current Plan

The current implementation strategy is sensible and should stay in this order:

1. Keep the local server and bot runtime reliable.
2. Expand live survival and support skills.
3. Strengthen memory/history and resumable civic work.
4. Improve operator visibility through the cockpit.
5. Use higher-level AI planning sparingly, with strict guardrails.

## Roadmap

### Phase 1: Stable Local Loop

- keep server bootstrap repeatable
- make bot start/stop/status and observation dependable
- preserve state across restarts
- keep backup and local-only safety habits in place

### Phase 2: Useful Companion Behaviors

- improve follow, regroup, deposit, gather, and shelter routines
- deepen safety behaviors around hunger, hostiles, and retreat
- make support for the main player the top operational priority

### Phase 3: Continuous Autonomy

- harden daemon loops, reconnects, and safe stop conditions
- make long-running state and event history trustworthy
- ensure town/build tasks resume cleanly after interruption

### Phase 4: Town Growth

- improve civic queueing and structure execution
- grow from survival sheltering into deliberate settlement expansion
- add clearer zoning, structure sequencing, and utility-build progression

### Phase 5: Cockpit And Telemetry

- turn the current backend/frontend into a daily-use operator surface
- show live runtime, memory, posture, and queue state
- tighten telemetry ingestion from local play sessions

### Phase 6: Sparse Planning

- add high-value planning only where deterministic logic benefits from it
- keep execution deterministic and safety-biased
- treat AI planning as advisory, budgeted, and interruptible

## Known Constraints

- this repo is optimized for local/private development, not public server ops
- the Paper jar and live world data are intentionally not source-controlled
- some parts of the app still carry starter-template DNA and will keep being
  trimmed toward Minecraft-specific use
