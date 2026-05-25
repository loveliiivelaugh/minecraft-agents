import { distance } from "../lib/coords.ts";
import type { GoalState, Mode, RuntimeSnapshot, SkillName, Vec3 } from "../types.ts";

type DeterministicDecision = {
  missionPhase: GoalState["missionPhase"];
  mode: Mode;
  skill: SkillName | null;
  subgoals: string[];
  completedChecklist: string[];
};

function inventoryCount(snapshot: RuntimeSnapshot, ...names: string[]): number {
  const wanted = new Set(names);
  return snapshot.bot.inventory
    .filter((item) => wanted.has(item.name))
    .reduce((sum, item) => sum + item.count, 0);
}

function hasTool(snapshot: RuntimeSnapshot, tool: string): boolean {
  return snapshot.bot.toolAvailability.includes(tool);
}

function hasAllTools(snapshot: RuntimeSnapshot, tools: string[]): boolean {
  return tools.every((tool) => hasTool(snapshot, tool));
}

function hasInventory(snapshot: RuntimeSnapshot, name: string, count: number): boolean {
  return inventoryCount(snapshot, name) >= count;
}

function hasNearbyResource(snapshot: RuntimeSnapshot, resource: string): boolean {
  return snapshot.world.nearbyResources.includes(resource);
}

function hasNearbyPassive(snapshot: RuntimeSnapshot, entity: string): boolean {
  return snapshot.world.nearbyPassives.includes(entity);
}

function hasBaseStructure(snapshot: RuntimeSnapshot, structure: "chest" | "craftingTable" | "bed"): boolean {
  if (structure === "chest") {
    return Boolean(snapshot.world.base.chest) || snapshot.world.nearbyStructures.includes("chest");
  }
  if (structure === "craftingTable") {
    return Boolean(snapshot.world.base.craftingTable) || snapshot.world.nearbyStructures.includes("craftingTable");
  }
  return Boolean(snapshot.world.base.bed) || snapshot.world.nearbyStructures.includes("bed");
}

function buildChecklist(snapshot: RuntimeSnapshot): string[] {
  const woodCount = inventoryCount(snapshot, "oak_log", "oak_planks");
  const stoneCount = inventoryCount(snapshot, "cobblestone");
  const foodCount = inventoryCount(
    snapshot,
    "bread",
    "cooked_beef",
    "cooked_porkchop",
    "cooked_chicken",
    "baked_potato",
    "carrot",
    "apple",
    "sweet_berries"
  );

  return [
    snapshot.world.base.anchor ? "base anchor marked near player" : null,
    hasNearbyResource(snapshot, "water") ? "water source identified near shelter site" : null,
    snapshot.world.base.siteValidated ? "starter shelter site chosen 5-10 blocks from water" : null,
    woodCount >= 12 ? "wood stock gathered for first-night setup" : null,
    hasBaseStructure(snapshot, "craftingTable") ? "crafting table established" : null,
    hasBaseStructure(snapshot, "chest") ? "chest established at shelter" : null,
    hasAllTools(snapshot, ["wooden_pickaxe", "wooden_axe", "wooden_shovel"]) ? "wood tools crafted" : null,
    stoneCount >= 16 ? "stone stock gathered" : null,
    hasAllTools(snapshot, ["stone_pickaxe", "stone_axe", "stone_shovel"]) ? "stone tools crafted" : null,
    snapshot.world.lastSafeShelter ? "safe first-night shelter completed" : null,
    snapshot.world.base.furnace ? "starter furnace established" : null,
    foodCount >= 2 || snapshot.bot.hunger >= 18 ? "food stability established" : null,
    hasNearbyPassive(snapshot, "sheep") || hasBaseStructure(snapshot, "bed") ? "wool source identified" : null
  ].filter(Boolean) as string[];
}

function expansionSubgoals(snapshot: RuntimeSnapshot): string[] {
  const hasChest = hasBaseStructure(snapshot, "chest");
  return [
    "keep the player safe while gathering beyond the shelter",
    hasChest ? "store new materials at the shelter chest before roaming too far" : "establish chest storage at the shelter",
    "expand the shelter into a small starter base and then a town"
  ];
}

