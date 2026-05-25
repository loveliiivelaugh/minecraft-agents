# Town Planner Workstream

## Scope

This document covers deterministic-with-constraints settlement growth for the single main companion bot on the local Paper survival server. Player protection and direct assistance stay above all town-building work. Town planning only advances when the player is safe, nearby support obligations are satisfied, and the bot has enough food/tools/storage margin to work independently for a bounded window.

## Current Repo Capabilities Relevant To Settlement Growth

- `autonomy/src/engine/autonomy.ts` already chooses high-level modes such as `escort`, `defend`, `gather`, `build`, `deposit`, and `recover`. This is the right orchestration seam for inserting settlement planning gates.
- `autonomy/src/engine/firstNightPlan.ts` already contains a deterministic phase model from `first-night` into `base-expansion`. That file is the best starting point for extending progression into village/town/city phases.
- `autonomy/src/types.ts` already models `RuntimeSnapshot`, `GoalState`, `WorldState`, `BaseState`, events, and skills. It does not yet model districts, roads, planned sites, structure queues, or zoning constraints.
- `autonomy/src/skills.ts` already contains deterministic skills such as `mark_base`, `choose_build_site`, `build_basic_shelter`, `gather_*`, `deposit_items`, and `return_to_base`. This is the best place to add planning primitives that are still deterministic.
- `autonomy/src/harness/liveHarness.ts` can observe the live bot, issue movement/build/dig/deposit/craft commands, and persist observed base utilities like chest, crafting table, and bed when visible.
- `minecraft-cli/src/bot-daemon.js` already has low-level implementations for `gather`, `deposit-items`, `build-basic-shelter`, and pathing-based placement. This is the likely place for future low-level structure templates, road placement, flattening, and utility placement.
- `autonomy/src/state/runtimeStore.ts` persists `snapshot.json`, `autonomy.json`, and `events.jsonl` under `~/.config/minecraft-cli/runtime/autonomy/`. This is enough for local-first planning state, but it needs more structured files for durable site and build memory.
- `autonomy/src/planner/piPlanner.ts` exists as a sparse generative planner seam. It should not own layout decisions early; deterministic planning should define structure and only later ask AI for bounded reprioritization.

## Proposed Progression: Camp -> Town -> City

### Phase 0: Survival Camp

Goal: establish a safe retreat and a tiny operations hub close to the player.

- Mark base anchor near the player but offset enough to avoid blocking player movement.
- Build first shelter.
- Place or detect chest, crafting table, furnace, and bed.
- Keep a small buffer of food, wood, stone, and tools.
- Reserve immediate walkable space around the base for future expansion.

Exit criteria:

- `base.anchor`, `lastSafeShelter`, `chest`, `craftingTable`, and `bed` exist.
- Starter tool baseline exists.
- At least one stored material buffer exists for expansion.

### Phase 1: Starter Homestead

Goal: turn the camp into an organized homestead that supports repeated gather/deposit/build loops.

- Create a storage yard around the initial base.
- Define first road spine from shelter to storage and nearby resource exits.
- Add a second small utility structure or expanded shelter footprint.
- Reserve building pads for farm, workshop, and player-facing support area.
- Start tracking named sites rather than placing structures ad hoc.

Exit criteria:

- One central storage district exists.
- At least one planned road segment is built.
- At least two reserved future sites exist.

### Phase 2: Village Core

Goal: create a recognizable town center with predictable logistics.

- Promote the starter base into a central plaza or commons.
- Build connected districts: storage, workshop, agriculture, player support.
- Build roads first, structures second, so placement remains legible.
- Assign structures to roles instead of “just another shelter.”
- Keep expansion within a bounded radius from the anchor until logistics are reliable.

Exit criteria:

- Core districts are named and persisted.
- Roads connect every active district to storage.
- Build queue contains deliberate next structures, not just reactive shelter work.

### Phase 3: Town

Goal: expand beyond survival into specialization and neighborhood planning.

- Add residential rows, larger storage, smelting/workshop blocks, farms, and watch/defense positions.
- Introduce secondary anchors for district centers.
- Expand road graph into loops and branch streets.
- Track “empty lots” and protected corridors so later builds do not block movement.

