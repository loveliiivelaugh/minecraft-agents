import { defaultSnapshot } from "../defaults.ts";
import { distance, offset } from "../lib/coords.ts";
import { readJsonFile } from "../lib/json.ts";
import { getLiveBotStatePath } from "../lib/runtimePaths.ts";
import type { HarnessAction, HarnessObservation, InventoryItem, RuntimeSnapshot } from "../types.ts";
import { RuntimeStore } from "../state/runtimeStore.ts";
import { makeEvent } from "../events.ts";
import type { MinecraftHarness } from "./harness.ts";

function upsertInventory(items: InventoryItem[], name: string, count: number, value?: InventoryItem["value"]): InventoryItem[] {
  const next = structuredClone(items);
  const existing = next.find((item) => item.name === name);
  if (existing) {
    existing.count += count;
  } else {
    next.push({ name, count, value });
  }
  return next;
}

function removeInventory(items: InventoryItem[], names: string[]): InventoryItem[] {
  return items.filter((item) => !names.includes(item.name));
}

function decrementInventory(items: InventoryItem[], name: string, count: number): InventoryItem[] {
  const next = structuredClone(items);
  const existing = next.find((item) => item.name === name);
  if (!existing) {
    return next;
  }
  existing.count -= count;
  return next.filter((item) => item.count > 0);
}

function inventoryCount(items: InventoryItem[], name: string): number {
  return items.filter((item) => item.name === name).reduce((sum, item) => sum + item.count, 0);
}

const foodRecovery = new Map<string, number>([
  ["bread", 5],
  ["cooked_beef", 8],
  ["cooked_porkchop", 8],
  ["cooked_chicken", 6],
  ["baked_potato", 5],
  ["carrot", 3],
  ["apple", 4],
  ["sweet_berries", 2]
]);

function syncToolAvailability(snapshot: RuntimeSnapshot): void {
  snapshot.bot.toolAvailability = snapshot.bot.inventory
    .map((item) => item.name)
    .filter((name) => name.includes("pickaxe") || name.includes("axe") || name.includes("shovel") || name.includes("sword"));
}

function craftMockItem(snapshot: RuntimeSnapshot, item: string, count: number): void {
  const recipes: Record<string, { inputs: Record<string, number>; output: number; value?: InventoryItem["value"] }> = {
    oak_planks: { inputs: { oak_log: 1 }, output: 4, value: "medium" },
    stick: { inputs: { oak_planks: 2 }, output: 4, value: "low" },
    crafting_table: { inputs: { oak_planks: 4 }, output: 1, value: "medium" },
    chest: { inputs: { oak_planks: 8 }, output: 1, value: "medium" },
    furnace: { inputs: { cobblestone: 8 }, output: 1, value: "medium" },
    wooden_pickaxe: { inputs: { oak_planks: 3, stick: 2 }, output: 1, value: "medium" },
    wooden_axe: { inputs: { oak_planks: 3, stick: 2 }, output: 1, value: "medium" },
    wooden_shovel: { inputs: { oak_planks: 1, stick: 2 }, output: 1, value: "medium" },
    stone_pickaxe: { inputs: { cobblestone: 3, stick: 2 }, output: 1, value: "medium" },
    stone_axe: { inputs: { cobblestone: 3, stick: 2 }, output: 1, value: "medium" },
    stone_shovel: { inputs: { cobblestone: 1, stick: 2 }, output: 1, value: "medium" },
    white_bed: { inputs: { white_wool: 3, oak_planks: 3 }, output: 1, value: "high" }
  };

  const recipe = recipes[item];
  if (!recipe) {
    snapshot.bot.inventory = upsertInventory(snapshot.bot.inventory, item, count, "low");
    syncToolAvailability(snapshot);
    return;
  }

  for (let i = 0; i < count; i += 1) {
    for (const [input, inputCount] of Object.entries(recipe.inputs)) {
      snapshot.bot.inventory = decrementInventory(snapshot.bot.inventory, input, inputCount);
    }
    snapshot.bot.inventory = upsertInventory(snapshot.bot.inventory, item, recipe.output, recipe.value);
  }
  syncToolAvailability(snapshot);
}

export class MockMinecraftHarness implements MinecraftHarness {
  readonly name = "mock";

  constructor(private readonly store: RuntimeStore) {}

