# Sparse AI Planner Supervisor Plan

## Goal

Use generative AI rarely and intentionally as a high-level supervisor for the autonomy loop in `autonomy/`, while keeping immediate survival, combat response, gathering, building, and storage execution deterministic.

The AI planner should help with:

- selecting the next high-value objective when multiple deterministic paths are viable
- reprioritizing after long-running stalls or repeated failures
- proposing town-growth subgoals after first-night survival is complete
- summarizing why the bot should switch focus

The AI planner should not directly drive movement, crafting steps, combat, or block placement.

## Current Planner Seam And Limitations

### Existing seam

- `autonomy/src/planner/piPlanner.ts`
  - `PiPlannerHarness.plan(snapshot)` shells out to `pi -p ... --mode json`
  - returns `PlannerDecision | null`
- `autonomy/src/planner/planner.ts`
  - defines the `PlannerHarness` interface
- `autonomy/src/engine/autonomy.ts`
  - calls the planner only when:
    - `usePlanner === true`
    - a planner exists
    - `config.modelBackend === "pi"`
    - deterministic mission phase is not `first-night`
  - planner output can replace `goal.currentMode`, `goal.subgoals`, and the chosen skill
- `autonomy/src/types.ts`
  - `PlannerDecision` is currently:
    - `recommendedMode`
    - `nextSkill`
    - `reasoning`
    - `subgoals`
- `autonomy/src/defaults.ts`
  - planner is disabled by default with `modelBackend: "none"`
  - planner cadence knob exists as `plannerIntervalSeconds: 20`

### Limitations

1. The planner currently receives the full runtime snapshot every call, which is too broad and too expensive for a long-running 24/7 loop.
2. The planner has no explicit budget, cooldown, retry, or failure backoff logic.
3. The planner output is only syntactically parsed as JSON; it is not semantically validated against current mode/skill safety rules.
4. The planner can currently run on any eligible `tick`, even when deterministic logic already has a clear next step.
5. The planner has no structured trigger reason such as `stuck`, `phase-transition`, `build-choice`, or `recovery-review`.
6. The planner writes a `planner_note` event, but there is no richer audit trail for prompt class, token budget, validation result, or fallback reason.
7. The planner contract is too thin for town-building. It can suggest a skill, but it cannot safely propose bounded supervisory intent like "expand storage next" or "choose a build district within these constraints."

## When AI Planning Should Run

AI planning should run only when deterministic control has reached a supervisory decision point.

### Run AI planning

- after deterministic first-night completion, when `missionPhase` transitions to `base-expansion`
- when the bot is safe, fed enough, and not under immediate threat
- when there are multiple viable expansion priorities:
  - gather more materials
  - deposit and organize
  - scout a nearby expansion area
  - start a new structure phase
- when the same task has failed repeatedly and the system needs a fresh high-level plan
- when the bot is stuck in a low-value loop for several cycles
- when the player has issued a new broad directive such as town style or district preference
- when a periodic strategic refresh is due and the bot is idle-safe or otherwise stable

### Do not run AI planning

- during `first-night`
- while hostiles are nearby or `hostileThreatLevel` is elevated
- when bot health or hunger is below deterministic recovery thresholds
- while the player is under threat or far enough away that escort/protection should dominate
- while a deterministic skill is already mid-execution and still progressing
- on every tick just because the planner is available
- to decide exact pathing, exact block-by-block build steps, or exact inventory micro-management

## Budgeting, Cooldown, And Fallback Rules

### Budgeting

Treat AI planning as a scarce strategic resource.

- default planner mode stays opt-in via `modelBackend: "pi"`
- add a planning budget layer in runtime config/state with:
  - `plannerIntervalSeconds`
  - `plannerMaxCallsPerHour`
  - `plannerDailyCallBudget`
  - `plannerFailureBackoffSeconds`
  - `plannerEmergencyBypass`