Exit criteria:

- Multiple districts exist with stable roles.
- Resource inflow and structure outflow are both sustained.
- The town can grow without relying on one exact initial shelter footprint.

### Phase 4: Early City

Goal: support structured scale-up while still running from deterministic operations.

- Add district-level zoning rules and growth caps.
- Add civic structures and larger shared infrastructure.
- Allow new crew-bot spawn points or “hireable bot crew” sites later.
- Shift from “nearest valid site” toward a road-and-district master plan.

Exit criteria:

- Expansion is driven by district plans and road graph, not only local emptiness.
- The system can hand off sites to future specialized bots.

## Constraint-Based Layout Approach

The bot should choose layouts within constraints, not freestyle everything and not follow a single rigid schematic.

### Core Rule

Choose a site by scoring candidate pads against constraints, then select the highest valid deterministic score. If multiple candidates tie, break ties with stable ordering such as distance from anchor, district priority, then coordinate sort.

### Initial Layout Constraints

- Stay within a planning radius around `world.base.anchor`.
- Never block the player’s immediate movement corridor around shelter/storage.
- Keep new structures within quick retreat distance during early phases.
- Keep roads at least one clear tile wide, preferably two for main spines.
- Prefer relatively flat terrain and avoid water cuts in early phases.
- Keep storage near the core, noisy industry slightly outward, farms on flatter edges.
- Reserve future road corridors before filling lots with buildings.
- Prefer layouts that shorten gather -> return -> deposit paths.

### Candidate Site Selection

For each structure type, generate candidate pads by offset pattern from anchor or district center:

- cardinal ring
- diagonal ring
- road-adjacent frontage
- district interior pads

Reject pads that:

- overlap reserved road corridors
- overlap existing structures or utilities
- exceed slope tolerance
- fall too far from player support radius in early phases
- would place the bot in high-threat or low-escape terrain

Score pads by:

- distance to nearest road
- distance to storage/core
- terrain simplicity
- logistic usefulness
- preservation of future expansion space

## Required Memory And State

Current `RuntimeSnapshot` is enough for first-night survival but not for settlement planning. Add local structured state alongside the existing snapshot/events model.

### Sites

Need durable records for:

- `siteId`
- `kind` such as shelter, storage, farm, workshop, road-segment, plaza, house-lot
- anchor position and bounding box
- status: `planned`, `reserved`, `under_construction`, `complete`, `blocked`, `abandoned`
- district membership
- required materials
- prerequisite structures or roads

### Districts

Need durable records for:

- `districtId`
- type: `core`, `storage`, `agriculture`, `workshop`, `residential`, `defense`
- center point
- radius or polygon bounds
- adjacency to roads and storage
- current occupancy and expansion capacity

### Roads

Need durable records for:

- road segment endpoints or waypoints
- width class: path, street, main spine
- status and completion percentage
- protected corridor bounds so buildings do not intrude later

### Storage

Need durable records for:

- known containers and positions
- role: overflow, bulk blocks, food, tools, player reserve
- coarse inventory summaries from deposit observations
- nearest district and path access

### Structures

Need durable records for:

- structure template name
- footprint and height
- material class
- entrance direction
- association to site and district
- build stage and missing materials

### Recommended State File Targets

Under `~/.config/minecraft-cli/runtime/autonomy/` add files such as:

- `world/sites.json`
- `world/districts.json`
- `world/roads.json`
- `world/structures.json`
- `world/storage.json`
- `goals/build-queue.json`

These should complement `state/snapshot.json` and `events/events.jsonl`, not replace them.

## How Player-First Interrupts Affect Planning

Town planning must be preemptible.

### Interrupt Classes

- `critical`: player threatened, bot threatened, low health, starvation, night without safe route
- `high`: player request, player moved far, inventory overload with valuable items, hostile detection near core
- `normal`: build queue advancement, scouting, road extension, structure placement

### Planning Rules

