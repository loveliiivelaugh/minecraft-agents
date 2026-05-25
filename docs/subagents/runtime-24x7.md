# Runtime 24/7 Workstream Plan

## Scope

This workstream owns only the always-on autonomy runtime for the local Paper survival server. The target behavior is one main companion bot that:

- stays online continuously
- protects the main player first
- assists with resource gathering and storage when requested or implied by danger/survival state
- falls back to self-sufficient progression work when the player is safe

This plan is based on the current repo state in `minecraft-cli/` and `autonomy/`.

## Current-State Assessment

### What already exists

- `minecraft-cli/src/bot-daemon.js` is the live Mineflayer daemon. It connects to the server, writes `bot.state.json`, reads `bot.commands.jsonl`, and executes low-level commands like `observe`, `goto`, `follow`, `gather`, `deposit-items`, and `build-basic-shelter`.
- `minecraft-cli/src/cli.js` is the operator-facing control plane. It can start and stop the live bot daemon and bridge autonomy commands into the Bun package with `runAutonomyCommand(...)`.
- `autonomy/src/engine/autonomy.ts` contains the decision loop logic for a single `tick()`. It already has deterministic mode selection and can optionally call the planner seam.
- `autonomy/src/harness/liveHarness.ts` bridges autonomy to the live daemon through the shared runtime files under `~/.config/minecraft-cli/runtime/`.
- `autonomy/src/state/runtimeStore.ts` persists snapshot state, config, autonomy state, and append-only JSONL events under `~/.config/minecraft-cli/runtime/autonomy/`.
- `autonomy/src/defaults.ts` already encodes the right high-level priority order: survive, protect the main player, keep base viable, keep essential stocks up.

### What is not yet 24/7

- `autonomy/src/cli.ts` implements `bot autonomy start` and `stop` by only flipping `autonomy.state.running`; it does not launch a background worker.
- `autonomy/src/cli.ts` implements `bot autonomy tick` as a one-shot call into `AutonomyEngine.tick(true)`.
- `autonomy/src/engine/autonomy.ts` assumes a single synchronous decision cycle, not a long-running scheduler with heartbeats, cooldowns, or crash recovery.
- `minecraft-cli/src/bot-daemon.js` exits on `bot.on("end")` instead of attempting reconnect or entering a degraded standby state.
- There is no dedicated autonomy daemon PID/state/log surface parallel to the live bot daemon.
- There is no watchdog that verifies both halves of the system are healthy:
  - live bot transport and connection health
  - autonomy loop health and recent progress

## Gaps Blocking True 24/7 Operation

### 1. No background autonomy worker

The repo can decide one action at a time, but it cannot continuously observe, choose, act, and sleep without an external caller repeatedly running `bot autonomy tick`.

### 2. No runtime ownership boundary for autonomy

The live bot daemon exists as a long-running process, but the autonomy side has no separate daemon file, PID file, log file, or runtime state contract.

### 3. No reconnect strategy

The Mineflayer bot currently treats disconnect as terminal. For a 24/7 companion on a local Paper server, transient disconnects, server restarts, startup ordering, and chunk-load timing need automatic recovery.

### 4. No loop pacing or stuck detection

There is no durable scheduler for:

- action cadence
- observation cadence
- planner cadence
- backoff after repeated failures
- stuck detection when position and action do not change

### 5. No player-first interrupt path

The current engine can choose `defend` or `escort`, but there is no always-on interrupt mechanism that preempts long gather/build tasks when:

- the player comes under threat
- the player moves far away
- the bot health/food drops below safety thresholds
- night or dangerous weather changes the risk picture

### 6. No watchdog-visible liveness signals

`autonomy.state.lastDecisionAt` exists, but there is no heartbeat, no failure counter, no loop state, no current phase timestamp, and no supervisor-friendly state file for deciding whether the worker is wedged.

### 7. No stop conditions or safe degraded modes

There is no formal behavior for:

- server offline
- bot disconnected but server live
- repeated command failures
- repeated pathfinding failures
- low food with no safe food source
- player unavailable

## Proposed Daemon Architecture

### Runtime model

Use a two-daemon model:

1. Live bot daemon
   - existing file: `minecraft-cli/src/bot-daemon.js`
   - responsibility: connection to Minecraft, command execution, observation surface

