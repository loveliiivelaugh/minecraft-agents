import type { AutonomyEngine } from "./engine/autonomy.ts";
import { RuntimeStore } from "./state/runtimeStore.ts";
import type { Mode, SkillName } from "./types.ts";

export type StarterBaseBootstrapResult = {
  completed: boolean;
  ticks: number;
  missionPhase: "first-night" | "base-expansion";
  lastSkill: SkillName | null;
  lastMode: Mode | null;
  lastSummary: string | null;
  reason: "starter-base-complete" | "max-ticks-reached" | "stalled";
};

type StarterBaseBootstrapOptions = {
  maxTicks?: number;
  maxIdleSteps?: number;
};

export async function bootstrapStarterBase(
  store: RuntimeStore,
  engine: AutonomyEngine,
  options: StarterBaseBootstrapOptions = {}
): Promise<StarterBaseBootstrapResult> {
  const maxTicks = options.maxTicks ?? 32;
  const maxIdleSteps = options.maxIdleSteps ?? 4;
  let ticks = 0;
  let idleSteps = 0;
  let lastSkill: SkillName | null = null;
  let lastMode: Mode | null = null;
  let lastSummary: string | null = null;

  for (; ticks < maxTicks; ticks += 1) {
    const before = await store.readSnapshot();
    if (before.goal.missionPhase === "base-expansion") {
      return {
        completed: true,
        ticks,
        missionPhase: before.goal.missionPhase,
        lastSkill,
        lastMode,
        lastSummary,
        reason: "starter-base-complete"
      };
    }

    const result = await engine.tick(false);
    lastSkill = result.skill;
    lastMode = result.mode;
    lastSummary = result.summary;

    const after = await store.readSnapshot();
    if (after.goal.missionPhase === "base-expansion") {
      return {
        completed: true,
        ticks: ticks + 1,
        missionPhase: after.goal.missionPhase,
        lastSkill,
        lastMode,
        lastSummary,
        reason: "starter-base-complete"
      };
    }

    const progressSignature = JSON.stringify({
      botPosition: after.bot.position,
      mode: after.goal.currentMode,
      phase: after.goal.missionPhase,
      checklist: after.goal.completedChecklist,
      anchor: after.world.base.anchor,
      siteValidated: after.world.base.siteValidated,
      shelter: after.world.lastSafeShelter,
      bed: after.world.base.bed,
      furnace: after.world.base.furnace,
      tools: after.bot.toolAvailability,
      inventory: after.bot.inventory
        .filter((item) =>
          [
            "oak_log",
            "oak_planks",
            "cobblestone",
            "white_wool",
            "white_bed",
            "crafting_table",
            "chest",
            "furnace"
          ].includes(item.name)
        )
        .sort((left, right) => left.name.localeCompare(right.name))
    });
    const previousSignature = JSON.stringify({
      botPosition: before.bot.position,
      mode: before.goal.currentMode,
      phase: before.goal.missionPhase,
      checklist: before.goal.completedChecklist,
      anchor: before.world.base.anchor,
      siteValidated: before.world.base.siteValidated,
      shelter: before.world.lastSafeShelter,
      bed: before.world.base.bed,
      furnace: before.world.base.furnace,
      tools: before.bot.toolAvailability,
      inventory: before.bot.inventory
        .filter((item) =>
          [
            "oak_log",
            "oak_planks",
            "cobblestone",
            "white_wool",
            "white_bed",
            "crafting_table",
            "chest",
            "furnace"
          ].includes(item.name)
        )
        .sort((left, right) => left.name.localeCompare(right.name))
    });

    idleSteps = progressSignature === previousSignature ? idleSteps + 1 : 0;
    if (idleSteps >= maxIdleSteps) {
      return {
        completed: false,
        ticks: ticks + 1,
        missionPhase: after.goal.missionPhase,
        lastSkill,
        lastMode,
        lastSummary,
        reason: "stalled"
      };
    }
  }

  const snapshot = await store.readSnapshot();
  return {
    completed: false,
    ticks,
    missionPhase: snapshot.goal.missionPhase,
    lastSkill,
    lastMode,
    lastSummary,
    reason: "max-ticks-reached"
  };
}
