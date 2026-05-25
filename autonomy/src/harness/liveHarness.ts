import path from "node:path";
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { distance } from "../lib/coords.ts";
import { fileExists, readJsonFile } from "../lib/json.ts";
import { getLiveBotPidPath, getLiveBotStatePath, getLiveServerPidPath, getLiveServerStatePath, getMinecraftCliRuntimeDir } from "../lib/runtimePaths.ts";
import type {
  HarnessAction,
  HarnessObservation,
  InventoryItem,
  RuntimeSnapshot,
  Vec3
} from "../types.ts";
import { RuntimeStore } from "../state/runtimeStore.ts";
import type { MinecraftHarness } from "./harness.ts";

type BotCommandResponse = {
  ok: boolean;
  error?: string;
  observation?: Record<string, unknown>;
  nearby?: Record<string, unknown>;
  gathered?: unknown[];
  ate?: { item?: string | null; hungerBefore?: number | null; hungerAfter?: number | null; skipped?: boolean };
  pickedUp?: { items?: Array<{ name: string; count: number }> };
  deposited?: { container?: unknown; items?: unknown[] };
  withdrawn?: { container?: unknown; items?: unknown[] };
  built?: { structure?: string; material?: string; placed?: unknown[]; anchor?: unknown };
};

function inventoryValue(name: string): InventoryItem["value"] {
  if (["diamond", "iron_ingot", "gold_ingot", "shield", "bed"].includes(name)) {
    return "high";
  }
  if (name.includes("log") || name.includes("planks") || name.includes("stone")) {
    return "medium";
  }
  return "low";
}

export class LiveMinecraftHarness implements MinecraftHarness {
  readonly name = "live";

  constructor(private readonly store: RuntimeStore) {}

