import { defaultConfig } from "../defaults.ts";
import { chooseInspiredExpansionDecision } from "./inspirationPlan.ts";
import { chooseDeterministicDecision } from "./firstNightPlan.ts";
import { makeEvent } from "../events.ts";
import { executeSkill } from "../skills.ts";
import { RuntimeStore } from "../state/runtimeStore.ts";
import type { MinecraftHarness } from "../harness/harness.ts";
import type { PlannerHarness } from "../planner/planner.ts";
import type { InventoryItem, Mode, PlannerDecision, RuntimeSnapshot, SkillName, Vec3 } from "../types.ts";

type UrgentDecision = {
  mode: Mode;
  skill: SkillName;
};

function safeRetreatAnchor(snapshot: RuntimeSnapshot): Vec3 | null {
  return snapshot.world.lastSafeShelter ?? snapshot.world.base.bed ?? null;
}

function countCarriedItems(inventory: InventoryItem[]): number {
  return inventory.reduce((sum, item) => sum + item.count, 0);
}

function selectUrgentDecision(snapshot: RuntimeSnapshot): UrgentDecision | null {
  const highestPlayerThreat = snapshot.players.reduce((max, player) => Math.max(max, player.threatProximity), 0);
  const hostilePressure = Math.max(
    snapshot.world.nearbyHostiles.length,
    snapshot.bot.hostileThreatLevel,
    highestPlayerThreat
  );
  const retreatAnchor = safeRetreatAnchor(snapshot);
  const carryingLoad = countCarriedItems(snapshot.bot.inventory);
  const shouldRecover =
    snapshot.bot.health <= 8 ||
    snapshot.bot.hunger <= 6 ||
    (hostilePressure >= 2 && retreatAnchor !== null && (snapshot.bot.health <= 12 || snapshot.bot.hunger <= 10));

  if (shouldRecover) {
    return {
      mode: "recover",
      skill: "recover_safely"
    };
  }

  if (hostilePressure > 0) {
    return {
      mode:
        retreatAnchor && (hostilePressure >= 3 || carryingLoad >= 12) && highestPlayerThreat === 0
          ? "return"
          : "defend",
      skill: "avoid_hostiles"
    };
  }

  return null;
}

function pickMode(snapshot: RuntimeSnapshot): Mode {
  if (snapshot.bot.health <= 8 || snapshot.bot.hunger <= 6) {
    return "recover";
  }
  if (snapshot.world.nearbyHostiles.length > 0 || snapshot.bot.hostileThreatLevel >= 7) {
    return "defend";
  }
  const highValueLoad = snapshot.bot.inventory.reduce((sum, item) => sum + item.count, 0);
  if (highValueLoad >= 12 && snapshot.world.base.anchor) {
    return "deposit";
  }
  if (snapshot.world.timeOfDay === "night" && !snapshot.world.lastSafeShelter) {
    return "build";
  }
  if (!snapshot.world.base.anchor) {
    return "escort";
  }
  const buildWoodCount = snapshot.bot.inventory
    .filter((item) => item.name === "oak_log" || item.name.endsWith("_planks"))
    .reduce((sum, item) => sum + item.count, 0);
  if (buildWoodCount < 9) {
    return "gather";
  }
  if (!snapshot.world.lastSafeShelter) {
    return "build";
  }
  return "idle-safe";
}

function defaultSkillForMode(mode: Mode): SkillName | null {
  switch (mode) {
    case "escort":
      return "follow_player";
    case "gather":
      return "gather_wood";
    case "build":
      return "build_basic_shelter";
    case "plan":
      return "report_status";
    case "deposit":
      return "deposit_items";
    case "recover":
      return "recover_safely";
    case "defend":
      return "avoid_hostiles";
    case "return":
      return "return_to_base";
    case "explore":
      return "patrol_local_area";
    case "idle-safe":
      return "patrol_local_area";
    default:
      return null;
  }
}

function findPlayer(snapshot: RuntimeSnapshot, username: string) {
  return snapshot.players.find((player) => player.username === username) ?? null;
}

export class AutonomyEngine {
  constructor(
    private readonly store: RuntimeStore,
    private readonly harness: MinecraftHarness,
    private readonly planner: PlannerHarness | null
  ) {}