  async observe(): Promise<HarnessObservation> {
    const snapshot = await this.store.readSnapshot();
    const config = await this.store.readConfig();
    const liveBotState = await readJsonFile<Record<string, unknown> | null>(
      getLiveBotStatePath(this.store.env),
      null
    );
    const livePlayers = Array.isArray(liveBotState?.players)
      ? (liveBotState.players as string[])
      : [];
    const hasLivePlayerSignal = Array.isArray(liveBotState?.players);
    const livePosition =
      liveBotState?.position && typeof liveBotState.position === "object"
        ? (liveBotState.position as { x: number; y: number; z: number })
        : null;

    const merged = structuredClone(snapshot);
    const observedAt = new Date().toISOString();
    if (livePosition) {
      merged.bot.position = livePosition;
    }
    if (typeof liveBotState?.health === "number") {
      merged.bot.health = liveBotState.health;
    }
    if (typeof liveBotState?.food === "number") {
      merged.bot.hunger = liveBotState.food;
    }
    if (liveBotState?.currentAction && typeof liveBotState.currentAction === "object") {
      merged.bot.currentAction = JSON.stringify(liveBotState.currentAction);
    }
    const existingPlayers = new Map(snapshot.players.map((player) => [player.username, player]));
    const observedUsernames = livePlayers.filter((username) => username !== "codex-bot");
    const usernames = new Set<string>([...existingPlayers.keys(), ...observedUsernames, config.mainPlayer]);

    merged.players = Array.from(usernames)
      .map((username) => {
        const existing = existingPlayers.get(username);
        const online = hasLivePlayerSignal ? observedUsernames.includes(username) : (existing?.online ?? username === config.mainPlayer);
        const visible = hasLivePlayerSignal ? online : (existing?.visible ?? username === config.mainPlayer);
        const fallbackPosition =
          existing?.position ??
          (username === config.mainPlayer ? offset(merged.bot.position, 8, 0, 3) : merged.bot.position);
        const position = fallbackPosition;
        return {
          username,
          position,
          distanceFromBot: distance(position, merged.bot.position),
          online,
          visible,
          lastSeenAt: visible ? observedAt : (existing?.lastSeenAt ?? null),
          lastJoinedAt: online && !existing?.online ? observedAt : (existing?.lastJoinedAt ?? null),
          lastLeftAt: !online && existing?.online ? observedAt : (existing?.lastLeftAt ?? null),
          health: existing?.health ?? null,
          heading: existing?.heading ?? null,
          threatProximity: existing?.threatProximity ?? 0,
          recentChat: existing?.recentChat ?? [],
          recentRequests: existing?.recentRequests ?? []
        };
      })
      .sort((left, right) => Number(right.username === config.mainPlayer) - Number(left.username === config.mainPlayer));

    return {
      ...merged,
      mainPlayer: config.mainPlayer
    };
  }