  async isAvailable(): Promise<boolean> {
    if (!(await fileExists(getLiveBotStatePath(this.store.env)))) {
      return false;
    }

    try {
      const rawPid = await readFile(getLiveBotPidPath(this.store.env), "utf8");
      const pid = Number.parseInt(rawPid.trim(), 10);
      if (!Number.isInteger(pid) || pid <= 0) {
        return this.recoverPidFromState();
      }
      process.kill(pid, 0);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        return true;
      }
      return this.recoverPidFromState();
    }
  }

  async observe(): Promise<HarnessObservation> {
    const snapshot = await this.store.readSnapshot();
    const config = await this.store.readConfig();
    const observationResponse = await this.issueCommand({ type: "observe" }).catch(() => null);
    const observation = observationResponse?.observation ?? null;

    if (!observation) {
      return {
        ...snapshot,
        mainPlayer: config.mainPlayer
      };
    }

    const locatedMainPlayer =
      await this.queryServerPlayerPosition(config.mainPlayer).catch(() => null);
    const next = this.applyObservation(snapshot, observation, config.mainPlayer, locatedMainPlayer);
    await this.store.writeSnapshot(next);

    return {
      ...next,
      mainPlayer: config.mainPlayer
    };
  }

  async perform(action: HarnessAction): Promise<HarnessObservation> {
    if (action.type === "move") {
      await this.issueCommand({
        type: "goto",
        x: Math.round(action.destination.x),
        y: Math.round(action.destination.y),
        z: Math.round(action.destination.z)
      });
      return this.observe();
    }

    if (action.type === "eat") {
      await this.issueCommand({
        type: "eat-food",
        preferredItems: action.preferredItems ?? []
      });
      return this.observe();
    }

    if (action.type === "pickup") {
      await this.issueCommand({
        type: "pickup-items",
        items: action.items ?? [],
        maxItems: action.maxItems ?? 4,
        maxDistance: action.maxDistance ?? 12
      });
      return this.observe();
    }

    if (action.type === "return") {
      await this.issueCommand({
        type: "return-to-base",
        x: Math.round(action.target.x),
        y: Math.round(action.target.y),
        z: Math.round(action.target.z),
        reason: action.reason
      });
      return this.observe();
    }

    if (action.type === "gather") {
      const resource = action.resource === "oak_log" ? "oak_log" : action.resource;
      await this.issueCommand({
        type: "gather",
        resource,
        count: resource === "oak_log" ? Math.min(action.count, 3) : action.count
      });
      return this.observe();
    }

    if (action.type === "hunt") {
      await this.issueCommand({
        type: "gather-wool",
        mob: action.mob,
        item: action.item,
        count: action.count
      });
      return this.observe();
    }

    if (action.type === "craft") {
      await this.issueCommand({
        type: "craft-item",
        item: action.item,
        count: action.count
      });
      return this.observe();
    }

    if (action.type === "place") {
      await this.issueCommand({
        type: "place-base-utility",
        item: action.item,
        at: action.at
      });
      return this.observe();
    }

    if (action.type === "dig") {
      await this.issueCommand({
        type: action.structure === "dugout_shelter" ? "dig-dugout-shelter" : "build-exit-stairs",
        at: action.at
      });
      return this.observe();
    }

    if (action.type === "deposit") {
      await this.issueCommand({
        type: "deposit-items",
        items: action.items,
        target: action.target
      });
      return this.observe();
    }

    if (action.type === "withdraw") {
      await this.issueCommand({
        type: "withdraw-items",
        items: action.items,
        target: action.target
      });
      return this.observe();
    }

    if (action.type === "build" && action.structure === "basic_shelter") {
      const result = await this.issueCommand({
        type: "build-basic-shelter",
        at: action.at
      });
      return this.observeAndRememberStructure(result.built?.structure ?? "basic_shelter");
    }

    if (action.type === "build" && action.structure === "storage_annex") {
      const result = await this.issueCommand({
        type: "build-storage-annex-phase",
        at: action.at,
        phase: action.phase
      });
      return this.observeAndRememberStructure(result.built?.structure ?? "storage_annex");
    }

    if (action.type === "build" && action.structure === "market_stall") {
      const result = await this.issueCommand({
        type: "build-market-stall-phase",
        at: action.at,
        phase: action.phase
      });
      return this.observeAndRememberStructure(result.built?.structure ?? "market_stall");
    }

    if (action.type === "build" && action.structure === "workshop") {
      const result = await this.issueCommand({
        type: "build-workshop-phase",
        at: action.at,
        phase: action.phase
      });
      return this.observeAndRememberStructure(result.built?.structure ?? "workshop");
    }

    if (action.type === "build" && action.structure === "smithy") {
      const result = await this.issueCommand({
        type: "build-smithy-phase",
        at: action.at,
        phase: action.phase
      });
      return this.observeAndRememberStructure(result.built?.structure ?? "smithy");
    }

    if (action.type === "build" && action.structure === "bakery") {
      const result = await this.issueCommand({
        type: "build-bakery-phase",
        at: action.at,
        phase: action.phase
      });
      return this.observeAndRememberStructure(result.built?.structure ?? "bakery");
    }

    if (action.type === "build" && action.structure === "garden_wall") {
      const result = await this.issueCommand({
        type: "build-garden-wall-phase",
        at: action.at,
        phase: action.phase
      });
      return this.observeAndRememberStructure(result.built?.structure ?? "garden_wall");
    }

    if (action.type === "build" && action.structure === "cottage") {
      const result = await this.issueCommand({
        type: "build-cottage-phase",
        at: action.at,
        phase: action.phase
      });
      return this.observeAndRememberStructure(result.built?.structure ?? "cottage");
    }

    if (action.type === "build" && action.structure === "town_house") {
      const result = await this.issueCommand({
        type: "build-town-house-phase",
        at: action.at,
        phase: action.phase
      });
      return this.observeAndRememberStructure(result.built?.structure ?? "town_house");
    }

    throw new Error(`Live harness does not support "${action.type}" yet.`);
  }

  private applyObservation(
    snapshot: RuntimeSnapshot,
    raw: Record<string, unknown>,
    mainPlayer: string,
    locatedMainPlayer: Vec3 | null
  ): RuntimeSnapshot {
    const next = structuredClone(snapshot);
    const observedAt = new Date().toISOString();
    const bot = (raw.bot ?? {}) as Record<string, unknown>;
    const world = (raw.world ?? {}) as Record<string, unknown>;
    const players = Array.isArray(raw.players) ? raw.players : [];
    const playerThreats =
      world.playerThreats && typeof world.playerThreats === "object"
        ? (world.playerThreats as Record<string, unknown>)
        : {};

    if (bot.position && typeof bot.position === "object") {
      next.bot.position = bot.position as RuntimeSnapshot["bot"]["position"];
    }
    if (typeof bot.health === "number") {
      next.bot.health = bot.health;
    }
    if (typeof bot.food === "number") {
      next.bot.hunger = bot.food;
    }
    if (typeof bot.heldItem === "string" || bot.heldItem === null) {
      next.bot.heldItem = bot.heldItem as string | null;
    }
    if (Array.isArray(bot.inventory)) {
      next.bot.inventory = bot.inventory.map((item) => {
        const typed = item as { name?: string; count?: number };
        return {
          name: typed.name ?? "unknown",
          count: typed.count ?? 0,
          value: inventoryValue(typed.name ?? "unknown")
        };
      });
      next.bot.toolAvailability = next.bot.inventory
        .map((item) => item.name)
        .filter((name) => name.includes("pickaxe") || name.includes("axe") || name.includes("sword") || name.includes("shovel"));
    }

    next.bot.currentAction = JSON.stringify(raw.currentAction ?? null);
    next.world.timeOfDay = world.isDay === false ? "night" : "day";
    next.world.weather = world.isRaining ? "rain" : "clear";
    next.world.biome = typeof world.biome === "string" && world.biome ? world.biome : next.world.biome;
    next.world.nearbyResources = Array.isArray(world.nearbyResources) ? (world.nearbyResources as string[]) : [];
    next.world.nearbyResourceNodes = Array.isArray(world.nearbyResourceNodes)
      ? world.nearbyResourceNodes
          .map((entry) => {
            const typed = entry as { resource?: string; position?: Vec3 };
            if (!typed.resource || !typed.position) {
              return null;
            }
            return {
              resource: typed.resource,
              position: typed.position
            };
          })
          .filter(Boolean) as RuntimeSnapshot["world"]["nearbyResourceNodes"]
      : [];
    next.world.nearbyHostiles = Array.isArray(world.nearbyHostiles) ? (world.nearbyHostiles as string[]) : [];
    next.world.nearbyPassives = Array.isArray(world.nearbyPassives) ? (world.nearbyPassives as string[]) : [];
    next.world.nearbyStructures = Array.isArray(world.nearbyStructures) ? (world.nearbyStructures as string[]) : [];
    next.bot.hostileThreatLevel = next.world.nearbyHostiles.length;
    if (next.world.nearbyStructures.includes("chest") && !next.world.base.chest) {
      next.world.base.chest = next.world.base.anchor ?? next.players[0]?.position ?? null;
    }
    if (next.world.nearbyStructures.includes("craftingTable") && !next.world.base.craftingTable) {
      next.world.base.craftingTable = next.world.base.anchor ?? next.players[0]?.position ?? null;
    }
    if (next.world.nearbyStructures.includes("bed") && !next.world.base.bed) {
      next.world.base.bed = next.world.base.anchor ?? next.players[0]?.position ?? null;
    }
    if (next.world.nearbyStructures.includes("furnace") && !next.world.base.furnace) {
      next.world.base.furnace = next.world.base.anchor ?? next.players[0]?.position ?? null;
    }

    const existingPlayers = new Map(snapshot.players.map((player) => [player.username, player]));
    const observedPlayers = new Map(
      players
        .map((player) => {
          const typed = player as { username?: string; position?: { x: number; y: number; z: number } | null };
          return typed.username && typed.username !== "codex-bot" ? [typed.username, typed] : null;
        })
        .filter(Boolean) as Array<[string, { username?: string; position?: Vec3 | null }]>
    );
    const usernames = new Set<string>([...existingPlayers.keys(), ...observedPlayers.keys(), mainPlayer]);

    next.players = Array.from(usernames)
      .map((username) => {
        const existing = existingPlayers.get(username);
        const observed = observedPlayers.get(username);
        const visible = Boolean(observed?.position);
        const located = username === mainPlayer ? locatedMainPlayer : null;
        const online = Boolean(observed) || Boolean(located);
        const position = observed?.position ?? located ?? existing?.position ?? next.bot.position;
        return {
          username,
          position,
          distanceFromBot: distance(position, next.bot.position),
          online,
          visible,
          lastSeenAt: (visible || located) ? observedAt : (existing?.lastSeenAt ?? null),
          lastJoinedAt: online && !existing?.online ? observedAt : (existing?.lastJoinedAt ?? null),
          lastLeftAt: !online && existing?.online ? observedAt : (existing?.lastLeftAt ?? null),
          health: existing?.health ?? null,
          heading: existing?.heading ?? null,
          threatProximity:
            typeof playerThreats[username] === "number" ? (playerThreats[username] as number) : (existing?.threatProximity ?? 0),
          recentChat: existing?.recentChat ?? [],
          recentRequests: existing?.recentRequests ?? []
        };
      })
      .sort((left, right) => Number(right.username === mainPlayer) - Number(left.username === mainPlayer));

    return next;
  }

  private async issueCommand(payload: Record<string, unknown>): Promise<BotCommandResponse> {
    const runtimeDir = getMinecraftCliRuntimeDir(this.store.env);
    const commandPath = path.join(runtimeDir, "bot.commands.jsonl");
    const resultsDir = path.join(runtimeDir, "bot-results");
    const responsePath = path.join(resultsDir, `${Date.now()}-${Math.random().toString(16).slice(2)}.json`);

    await mkdir(resultsDir, { recursive: true });
    await appendFile(
      commandPath,
      `${JSON.stringify({
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        ...payload,
        responsePath
      })}\n`
    );

    const startedAt = Date.now();
    while (Date.now() - startedAt < 20000) {
      if (await fileExists(responsePath)) {
        const result = await readJsonFile<BotCommandResponse>(responsePath, {
          ok: false,
          error: "empty bot response"
        });
        await rm(responsePath, { force: true });
        if (!result.ok) {
          throw new Error(result.error ?? "bot command failed");
        }
        return result;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    throw new Error("Timed out waiting for bot daemon response.");
  }

  private async recoverPidFromState(): Promise<boolean> {
    const state = await readJsonFile<Record<string, unknown> | null>(getLiveBotStatePath(this.store.env), null);
    const daemonPid = typeof state?.daemonPid === "number" ? state.daemonPid : null;
    if (!Number.isInteger(daemonPid) || daemonPid <= 0) {
      return false;
    }

    try {
      process.kill(daemonPid, 0);
      await mkdir(path.dirname(getLiveBotPidPath(this.store.env)), { recursive: true });
      await writeFile(getLiveBotPidPath(this.store.env), `${daemonPid}\n`);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        await mkdir(path.dirname(getLiveBotPidPath(this.store.env)), { recursive: true });
        await writeFile(getLiveBotPidPath(this.store.env), `${daemonPid}\n`);
        return true;
      }
      return false;
    }
  }

  private async observeAndRememberStructure(structure: string): Promise<HarnessObservation> {
    const observed = await this.observe();
    if (!observed.world.nearbyStructures.includes(structure)) {
      observed.world.nearbyStructures = [...observed.world.nearbyStructures, structure];
      await this.store.writeSnapshot(observed);
    }
    return observed;
  }

  private async queryServerPlayerPosition(username: string): Promise<Vec3 | null> {
    if (!(await fileExists(getLiveServerStatePath(this.store.env)))) {
      return null;
    }

    try {
      const rawPid = await readFile(getLiveServerPidPath(this.store.env), "utf8");
      const pid = Number.parseInt(rawPid.trim(), 10);
      if (!Number.isInteger(pid) || pid <= 0) {
        return null;
      }
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") {
        return null;
      }
    }

    const runtimeDir = getMinecraftCliRuntimeDir(this.store.env);
    const commandPath = path.join(runtimeDir, "server.commands.jsonl");
    const resultsDir = path.join(runtimeDir, "server-results");
    const responsePath = path.join(resultsDir, `${Date.now()}-${Math.random().toString(16).slice(2)}.json`);

    await mkdir(resultsDir, { recursive: true });
    await appendFile(
      commandPath,
      `${JSON.stringify({
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        type: "query-player-position",
        username,
        responsePath
      })}\n`
    );

    const startedAt = Date.now();
    while (Date.now() - startedAt < 6000) {
      if (await fileExists(responsePath)) {
        const result = await readJsonFile<{ ok?: boolean; position?: Vec3 | null }>(responsePath, { ok: false });
        await rm(responsePath, { force: true });
        return result.ok && result.position ? result.position : null;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    return null;
  }
}