- Any `critical` interrupt immediately suspends build execution and records the current plan step as resumable.
- Any `high` interrupt can pause a structure or road task unless the bot is already in a dangerous partially-complete action such as exposed digging at night.
- Build tasks should be chunked into resumable units such as `flatten pad`, `place foundation`, `place walls`, `place roof`, `place utility`.
- Settlement growth should only start when escort/support obligations are green for a configured stability window.
- When the player returns or asks for help, the planner should prefer tasks near the player and near the current town core.

### Resume Behavior

On returning from an interrupt, the planner should:

- re-validate the site
- re-check material sufficiency
- either resume the exact next build chunk or demote the structure back to `planned`

## Suggested Deterministic Planning Primitives

These are the minimal primitives needed before larger structure libraries:

- `choose_district_center`
- `reserve_site`
- `score_candidate_sites`
- `reserve_road_corridor`
- `plan_road_segment`
- `queue_structure`
- `advance_build_queue`
- `mark_structure_complete`
- `record_storage_node`
- `classify_structure_role`
- `find_expansion_ring`
- `resume_interrupted_build`

These should stay deterministic and data-driven. AI can later suggest priorities, but these primitives should own actual site choice and build ordering.

## First Implementation Sequence

### Phase 1: Settlement State Skeleton

- Extend runtime state types for sites, districts, roads, storage summaries, and structure queue entries.
- Add runtime store read/write helpers for planning state files.
- Seed a single `core` district from `base.anchor` once camp prerequisites are met.

### Phase 2: Planning Logic Above Base Expansion

- Extend `firstNightPlan.ts` or split into a broader settlement progression planner.
- Add progression stages beyond `base-expansion`.
- Choose one deterministic next task from build queue, road queue, or site reservation queue.

### Phase 3: Site Reservation And Road Spine

- Implement candidate pad generation around the base.
- Reserve the first road spine and first storage/workshop/farm pads.
- Prevent `choose_build_site` from picking arbitrary offsets once planning state exists.

### Phase 4: Structure Queue And Chunked Builds

- Introduce structure templates with footprint metadata only at first.
- Convert structure work into resumable chunks.
- Start with three deterministic structure families:
  - storage shed
  - workshop hut
  - farm plot

### Phase 5: CLI Visibility

- Add read-only inspection commands for sites, districts, roads, and build queue.
- Make it possible to explain why the planner chose the next build target.

### Phase 6: Sparse AI Supervisor

- Only after deterministic planning is stable, let `piPlanner` suggest:
  - district priority changes
  - when to expand outward
  - which queued project should come next

## Concrete File Targets Likely Involved

- `autonomy/src/types.ts`
  - add settlement planning state types and planner-phase enums
- `autonomy/src/defaults.ts`
  - seed default planning goal/priorities and empty planning state
- `autonomy/src/state/runtimeStore.ts`
  - add read/write helpers for sites, districts, roads, structures, storage, and build queue
- `autonomy/src/lib/runtimePaths.ts`
  - add paths for new planning state files
- `autonomy/src/engine/firstNightPlan.ts`
  - extend into settlement progression or call a new settlement planner
- `autonomy/src/engine/autonomy.ts`
  - add interrupt-aware progression gating and deterministic next planning action
- `autonomy/src/skills.ts`
  - add planning primitives like reserve site, plan road, resume build, and queue structure
- `autonomy/src/harness/liveHarness.ts`
  - support additional build/place observations needed for roads, utilities, and structures
- `minecraft-cli/src/bot-daemon.js`
  - add low-level structure/road placement operations and chunked build helpers
- `minecraft-cli/src/cli.js`
  - later add inspection commands for planner state

## Questions

No blocking questions right now. The current direction is implementable with the repo as-is.

## Recommended First Patch Set

1. Add settlement planning state types plus file paths for `sites`, `districts`, `roads`, `structures`, `storage`, and `build-queue`.
2. Extend the deterministic planner so `base-expansion` becomes a real progression ladder: `camp`, `homestead`, `village-core`, `town`.
3. Replace the current fixed `choose_build_site` offset with deterministic candidate-site scoring around `base.anchor`.
4. Add one persistent `core` district and one planned road spine from shelter to storage.
5. Add one new read-only CLI surface to inspect planner state before adding more build behaviors.
