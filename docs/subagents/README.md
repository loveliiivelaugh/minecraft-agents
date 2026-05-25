# Minecraft Subagent Orchestration

This folder holds the parallel workstream briefs for moving the local Paper
survival bot from a manual/tick-driven prototype toward a 24/7 companion that:

- protects and assists the main player first
- keeps itself alive and useful when the player is safe
- gathers, stores, and organizes resources continuously
- grows a settlement with layout freedom inside explicit constraints
- uses generative planning sparingly and safely

## User intent

The current target is a local Paper survival server with one main companion bot.
Remote or multi-bot operation can come later, but the near-term system should be
shaped so those upgrades are additive instead of disruptive.

Priority order:

1. protect the player from immediate danger
2. assist the player with gathering, escorting, storage, and return-to-base work
3. maintain the bot's own safety, food, tools, and recoverability
4. push civilization-building forward when the player is safe
5. preserve enough memory and history to make long-running behavior coherent

## Workstreams

- `runtime-24x7.md`
  - Owns continuous execution, daemon loop, reconnects, watchdogs, and safe stop
    conditions.
- `live-skills.md`
  - Owns the deterministic action layer that makes the bot survivable and useful
    in a real world.
- `town-planner.md`
  - Owns settlement progression, zoning constraints, and structure sequencing.
- `memory-history.md`
  - Owns append-only history, recall, reporting, and the path toward richer
    memory systems later.
- `cli-operator.md`
  - Owns the thin local control plane and operator visibility.
- `ai-planner.md`
  - Owns sparse high-value planning, validation, budgeting, and safe fallbacks.

## Integration principles

- Keep the house-style CLI as the operator-first entrypoint.
- Keep the deterministic loop in charge of execution.
- Treat AI planning as advisory and rate-limited.
- Prefer additive extensions over broad rewrites.
- Keep memory local and inspectable for now.
- Design every new loop with explicit interrupt paths for player protection.

## Near-term milestone

The first real milestone is not "a smarter planner." It is:

1. a continuously running autonomy worker
2. a reliable survival/economy loop
3. durable resource/build/player history
4. a first settlement queue that can resume after restarts

## Immediate execution order

1. Runtime + Live Skills
2. Memory + CLI
3. Town Planner
4. Sparse AI Planner

That order keeps us from over-designing planning before the bot can reliably
stay online, observe the world, and complete basic loops.
