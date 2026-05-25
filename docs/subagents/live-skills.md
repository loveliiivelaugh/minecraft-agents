# Live Skills And Bot Action Coverage Plan

## Scope

This workstream owns the live action surface that lets the bot survive for long stretches on the local Paper survival server while prioritizing:

- protecting the main player first
- gathering and storing resources safely
- maintaining its own food, tools, and shelter
- creating the action foundation needed for later town-building loops

The immediate repo seam is:

- high-level skill selection in `autonomy/src/engine/autonomy.ts` and `autonomy/src/engine/firstNightPlan.ts`
- skill execution in `autonomy/src/skills.ts`
- live action bridging in `autonomy/src/harness/liveHarness.ts`
- bot-side command execution in `minecraft-cli/src/bot-daemon.js`
- operator entry points in `minecraft-cli/src/cli.js`

## Current Supported Live Actions And Missing Capabilities

### Currently supported through the live harness

`autonomy/src/harness/liveHarness.ts` currently supports these `HarnessAction` types against the daemon:

- `move` -> `goto`
- `gather` -> `gather`
- `hunt` -> `gather-wool`
- `craft` -> `craft-item`
- `place` -> `place-base-utility`
- `dig` -> `dig-dugout-shelter` or `build-exit-stairs`
- `deposit` -> `deposit-items`
- `build basic_shelter` -> `build-basic-shelter`

### Currently supported directly by the daemon

`minecraft-cli/src/bot-daemon.js` visibly supports these generic command families today:

- `observe`
- `scan-nearby`
- `follow`
- `goto`
- `gather`
- `deposit-items`
- `build-basic-shelter`
- `stop-action`
- `status`
- `say`
- `players`
- `raw`

The daemon already appears richer than the exposed operator surface because `liveHarness.ts` is issuing commands such as `gather-wool`, `craft-item`, `place-base-utility`, `dig-dugout-shelter`, and `build-exit-stairs`. Those are part of the effective live contract and need to be treated as first-class supported actions in planning, CLI help, and tests.

### Practical gaps right now

- No explicit combat or retreat command for protecting the player.
- No explicit `eat` or hunger recovery action.
- No explicit `equip` or tool swap command.
- No explicit `sleep/use-bed` command to skip danger windows.
- No explicit `pickup-drops` or post-harvest collection sweep.
- No explicit `smelt` or furnace workflow.
- No explicit `withdraw-items` or restock from chest.
- No explicit `repair-or-recraft-tools` loop.
- No explicit stuck recovery, unstuck jump, or repath action.
- No explicit player-protection action beyond loose following.
- No explicit hostile-priority targeting or creeper-safe-distance behavior.
- No explicit farming or renewable resource loop beyond nearby berries.
- No explicit inventory policy for what to keep, store, consume, or discard.

## Survival-Critical Missing Skills

These are the highest-value missing skills for long-running survival operation.

### Player protection

- `protect_player`
  - move toward nearby hostile threatening the main player
  - maintain creeper standoff distance
  - disengage when undergeared or low health
- `escort_player_home`
  - bring player and bot back to base/shelter when danger spikes
- `perimeter_scan`
  - periodic hostile scan around player and base anchor

### Self-preservation

- `eat_food`
  - consume safe food automatically when hunger is below threshold
- `retreat_to_shelter`
  - move to last known shelter or base anchor at night or under threat
- `sleep_in_bed`
  - use placed bed when safe and allowed
- `panic_unstuck`
  - clear pathfinder goal, jump, sidestep, retry, or return to anchor

### Resource continuity

- `pickup_loot`
  - collect dropped blocks/items after gather, dig, combat, or build
- `restock_from_chest`
  - withdraw food, blocks, and tools before work runs
- `store_by_policy`
  - deposit by category while keeping emergency supplies
- `gather_logs_reliably`
  - broaden beyond nearest visible logs and tolerate sparse forest
- `gather_food_reliably`
  - berries first, then passive food chain, then farming later

### Tool and workstation maintenance

- `equip_best_tool`
  - choose axe/pickaxe/shovel/sword before action
- `craft_replacement_tools`
  - maintain minimum tool set automatically
- `place_furnace`
  - establish furnace at base
- `smelt_basic_ores_and_food`
  - prepare future iron and cooked-food loops

### Base and build support

- `place_chest_table_bed_furnace`
  - break current utility placement into predictable sub-actions
- `fetch_build_materials`
  - fill a material request for shelter or later structures
- `return_build_residue`
  - cleanup and re-store leftover build blocks

## Suggested Deterministic Skill Ladder

This ladder should stay deterministic and cheap. Generative planning can later choose priorities between ladder stages, but the skills themselves should remain crisp and testable.

### Ladder 0: connect and stabilize