  async perform(action: HarnessAction): Promise<HarnessObservation> {
    const snapshot = await this.store.readSnapshot();
    const next = structuredClone(snapshot);

    if (action.type === "move") {
      next.bot.position = action.destination;
      next.bot.currentAction = `move:${action.reason}`;
      next.bot.lastActionAt = new Date().toISOString();
    }

    if (action.type === "return") {
      next.bot.position = action.target;
      next.bot.currentAction = `return:${action.reason}`;
      next.bot.lastActionAt = new Date().toISOString();
    }

    if (action.type === "eat") {
      const preferredItems = action.preferredItems ?? [];
      const selected = preferredItems.find((name) => inventoryCount(next.bot.inventory, name) > 0) ?? null;
      if (selected) {
        next.bot.inventory = decrementInventory(next.bot.inventory, selected, 1);
        next.bot.hunger = Math.min(20, next.bot.hunger + (foodRecovery.get(selected) ?? 4));
        next.bot.currentAction = `eat:${selected}`;
        next.bot.lastActionAt = new Date().toISOString();
      }
    }

    if (action.type === "gather") {
      const resourceAlias = action.resource === "berry" ? "sweet_berry_bush" : action.resource;
      const inventoryName = action.resource === "berry" ? "sweet_berries" : action.resource;
      next.bot.currentAction = `gather:${action.resource}`;
      next.bot.lastActionAt = new Date().toISOString();
      next.bot.inventory = upsertInventory(
        next.bot.inventory,
        inventoryName,
        action.count,
        inventoryName.includes("log") ? "medium" : "low"
      );
      next.world.nearbyResources = next.world.nearbyResources.filter((resource, index) => {
        if (resource !== resourceAlias) {
          return true;
        }
        return index >= action.count;
      });
    }

    if (action.type === "hunt") {
      next.bot.currentAction = `hunt:${action.mob}`;
      next.bot.lastActionAt = new Date().toISOString();
      next.bot.inventory = upsertInventory(next.bot.inventory, action.item, action.count, "medium");
      next.world.nearbyPassives = next.world.nearbyPassives.filter((entity, index) => {
        if (entity !== action.mob) {
          return true;
        }
        return index >= action.count;
      });
    }

    if (action.type === "craft") {
      next.bot.currentAction = `craft:${action.item}`;
      next.bot.lastActionAt = new Date().toISOString();
      craftMockItem(next as RuntimeSnapshot, action.item, action.count);
    }

    if (action.type === "place") {
      next.bot.currentAction = `place:${action.item}`;
      next.bot.lastActionAt = new Date().toISOString();
      next.bot.inventory = decrementInventory(next.bot.inventory, action.item, 1);
      if (action.item === "crafting_table") {
        next.world.base.craftingTable = action.at;
        next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "craftingTable"])];
      }
      if (action.item === "chest") {
        next.world.base.chest = action.at;
        next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "chest"])];
      }
      if (action.item === "white_bed") {
        next.world.base.bed = action.at;
        next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "bed"])];
      }
      if (action.item === "furnace") {
        next.world.base.furnace = action.at;
        next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "furnace"])];
      }
      syncToolAvailability(next as RuntimeSnapshot);
    }

    if (action.type === "dig") {
      next.bot.currentAction = `dig:${action.structure}`;
      next.bot.lastActionAt = new Date().toISOString();
      if (action.structure === "dugout_shelter") {
        next.world.base.lastShelter = action.at;
        next.world.base.shelterFootprint = { width: 3, length: 4, height: 2 };
      }
    }

    if (action.type === "build" && action.structure === "basic_shelter") {
      next.world.base.lastShelter = action.at;
      next.world.lastSafeShelter = action.at;
      next.world.base.shelterFootprint = { width: 3, length: 4, height: 3 };
      next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "basic_shelter"])];
      next.bot.currentAction = "build:basic_shelter";
      next.bot.lastActionAt = new Date().toISOString();
    }

    if (action.type === "build" && action.structure === "storage_annex") {
      next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "storage_annex"])];
      next.bot.currentAction = `build:storage_annex:${action.phase}`;
      next.bot.lastActionAt = new Date().toISOString();
      if (!next.world.base.logistics.storageAnnexes.some((entry) => entry.x === action.at.x && entry.y === action.at.y && entry.z === action.at.z)) {
        next.world.base.logistics.storageAnnexes = [...next.world.base.logistics.storageAnnexes, action.at];
      }
      if (action.phase === "stockpile" && !next.world.base.chest) {
        next.world.base.chest = offset(action.at, 0, 0, 1);
      }
    }

    if (action.type === "build" && action.structure === "market_stall") {
      next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "market_stall"])];
      next.bot.currentAction = `build:market_stall:${action.phase}`;
      next.bot.lastActionAt = new Date().toISOString();
    }

    if (action.type === "build" && action.structure === "workshop") {
      next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "workshop"])];
      next.bot.currentAction = `build:workshop:${action.phase}`;
      next.bot.lastActionAt = new Date().toISOString();
    }

    if (action.type === "build" && action.structure === "smithy") {
      next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "smithy"])];
      next.bot.currentAction = `build:smithy:${action.phase}`;
      next.bot.lastActionAt = new Date().toISOString();
    }

    if (action.type === "build" && action.structure === "bakery") {
      next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "bakery"])];
      next.bot.currentAction = `build:bakery:${action.phase}`;
      next.bot.lastActionAt = new Date().toISOString();
    }

    if (action.type === "build" && action.structure === "garden_wall") {
      next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "garden_wall"])];
      next.bot.currentAction = `build:garden_wall:${action.phase}`;
      next.bot.lastActionAt = new Date().toISOString();
    }

    if (action.type === "build" && action.structure === "cottage") {
      next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "cottage"])];
      next.bot.currentAction = `build:cottage:${action.phase}`;
      next.bot.lastActionAt = new Date().toISOString();
      next.world.lastSafeShelter = action.at;
    }

    if (action.type === "build" && action.structure === "town_house") {
      next.world.nearbyStructures = [...new Set([...next.world.nearbyStructures, "town_house"])];
      next.bot.currentAction = `build:town_house:${action.phase}`;
      next.bot.lastActionAt = new Date().toISOString();
      next.world.lastSafeShelter = action.at;
    }

    if (action.type === "deposit") {
      next.bot.inventory = removeInventory(next.bot.inventory, action.items);
      next.bot.currentAction = "deposit";
      next.bot.lastActionAt = new Date().toISOString();
      if (!next.world.base.chest && action.target) {
        next.world.base.chest = action.target;
      }
    }

    if (action.type === "withdraw") {
      for (const item of action.items) {
        next.bot.inventory = upsertInventory(next.bot.inventory, item.name, item.count, item.name.includes("log") ? "medium" : "low");
      }
      next.bot.currentAction = "withdraw";
      next.bot.lastActionAt = new Date().toISOString();
      syncToolAvailability(next as RuntimeSnapshot);
    }

    if (!next.world.base.anchor) {
      const player = next.players[0] ?? defaultSnapshot.players[0];
      if (distance(next.bot.position, player.position) <= 20) {
        next.world.base.anchor = offset(player.position, 2, 0, 2);
      }
    }

    next.players = next.players.map((player) => ({
      ...player,
      distanceFromBot: distance(player.position, next.bot.position)
    }));

    await this.store.writeSnapshot(next as RuntimeSnapshot);
    await this.store.appendEvent(
      makeEvent("action_completed", {
        harness: this.name,
        action
      })
    );

    return {
      ...next,
      mainPlayer: (await this.store.readConfig()).mainPlayer
    };
  }
}