  async tick(usePlanner = false): Promise<{ mode: Mode; summary: string; skill: SkillName | null }> {
    const config = await this.store.readConfig().catch(() => structuredClone(defaultConfig));
    const snapshot = await this.store.readSnapshot();
    const observation = await this.harness.observe();
    const { mainPlayer: _mainPlayer, ...observableSnapshot } = observation;
    const nextSnapshot = {
      ...snapshot,
      ...observableSnapshot
    };

    const deterministicDecision = chooseDeterministicDecision(nextSnapshot);
    const reactiveMode = pickMode(nextSnapshot);
    const urgentDecision = selectUrgentDecision(nextSnapshot);
    const selectedMode = urgentDecision?.mode ?? deterministicDecision?.mode ?? reactiveMode;
    nextSnapshot.goal.currentMode = selectedMode;
    if (deterministicDecision) {
      nextSnapshot.goal.missionPhase = deterministicDecision.missionPhase;
      nextSnapshot.goal.subgoals = deterministicDecision.subgoals;
      nextSnapshot.goal.completedChecklist = deterministicDecision.completedChecklist;
    }

    const previousMainPlayer = findPlayer(snapshot, config.mainPlayer);
    const observedMainPlayer = findPlayer(nextSnapshot, config.mainPlayer);

    if (observedMainPlayer?.online && !previousMainPlayer?.online) {
      await this.store.appendEvent(
        makeEvent("player_joined", {
          username: config.mainPlayer,
          visible: observedMainPlayer.visible ?? false,
          position: observedMainPlayer.position
        })
      );
    }

    if (observedMainPlayer?.visible && !previousMainPlayer?.visible) {
      await this.store.appendEvent(
        makeEvent("player_visible", {
          username: config.mainPlayer,
          position: observedMainPlayer.position
        })
      );
    }

    if (!observedMainPlayer?.online && previousMainPlayer?.online) {
      await this.store.appendEvent(
        makeEvent("player_left", {
          username: config.mainPlayer,
          lastKnownPosition: previousMainPlayer.position
        })
      );
    }

    const inspiredDecision = chooseInspiredExpansionDecision(nextSnapshot);
    if (inspiredDecision && !urgentDecision) {
      nextSnapshot.goal.currentMode = "plan";
      nextSnapshot.goal.subgoals = inspiredDecision.subgoals;
    }

    let plannerDecision: PlannerDecision | null = null;
    if (
      usePlanner &&
      this.planner &&
      config.modelBackend === "pi" &&
      !urgentDecision &&
      deterministicDecision?.missionPhase !== "first-night" &&
      !inspiredDecision
    ) {
      plannerDecision = await this.planner.plan(nextSnapshot);
    }

    const skill =
      urgentDecision?.skill ??
      inspiredDecision?.skill ??
      deterministicDecision?.skill ??
      plannerDecision?.nextSkill ??
      defaultSkillForMode(plannerDecision?.recommendedMode ?? selectedMode);
    let summary = `Mode ${selectedMode} selected with no action.`;

    if (plannerDecision?.recommendedMode) {
      nextSnapshot.goal.currentMode = plannerDecision.recommendedMode;
      nextSnapshot.goal.subgoals = plannerDecision.subgoals;
      await this.store.appendEvent(
        makeEvent("planner_note", {
          planner: this.planner?.name ?? "none",
          reasoning: plannerDecision.reasoning,
          nextSkill: plannerDecision.nextSkill
        })
      );
    }

    if (skill) {
      const result = await executeSkill(skill, {
        harness: this.harness,
        snapshot: nextSnapshot,
        mainPlayer: config.mainPlayer,
        config
      });
      summary = result.summary;
      if (result.events) {
        for (const event of result.events) {
          await this.store.appendEvent(event);
        }
      }
    }

    const { mainPlayer: _ignoredMainPlayer, ...refreshedSnapshot } = await this.harness.observe();

    await this.store.appendEvent(
      makeEvent("mode_changed", {
        mode: refreshedSnapshot.goal.currentMode,
        skill
      })
    );

    refreshedSnapshot.bot.toolAvailability = nextSnapshot.bot.toolAvailability;
    refreshedSnapshot.bot.inventory = nextSnapshot.bot.inventory;
    refreshedSnapshot.world.base = nextSnapshot.world.base;
    refreshedSnapshot.world.lastSafeShelter = nextSnapshot.world.lastSafeShelter;
    refreshedSnapshot.inspiration = nextSnapshot.inspiration;
    refreshedSnapshot.goal.currentMode = nextSnapshot.goal.currentMode;
    refreshedSnapshot.goal.missionPhase = nextSnapshot.goal.missionPhase;
    refreshedSnapshot.goal.completedChecklist = nextSnapshot.goal.completedChecklist;
    refreshedSnapshot.goal.activeGoal = nextSnapshot.goal.activeGoal;
    refreshedSnapshot.goal.subgoals = nextSnapshot.goal.subgoals;
    refreshedSnapshot.goal.priorities = nextSnapshot.goal.priorities;
    refreshedSnapshot.goal.cooldowns = nextSnapshot.goal.cooldowns;
    refreshedSnapshot.goal.explicitDirectives = nextSnapshot.goal.explicitDirectives;
    await this.store.writeSnapshot(refreshedSnapshot);

    const autonomyState = await this.store.readAutonomyState();
    autonomyState.lastDecisionAt = new Date().toISOString();
    autonomyState.lastSummary = summary;
    if (plannerDecision) {
      autonomyState.lastPlannerAt = new Date().toISOString();
    }
    await this.store.writeAutonomyState(autonomyState);

    return {
      mode: nextSnapshot.goal.currentMode,
      summary,
      skill
    };
  }
}