- start with conservative defaults:
  - minimum interval: 120 seconds
  - max calls per hour: 12
  - daily call budget: 150
  - failure backoff: 300 seconds
  - emergency bypass: only for non-combat recovery review, not for threat handling

### Cooldown rules

Only allow planning if all are true:

- `now - lastPlannerAt >= plannerIntervalSeconds`
- not in failure backoff window
- hourly and daily planner budgets are not exhausted
- last accepted plan has either completed, expired, or clearly failed

Add trigger-specific cooldowns:

- `phase-transition`: allowed immediately once per mission phase change
- `stuck-recovery`: once every 5 minutes
- `strategic-refresh`: once every 10 to 15 minutes
- `player-directive-change`: once per newly observed directive set

### Fallback rules

If AI planning fails, the system must continue deterministically.

- if `pi` command exits non-zero, record a planner failure event and continue with deterministic mode/skill
- if JSON parse fails, ignore the planner output and continue deterministically
- if semantic validation fails, ignore the planner output and continue deterministically
- if budget is exhausted, skip planning silently but log the reason
- if AI recommends an unavailable or unsafe skill, downgrade to deterministic mode selection
- after repeated planner failures, temporarily disable planning until backoff expires

The deterministic engine remains the source of truth. AI may advise; it does not get a veto over survival or safety logic.

## Suggested Prompt Contract And Validation Strategy

### Prompt contract

Replace the current freeform snapshot dump with a compact planning packet assembled from safe, high-signal fields:

- trigger reason
- mission phase
- current mode
- active goal
- top priorities
- completed checklist
- recent failed actions
- recent successful actions
- summarized inventory counts
- summarized storage/base status
- bot safety state
- player safety/support state
- nearby resources and structures
- current build context or expansion context
- allowed modes
- allowed skills
- hard constraints

Suggested output contract:

```json
{
  "planId": "phase-2026-05-24T14:00:00Z",
  "trigger": "phase-transition",
  "recommendedMode": "build",
  "nextSkill": "choose_build_site",
  "objective": "expand the starter shelter into an organized storage-first base",
  "subgoals": [
    "choose a site within quick return distance of the current shelter",
    "prioritize chest and crafting expansion before decorative building",
    "avoid moving beyond player protection radius during this cycle"
  ],
  "constraints": [
    "do not leave protection range while the player is nearby",
    "do not start if food buffer is below threshold"
  ],
  "reasoning": "Storage expansion unlocks safer resource loops and reduces inventory churn.",
  "expiresInSeconds": 900
}
```

The planner should only be allowed to choose from current typed `Mode` and `SkillName` values already defined in `autonomy/src/types.ts`.

### Validation strategy

Validation should happen in two stages.

1. Shape validation
   - valid JSON object
   - required keys present
   - strings, arrays, and enums have the correct types
   - `recommendedMode` and `nextSkill` are members of the local enum sets

2. Semantic validation
   - reject plans that conflict with immediate threat or recovery requirements
   - reject plans that pick skills unavailable in the current repo/runtime
   - reject plans that violate current mission constraints
   - reject plans whose objective is too vague to map into deterministic execution
   - reject plans that try to force long action chains in one response
   - reject plans that would pull the bot too far from player protection obligations

If validation passes, store the accepted plan metadata in runtime state and convert it into deterministic next-step intent. If it fails, append an event explaining the reason and continue deterministically.

## How AI Outputs Should Feed Deterministic Execution Safely

AI output should not directly execute arbitrary actions. It should feed a narrow supervisory layer.

### Safe handoff model

1. Deterministic engine computes the base decision first.
2. AI planner may propose:
   - `recommendedMode`
   - one allowed `nextSkill`
   - a short-lived supervisory objective
   - bounded subgoals and constraints
3. Validation checks the proposal.
4. Accepted output is written into snapshot/runtime state as supervisory intent.
5. Deterministic code decides whether the recommended skill is currently executable.
6. If executable, run one deterministic skill.
7. After observation refresh, re-evaluate from scratch.