- observe
- scan nearby
- mark or infer base anchor
- confirm main player position
- confirm shelter fallback or build one if none exists

### Ladder 1: stay alive

- eat when hunger is low
- retreat when health is low
- avoid night roaming if no shelter exists
- sleep when bed exists and the area is safe enough
- stop current work if threat exceeds configured threshold

### Ladder 2: protect player

- follow player within escort distance
- detect hostiles near player
- intercept only when equipped and healthy enough
- otherwise pull back with the player to shelter/base

### Ladder 3: maintain starter economy

- gather wood
- craft table/chest/basic tools
- gather stone
- upgrade tools
- gather food
- store surplus
- restock before next run

### Ladder 4: maintain stable camp

- craft/place bed
- place furnace
- maintain chest stock
- maintain food buffer
- maintain spare tool buffer
- keep shelter stocked for emergency retreat

### Ladder 5: prepare for structured building

- fetch build materials by quota
- clear and verify build site
- deliver blocks to staging chest
- keep base utilities accessible
- only then run build steps

This ladder matches the current first-night orientation in `autonomy/src/engine/firstNightPlan.ts` but extends it into a repeatable survival loop instead of a one-time bootstrap.

## Bot Daemon Command Additions Needed

The daemon should become the stable deterministic executor. Suggested additions:

- `protect-player`
  - inputs: `player`, `radius`, `retreatHealth`, `maxThreat`
- `eat-food`
  - inputs: `preferredFoods`, `minFood`
- `equip-item`
  - inputs: `item` or `category`
- `pickup-drops`
  - inputs: `radius`, `itemNames`
- `withdraw-items`
  - inputs: `target`, `items`
- `sleep-in-bed`
  - inputs: `target` optional
- `place-furnace`
  - inputs: `at`
- `smelt-items`
  - inputs: `inputItems`, `fuelItems`, `target`
- `craft-item`
  - formalize and document as a first-class command
- `place-base-utility`
  - formalize and document as a first-class command
- `dig-dugout-shelter`
  - formalize and document as a first-class command
- `build-exit-stairs`
  - formalize and document as a first-class command
- `unstuck`
  - clear goal, jump, strafe, and repath
- `return-to-base`
  - inputs: fallback to `base.anchor` or passed coordinates

Operator-level CLI additions in `minecraft-cli/src/cli.js` should eventually expose at least:

- `minecraft bot protect <player>`
- `minecraft bot eat`
- `minecraft bot restock`
- `minecraft bot withdraw <item...>`
- `minecraft bot pickup`
- `minecraft bot sleep`
- `minecraft bot return`
- `minecraft bot unstuck`
- `minecraft bot craft <item> [count]`
- `minecraft bot place <utility>`

## Harness/State Changes Needed

### `autonomy/src/types.ts`

Extend `HarnessAction` so the engine can request survival-safe primitives directly instead of encoding too much logic inside `skills.ts`.

Likely additions:

- `follow`
- `protect`
- `eat`
- `equip`
- `withdraw`
- `pickup`
- `sleep`
- `smelt`
- `recover`

Also consider widening `build` beyond only `"basic_shelter"` once the worker responsible for structures starts landing work.

### `autonomy/src/harness/liveHarness.ts`

Needed changes:

- map new `HarnessAction` variants to daemon commands
- stop treating several daemon operations as hidden implementation details
- preserve richer response payloads from the daemon for skill/event reporting
- update snapshot state from live responses when actions change inventory, shelter, or utilities

### `autonomy/src/skills.ts`

Needed changes:

- split large implicit workflows into small deterministic skills
- separate `protect_player` from `follow_player`
- separate `gather_food` from actual food consumption
- add explicit inventory policy helpers
- add tool selection before gather/dig/build/combat

### Snapshot and event model

The current snapshot already has good seeds:

- `bot.stuck`
- `bot.lastActionAt`
- `world.base.furnace`
- `world.base.bed`
- `world.lastSafeShelter`

What should be added or populated more reliably:

- equipped weapon/tool tier
- food buffer count by edible item
- spare tool counts
- last successful chest position
- last successful bed position
- last damage source if observable
- action retry counts or cooldowns
- player danger state if a hostile is near the main player

Likely event additions:

- `food_eaten`
- `tool_equipped`
- `tool_broken`
- `tool_crafted`
- `loot_picked_up`
- `retreat_started`
- `retreat_completed`
- `sleep_completed`
- `restock_completed`

## Failure Modes And Mitigations

### Pathfinding stalls or partial navigation

Failure mode:

- bot never reaches target block
- bot hangs on terrain, water, doors, or tight spaces

Mitigations:

- add `unstuck` command
- track action start and timeout windows
- after timeout, clear goal and retry with one smaller fallback objective
- if retries fail, return to base/player instead of looping forever