2. Autonomy daemon
   - new likely file: `autonomy/src/daemon.ts`
   - responsibility: always-on observe -> decide -> act -> persist -> sleep loop

The autonomy daemon should not replace the live bot daemon. It should supervise its availability and use the existing harness seam.

### Control plane

Extend the existing CLI bridge so `minecraft bot autonomy ...` manages the autonomy daemon just like `minecraft bot start|stop|status` manages the live bot daemon.

Suggested operator commands:

- `minecraft bot autonomy start`
- `minecraft bot autonomy stop`
- `minecraft bot autonomy status`
- `minecraft bot autonomy logs` later
- `minecraft bot autonomy tick` retained for manual debugging

### Autonomy daemon loop

Main loop shape:

1. initialize `RuntimeStore`
2. load config and write `autonomy-daemon.state.json`
3. verify live bot runtime availability
4. if bot is unavailable:
   - attempt startup or wait for availability depending on policy
   - write degraded state and backoff
5. when bot is available:
   - observe current world/player/bot state
   - run interrupt checks first
   - if planner interval has elapsed, allow planner
   - run `AutonomyEngine.tick(...)`
   - persist result summary, timing, and loop heartbeat
   - sleep for a short configurable interval
6. repeat until stop requested

### Suggested runtime files

Under `~/.config/minecraft-cli/runtime/autonomy/` add a daemon surface parallel to the live bot runtime:

- `autonomy/daemon.pid`
- `autonomy/daemon.state.json`
- `autonomy/daemon.log`
- `autonomy/stop.requested.json` or a stop flag inside daemon state

The existing state files remain the source of world and event memory:

- `state/snapshot.json`
- `state/autonomy.json`
- `events/events.jsonl`

### Suggested daemon state contract

Add fields beyond the current `AutonomyRuntimeState`:

- `running`
- `loopActive`
- `startedAt`
- `updatedAt`
- `lastHeartbeatAt`
- `lastDecisionAt`
- `lastObservationAt`
- `lastPlannerAt`
- `currentLoopPhase`
- `currentMode`
- `currentSkill`
- `consecutiveFailures`
- `lastFailure`
- `backoffUntil`
- `liveBotConnected`
- `liveBotPid`

This lets the CLI and future watchdog reason about liveness without parsing logs.

## Recovery, Reconnect, and Watchdog Plan

### Live bot reconnect plan

`minecraft-cli/src/bot-daemon.js` should stop treating `end` as immediate process exit. Recommended behavior:

1. mark state as disconnected
2. record `endReason`
3. if shutdown was not explicitly requested:
   - enter reconnect mode
   - retry `mineflayer.createBot(...)` with bounded exponential backoff
   - keep PID stable if possible by reconnecting in-process
4. only exit when:
   - operator requested stop
   - unrecoverable auth/config error
   - repeated reconnect budget exceeded and policy says fail closed

### Autonomy watchdog plan

The autonomy daemon should include an in-process watchdog before introducing an external supervisor.

Watchdog checks every loop:

- Is the bot PID alive?
- Is `bot.state.json` updating?
- Is the bot connected?
- Has `currentAction` remained unchanged beyond an action timeout?
- Has bot position not changed while a movement or gather action is supposedly active?
- Has `lastDecisionAt` gone stale relative to the target loop interval?

Watchdog reactions:

1. soft recovery
   - stop current action
   - refresh observation
   - re-run decision loop in safe mode

2. medium recovery
   - request live bot reconnect or restart
   - back off autonomy actions until bot returns

3. hard recovery
   - mark daemon degraded
   - stop issuing new commands
   - wait for server/bot recovery or operator intervention

### Startup ordering

Because this is a local Paper server, the autonomy daemon should tolerate all of these:

- server starts first, then bot, then autonomy
- bot starts first and waits for server
- autonomy starts first and waits for bot/server

Recommended rule:

- autonomy daemon never assumes the live bot is ready at startup
- it waits and advertises status rather than failing outright

## Safety Guardrails and Stop Conditions

### Hard priorities

The loop should enforce this order on every cycle:

1. bot survival
2. main player safety and proximity support
3. preserve carried valuables by retreating/depositing
4. maintain base viability
5. pursue long-horizon gathering/building

### Guardrails