function anchorOrBot(snapshot: RuntimeSnapshot): Vec3 | null {
  return snapshot.world.base.anchor ?? snapshot.players[0]?.position ?? snapshot.bot.position ?? null;
}

function primaryPlayer(snapshot: RuntimeSnapshot) {
  return snapshot.players[0] ?? null;
}

export function chooseDeterministicDecision(snapshot: RuntimeSnapshot): DeterministicDecision | null {
  const completedChecklist = buildChecklist(snapshot);
  const woodCount = inventoryCount(snapshot, "oak_log", "oak_planks");
  const stoneCount = inventoryCount(snapshot, "cobblestone");
  const hasCraftingTable = hasBaseStructure(snapshot, "craftingTable");
  const hasChest = hasBaseStructure(snapshot, "chest");
  const woodToolsReady = hasAllTools(snapshot, ["wooden_pickaxe", "wooden_axe", "wooden_shovel"]);
  const stoneToolsReady = hasAllTools(snapshot, ["stone_pickaxe", "stone_axe", "stone_shovel"]);
  const woolSourceReady = hasNearbyPassive(snapshot, "sheep") || hasBaseStructure(snapshot, "bed");
  const stockedFood = inventoryCount(
    snapshot,
    "bread",
    "cooked_beef",
    "cooked_porkchop",
    "cooked_chicken",
    "baked_potato",
    "carrot",
    "apple",
    "sweet_berries"
  );
  const readyForExpansion =
    Boolean(snapshot.world.lastSafeShelter) &&
    Boolean(snapshot.world.base.anchor) &&
    snapshot.world.base.siteValidated &&
    woodToolsReady &&
    stoneToolsReady &&
    hasBaseStructure(snapshot, "bed") &&
    Boolean(snapshot.world.base.furnace);
  const trackedPlayer = primaryPlayer(snapshot);

  if (readyForExpansion) {
    const carriedItems = snapshot.bot.inventory.reduce((sum, item) => sum + item.count, 0);
    const distanceFromBase =
      snapshot.world.base.anchor && snapshot.bot.position ? distance(snapshot.bot.position, snapshot.world.base.anchor) : 0;
    if (distanceFromBase >= 14) {
      return {
        missionPhase: "base-expansion",
        mode: "return",
        skill: "return_to_base",
        subgoals: ["return to the starter base before ranging farther", "keep the player and gathered materials tied to the shelter loop"],
        completedChecklist
      };
    }
    if (snapshot.world.base.chest && carriedItems >= 12) {
      return {
        missionPhase: "base-expansion",
        mode: "deposit",
        skill: "deposit_items",
        subgoals: ["store gathered resources in the starter chest", "keep the shelter stocked before the next supply run"],
        completedChecklist
      };
    }
    if (stockedFood < 2 && hasNearbyResource(snapshot, "sweet_berry_bush")) {
      return {
        missionPhase: "base-expansion",
        mode: "recover",
        skill: "gather_food",
        subgoals: ["top up food stores at the base", "keep the starter base ready for repeated gather-return cycles"],
        completedChecklist
      };
    }
    return {
      missionPhase: "base-expansion",
      mode: "explore",
      skill: "patrol_local_area",
      subgoals: expansionSubgoals(snapshot),
      completedChecklist
    };
  }

  const anchor = anchorOrBot(snapshot);
  if (!snapshot.world.base.anchor && anchor) {
    return {
      missionPhase: "first-night",
      mode: "escort",
      skill: "mark_base",
      subgoals: [
        "claim a shelter anchor close enough to protect the player",
        "keep the player within quick retreat distance"
      ],
      completedChecklist
    };
  }

  if (trackedPlayer?.online && !trackedPlayer.visible) {
    return {
      missionPhase: "first-night",
      mode: "escort",
      skill: "find_main_player",
      subgoals: [
        "reacquire the main player before fixing the starter base location",
        "move through a short search pattern around the player's last known position"
      ],
      completedChecklist
    };
  }

  if (!hasNearbyResource(snapshot, "water")) {
    return {
      missionPhase: "first-night",
      mode: "explore",
      skill: "patrol_local_area",
      subgoals: [
        "locate water before committing to the first shelter",
        "stay close enough to escort the player back to the base anchor"
      ],
      completedChecklist
    };
  }

  if (!snapshot.world.base.siteValidated) {
    return {
      missionPhase: "first-night",
      mode: "build",
      skill: "choose_build_site",
      subgoals: [
        "choose a starter shelter site 5-10 blocks from water",
        "keep the shelter close enough to the player for fast retreat"
      ],
      completedChecklist
    };
  }

  if (woodCount < 12) {
    return {
      missionPhase: "first-night",
      mode: "gather",
      skill: "gather_wood",
      subgoals: [
        "find and cut nearby trees",
        "collect enough wood for shelter walls, roof, crafting table, chest, and starter tools"
      ],
      completedChecklist
    };
  }

  if (!hasCraftingTable || !hasChest || !woodToolsReady) {
    return {
      missionPhase: "first-night",
      mode: "build",
      skill: "craft_basic_tools",
      subgoals: [
        "set up the crafting table and chest at the shelter anchor",
        "craft the wooden starter tools needed to unlock stone"
      ],
      completedChecklist
    };
  }

  if (stoneCount < 16) {
    return {
      missionPhase: "first-night",
      mode: "gather",
      skill: "gather_stone",
      subgoals: [
        "mine stone near the shelter site",
        "bring back enough cobblestone for upgraded tools and base upgrades"
      ],
      completedChecklist
    };
  }

  if (!stoneToolsReady) {
    return {
      missionPhase: "first-night",
      mode: "build",
      skill: "craft_basic_tools",
      subgoals: [
        "upgrade from wood to stone tools",
        "make the shelter ready for longer gathering trips"
      ],
      completedChecklist
    };
  }

  if (!snapshot.world.lastSafeShelter) {
    return {
      missionPhase: "first-night",
      mode: "build",
      skill: "build_basic_shelter",
      subgoals: [
        "finish the first-night dugout and roofed shelter",
        "leave the player with a safe retreat point before dark"
      ],
      completedChecklist
    };
  }

  if (!snapshot.world.base.furnace || (stockedFood < 2 && hasNearbyResource(snapshot, "sweet_berry_bush"))) {
    return {
      missionPhase: "first-night",
      mode: "build",
      skill: "prepare_starter_utilities",
      subgoals: [
        "place the furnace and stabilize the starter shelter utilities",
        "make sure food and shelter essentials are stocked before free exploration"
      ],
      completedChecklist
    };
  }

  if (!hasBaseStructure(snapshot, "bed") && hasInventory(snapshot, "white_wool", 3)) {
    return {
      missionPhase: "first-night",
      mode: "build",
      skill: "prepare_bed",
      subgoals: [
        "craft and place a bed inside the shelter",
        "make the shelter safe enough to skip the next night"
      ],
      completedChecklist
    };
  }

  if (!hasBaseStructure(snapshot, "bed") && hasNearbyPassive(snapshot, "sheep")) {
    return {
      missionPhase: "first-night",
      mode: "gather",
      skill: "gather_wool",
      subgoals: [
        "collect wool from nearby sheep",
        "turn the shelter into a true overnight base with beds"
      ],
      completedChecklist
    };
  }

  if (!woolSourceReady) {
    return {
      missionPhase: "first-night",
      mode: "explore",
      skill: "patrol_local_area",
      subgoals: [
        "find sheep to prepare for beds",
        "stay within a short escort path back to the shelter"
      ],
      completedChecklist
    };
  }

  return {
    missionPhase: "base-expansion",
    mode: "explore",
    skill: "patrol_local_area",
    subgoals: expansionSubgoals(snapshot),
    completedChecklist
  };
}