### Hostile engagement kills the bot

Failure mode:

- follow behavior drags the bot into bad combat without gear or food

Mitigations:

- hard rule: protect player, but do not force suicidal combat
- require minimum health/food/tool state before direct engage
- prefer bodyguard radius and retreat corridor over blind attack
- special-case creepers to keep distance and pull player away

### Hunger collapse during long work loops

Failure mode:

- bot keeps gathering/building until hunger is too low to recover safely

Mitigations:

- preflight hunger check before long actions
- reserve edible inventory and do not deposit it all
- auto-eat below threshold
- restock food before leaving base

### Inventory clogging blocks productivity

Failure mode:

- no room for gathered blocks, tools, or drops

Mitigations:

- deposit by policy, not just by count
- keep fixed emergency kit and dump the rest
- add pickup and post-deposit re-observe to verify free slots

### Utility drift at base

Failure mode:

- chest/bed/table/furnace positions become stale after rebuild or movement

Mitigations:

- re-scan nearby structures after placement or base return
- update `world.base.*` from successful placement/open/use actions
- prefer confirmed live positions over stale snapshot-only positions

### Command mismatch between skill layer and daemon

Failure mode:

- autonomy assumes actions the daemon does not formally expose or test

Mitigations:

- make hidden daemon commands first-class and document them
- align `SkillName`, `HarnessAction`, and CLI command help
- add targeted tests per live command translation

## First Implementation Sequence Broken Into Phases

### Phase 1: make survival primitives explicit

- formalize existing hidden daemon commands already relied on by `liveHarness.ts`
- add `eat-food`, `pickup-drops`, `equip-item`, and `unstuck`
- expose these through `HarnessAction` and `liveHarness.ts`
- keep scope small and deterministic

Expected outcome:

- the bot can gather, keep itself fed, equip proper tools, collect drops, and recover from common stalls

### Phase 2: separate escort from protection

- add `protect-player` command and matching skill
- keep `follow_player` as non-combat positioning
- add retreat rules when health or gear is inadequate

Expected outcome:

- the bot helps the player during danger instead of only shadowing them

### Phase 3: close the storage loop

- add `withdraw-items` and `restock` logic
- refine deposit policy to preserve food, weapon, tools, torches, and emergency blocks
- populate chest/furnace/base utility state from successful actions

Expected outcome:

- the bot can run repeated gather/store cycles without becoming brittle after each trip

### Phase 4: strengthen shelter/night behavior

- add `sleep-in-bed`
- add explicit `retreat_to_shelter`
- make night rules stricter when no safe shelter or low food/health

Expected outcome:

- the bot survives longer unattended windows and avoids nighttime attrition

### Phase 5: prepare for town-building support

- add `fetch_build_materials`
- add furnace and simple smelting support
- add staging and cleanup actions around builds

Expected outcome:

- structure-building workstreams can rely on a stable support bot instead of inventing survival mechanics themselves

## Concrete File Targets Likely Involved

- `autonomy/src/types.ts`
  - extend `HarnessAction`, `SkillName`, and event vocabulary
- `autonomy/src/skills.ts`
  - add deterministic survival skills and split follow/protect/restock logic
- `autonomy/src/harness/liveHarness.ts`
  - translate new actions into daemon commands and update state from responses
- `autonomy/src/harness/mockHarness.ts`
  - keep mock behavior in parity for deterministic tests
- `autonomy/src/engine/autonomy.ts`
  - prefer new protection/recovery skills in mode selection
- `autonomy/src/engine/firstNightPlan.ts`
  - extend bootstrap plan into ongoing survival loops once primitives exist
- `minecraft-cli/src/bot-daemon.js`
  - add or formalize executor commands and failure recovery
- `minecraft-cli/src/cli.js`
  - expose operator commands for new survival actions
- `minecraft-cli/src/runtime-state.js`
  - only if extra command/result bookkeeping is needed

## Questions For The User Only If Truly Needed

No blocking questions for this planning pass.

The current repo direction is clear enough to begin with deterministic survival primitives first, then protection, then storage/restock, then night/shelter hardening.

## Recommended First Patch Set

1. Extend `HarnessAction` and `SkillName` for `eat`, `equip`, `pickup`, and `protect`.
2. Add daemon commands `eat-food`, `equip-item`, `pickup-drops`, and `unstuck` in `minecraft-cli/src/bot-daemon.js`.
3. Wire those commands through `autonomy/src/harness/liveHarness.ts`.
4. Add `eat_food`, `pickup_loot`, and `protect_player` skills in `autonomy/src/skills.ts`.
5. Expose minimal operator commands in `minecraft-cli/src/cli.js` for `bot eat`, `bot pickup`, and `bot protect <player>`.