### Safety boundaries

- one AI response should influence at most one immediate deterministic skill selection
- AI can propose objectives and subgoals, not multi-step imperative scripts
- AI cannot bypass:
  - survival thresholds
  - threat response
  - escort obligations
  - inventory safety thresholds
  - base return/deposit constraints
- AI cannot introduce new skills until those skills exist in `skills.ts` and are whitelisted in types + validation

## First Implementation Sequence

### Phase 1: Gate And Audit The Existing Planner

- add planner eligibility checks in `autonomy/src/engine/autonomy.ts`
- honor `plannerIntervalSeconds` instead of calling whenever `tick(true)` is used
- add explicit trigger reasons before each planner invocation
- record planner skip/failure/accept reasons in events and runtime state

Outcome:
- planner becomes sparse and observable without changing core autonomy behavior much

### Phase 2: Harden The Planner Contract

- expand `PlannerDecision` into a richer but still bounded contract
- add local validation helpers around planner output
- shrink the prompt input from full snapshot dump to a compact planning packet
- reject unsafe or low-value AI outputs automatically

Outcome:
- planner can supervise safely without becoming a hidden control plane

### Phase 3: Strategic Expansion Planning

- add strategic triggers for base-expansion and town-growth decisions
- let AI propose high-level build priorities such as:
  - storage-first
  - farm-first
  - road-first
  - shelter expansion
- map those priorities into existing deterministic skills and future deterministic task queues

Outcome:
- AI becomes useful for town progression without deciding micro-actions

### Phase 4: Exception And Stuck Handling

- invoke AI only after deterministic retries fail
- include recent failure summaries in the prompt packet
- let AI recommend a new mode or nearby alternative objective

Outcome:
- AI helps break loops and improve resilience while keeping normal execution cheap

### Phase 5: Multi-Bot Supervisor Prep

- shape the planner packet and accepted-plan state so future hired bots can receive role-safe objectives
- keep this phase supervisory only; do not implement crew logic yet

Outcome:
- current single-bot planner design will not box us in later

## Concrete File Targets Likely Involved

- `autonomy/src/planner/piPlanner.ts`
  - replace raw snapshot prompt with compact planning packet
  - add parsing and execution failure reporting
- `autonomy/src/planner/planner.ts`
  - extend planner interface if trigger metadata is passed in
- `autonomy/src/engine/autonomy.ts`
  - add eligibility gates, cooldown checks, trigger reasons, validation calls, and deterministic fallback handling
- `autonomy/src/types.ts`
  - extend `PlannerDecision`
  - extend config/runtime types for planner budgets and accepted-plan metadata
- `autonomy/src/defaults.ts`
  - add conservative planner defaults
- `autonomy/src/state/runtimeStore.ts`
  - persist planner runtime metadata beyond `lastPlannerAt`
- `autonomy/src/events.ts`
  - add richer planner-related event helpers if needed
- `autonomy/src/cli.ts`
  - expose planner status/debug information later through autonomy status commands
- `minecraft-cli/src/cli.js`
  - later surface planner inspection toggles and status to operator CLI

## Questions For The User

No blocking questions for this planning pass. The current repo already has enough shape to implement the first supervisor version safely.

## Recommended First Patch Set

1. Add planner eligibility and cooldown gating in `autonomy/src/engine/autonomy.ts` using `plannerIntervalSeconds` and `lastPlannerAt`.
2. Add planner trigger reasons plus skip/failure/accept event logging.
3. Expand `PlannerDecision` with `objective`, `constraints`, `trigger`, and `expiresInSeconds`.
4. Replace the full snapshot prompt in `autonomy/src/planner/piPlanner.ts` with a compact planning packet.
5. Add local semantic validation so rejected AI outputs automatically fall back to deterministic control.