- Do not start long build or gather actions at night unless the bot is in a safe, supplied state.
- Do not roam beyond `workingRadius` unless explicitly in scouting mode later.
- Interrupt work immediately when hostile threat exceeds threshold near the player.
- Interrupt work when bot food or health crosses recovery thresholds.
- Prefer return/deposit before risky combat if carrying valuable items.
- If no player is visible for an extended window, fall back to safe-base behavior rather than blind exploration.
- When the server or connection is unstable, default to observe-only or safe-idle mode instead of issuing aggressive actions.

### Stop or degrade conditions

Stop issuing normal work and enter degraded state when:

- live bot is disconnected
- repeated command failures exceed threshold
- repeated reconnect attempts exceed threshold
- runtime files indicate stale or conflicting daemon ownership
- snapshot writes or event appends fail repeatedly

Operator stop should:

- set a stop request flag
- allow the daemon to finish its current loop boundary
- issue `stop-action` to the live bot if needed
- persist final state cleanly

## First Implementation Sequence

### Phase 1: Introduce autonomy daemon skeleton

- add a dedicated long-running Bun entrypoint for autonomy
- add autonomy daemon PID/state/log files
- teach CLI start/stop/status to manage the daemon instead of only toggling `running`
- keep `tick` for manual testing

Success criteria:

- `minecraft bot autonomy start` launches a background process
- `minecraft bot autonomy status` shows daemon liveness and last heartbeat
- `minecraft bot autonomy stop` performs a clean shutdown

### Phase 2: Continuous loop and pacing

- move current `tick()` invocation into a loop with configurable sleep interval
- add observation heartbeat and loop phase tracking
- add failure counting and backoff windows
- only invoke planner on interval; deterministic loop runs every cycle

Success criteria:

- autonomy continues making decisions without operator polling
- state files show current mode, skill, heartbeat, and failure counters

### Phase 3: Bot availability and reconnect awareness

- add live bot health checks from `LiveMinecraftHarness.isAvailable()`
- handle bot unavailable, disconnected, or stale state without crashing autonomy
- optionally request live bot startup through the CLI/runtime if policy allows

Success criteria:

- autonomy survives live bot restarts and resumes work
- disconnects no longer require manual full-stack restart

### Phase 4: In-loop watchdog and stuck recovery

- detect stale action, stale position, and repeated command failure patterns
- add `stop-action` recovery and safe retry flow
- record watchdog events into `events.jsonl`

Success criteria:

- common stalls self-recover without manual CLI intervention
- degraded states are visible in status output

### Phase 5: Player-first interrupt behavior

- preempt gather/build when player risk rises
- elevate `defend`, `escort`, `return`, or `deposit` immediately
- reserve civilization work for safe windows only

Success criteria:

- the always-on bot feels like a companion first, worker second

## Concrete File Targets Likely Involved

Primary files for this workstream:

- `autonomy/src/daemon.ts`
- `autonomy/src/cli.ts`
- `autonomy/src/engine/autonomy.ts`
- `autonomy/src/state/runtimeStore.ts`
- `autonomy/src/lib/runtimePaths.ts`
- `autonomy/src/defaults.ts`
- `autonomy/src/types.ts`
- `autonomy/package.json`
- `minecraft-cli/src/cli.js`
- `minecraft-cli/src/bot-daemon.js`
- `minecraft-cli/src/runtime-state.js`

Possible test targets:

- `autonomy/test/autonomy.test.ts`
- `minecraft-cli/test/cli.test.js`

Possible docs updates after implementation:

- `README.md`

## Questions for the User

No blocking questions for this planning pass. The local Paper server target, single main companion bot, player-first priority, and local JSONL memory direction are already clear enough to begin.

## Recommended First Patch Set

1. Add `autonomy/src/daemon.ts` with a simple loop that initializes the store, checks live bot availability, runs `engine.tick(true)`, writes heartbeat state, and sleeps.
2. Extend `autonomy/src/lib/runtimePaths.ts` and `autonomy/src/state/runtimeStore.ts` to support autonomy daemon PID/state/log files.
3. Change `autonomy/src/cli.ts` so `autonomy start|stop|status` manages the daemon lifecycle instead of only flipping a boolean.
4. Extend `minecraft-cli/src/cli.js` so `minecraft bot autonomy start|stop|status` uses the new daemon behavior transparently.
5. Update `minecraft-cli/src/bot-daemon.js` to record disconnect/reconnect intent and stop exiting immediately on recoverable `end` events.
