import { distance, offset } from "./lib/coords.ts";
import { getTelemetryHeuristicsPath } from "./lib/runtimePaths.ts";
import { discoverInspirationCandidates } from "./inspiration/discovery.ts";
import { translateCandidateToBuildBrief } from "./inspiration/translation.ts";
import { chooseExpansionSite } from "./engine/inspirationPlan.ts";
import { makeEvent } from "./events.ts";
import type { MinecraftHarness } from "./harness/harness.ts";
import { readJsonFile } from "./lib/json.ts";
import type {
  AutonomyConfig,
  BuildBrief,
  BuildProject,
  HarnessObservation,
  MaterialReservation,
  RuntimeSnapshot,
  SkillName,
  SkillResult,
  Vec3
} from "./types.ts";

type SkillContext = {
  harness: MinecraftHarness;
  snapshot: RuntimeSnapshot;
  mainPlayer: string;
  config: AutonomyConfig;
};

type RecorderDerivedHeuristics = {
  movement?: {
    preferredPatrolRadius?: number;
    idleToleranceMs?: number;
    sprintRate?: number;
    jumpWhileMovingRate?: number;
  };
  exploration?: {
    yawSweep?: "clockwise" | "counterclockwise" | "mixed" | "unknown";
  };
};

function findMainPlayer(snapshot: RuntimeSnapshot, username: string) {
  return snapshot.players.find((player) => player.username === username) ?? null;
}

function nextSearchPoint(snapshot: RuntimeSnapshot, target: Vec3): Vec3 {
  const sweep = [
    target,
    offset(target, 8, 0, 0),
    offset(target, 0, 0, 8),
    offset(target, -8, 0, 0),
    offset(target, 0, 0, -8)
  ];
  const currentIndex = sweep.findIndex((candidate) => distance(candidate, snapshot.bot.position) <= 2);
  if (currentIndex >= 0) {
    return sweep[(currentIndex + 1) % sweep.length] ?? target;
  }
  return sweep.sort((left, right) => distance(left, snapshot.bot.position) - distance(right, snapshot.bot.position))[0] ?? target;
}

function nextPatrolPoint(
  snapshot: RuntimeSnapshot,
  target: Vec3,
  heuristics?: RecorderDerivedHeuristics | null
): Vec3 {
  const radius = Math.max(4, Math.min(10, Math.round(heuristics?.movement?.preferredPatrolRadius ?? 6)));
  const diagonal = Math.max(3, Math.round(radius * 0.66));
  const clockwise = heuristics?.exploration?.yawSweep !== "counterclockwise";
  const ring = [
    offset(target, radius, 0, 0),
    offset(target, diagonal, 0, diagonal),
    offset(target, 0, 0, radius),
    offset(target, -diagonal, 0, diagonal),
    offset(target, -radius, 0, 0),
    offset(target, -diagonal, 0, -diagonal),
    offset(target, 0, 0, -radius),
    offset(target, diagonal, 0, -diagonal)
  ];
  const orderedRing = clockwise ? ring : [ring[0]!, ...ring.slice(1).reverse()];
  const currentIndex = orderedRing.findIndex((candidate) => distance(candidate, snapshot.bot.position) <= 2.5);
  if (currentIndex >= 0) {
    return orderedRing[(currentIndex + 1) % orderedRing.length] ?? target;
  }
  return orderedRing.sort((left, right) => distance(left, snapshot.bot.position) - distance(right, snapshot.bot.position))[0] ?? target;
}

async function readRecorderDerivedHeuristics(): Promise<RecorderDerivedHeuristics | null> {
  return readJsonFile<RecorderDerivedHeuristics | null>(getTelemetryHeuristicsPath(process.env), null);
}

async function moveTo(harness: MinecraftHarness, destination: Vec3, reason: string): Promise<HarnessObservation> {
  return harness.perform({
    type: "move",
    destination,
    reason
  });
}

function applyObservationToSnapshot(snapshot: RuntimeSnapshot, observation: HarnessObservation): void {
  snapshot.bot = structuredClone(observation.bot);
  snapshot.players = structuredClone(observation.players);
  snapshot.world = structuredClone(observation.world);
}

async function performAndApply(ctx: SkillContext, action: Parameters<MinecraftHarness["perform"]>[0]): Promise<void> {
  const observation = await ctx.harness.perform(action);
  applyObservationToSnapshot(ctx.snapshot, observation);
}

function countInventory(snapshot: RuntimeSnapshot, ...names: string[]): number {
  const wanted = new Set(names);
  return snapshot.bot.inventory
    .filter((item) => wanted.has(item.name))
    .reduce((sum, item) => sum + item.count, 0);
}

const ediblePreference = [
  "bread",
  "cooked_beef",
  "cooked_porkchop",
  "cooked_chicken",
  "baked_potato",
  "carrot",
  "apple",
  "sweet_berries"
] as const;

function stockedFood(snapshot: RuntimeSnapshot): string[] {
  return ediblePreference.filter((name) => countInventory(snapshot, name) > 0);
}

function safeRetreatAnchor(snapshot: RuntimeSnapshot): Vec3 | null {
  return snapshot.world.lastSafeShelter ?? snapshot.world.base.bed ?? null;
}

function nearestResourceNode(snapshot: RuntimeSnapshot, resource: string): { resource: string; position: Vec3 } | null {
  return snapshot.world.nearbyResourceNodes.find((node) => node.resource === resource) ?? null;
}

function starterBaseLayout(anchor: Vec3) {
  return {
    anchor,
    craftingTable: offset(anchor, 1, 0, 0),
    chest: offset(anchor, 2, 0, 0),
    furnace: offset(anchor, 1, 0, 1),
    bed: offset(anchor, 0, 0, 1),
    stairs: offset(anchor, -1, 0, 0)
  };
}

function chooseWaterAwareBaseSite(snapshot: RuntimeSnapshot, playerPosition: Vec3): Vec3 {
  const water = nearestResourceNode(snapshot, "water");
  if (!water) {
    return offset(playerPosition, 6, 0, 2);
  }

  const candidateOffsets = [
    { x: 6, z: 0 },
    { x: 7, z: 0 },
    { x: 8, z: 0 },
    { x: -6, z: 0 },
    { x: 0, z: 6 },
    { x: 0, z: -6 },
    { x: 5, z: 5 },
    { x: -5, z: 5 },
    { x: 5, z: -5 },
    { x: -5, z: -5 }
  ].map((delta) => ({
    x: water.position.x + delta.x,
    y: playerPosition.y,
    z: water.position.z + delta.z
  }));

  return candidateOffsets
    .sort((left, right) => distance(left, playerPosition) - distance(right, playerPosition))[0] ?? offset(playerPosition, 6, 0, 2);
}

function stepToward(from: Vec3, to: Vec3): Vec3 {
  const dx = Math.sign(to.x - from.x);
  const dz = Math.sign(to.z - from.z);
  return {
    x: from.x + dx,
    y: from.y,
    z: from.z + dz
  };
}

function coverPosition(snapshot: RuntimeSnapshot, playerPosition: Vec3): Vec3 {
  const retreatAnchor = safeRetreatAnchor(snapshot);
  if (retreatAnchor) {
    return stepToward(playerPosition, retreatAnchor);
  }
  return offset(playerPosition, -1, 0, -1);
}

function inventoryLoad(snapshot: RuntimeSnapshot): number {
  return snapshot.bot.inventory.reduce((sum, item) => sum + item.count, 0);
}

async function craftOperations(ctx: SkillContext, item: string, operations: number): Promise<void> {
  if (operations <= 0) {
    return;
  }
  const observation = await ctx.harness.perform({
    type: "craft",
    item,
    count: operations
  });
  applyObservationToSnapshot(ctx.snapshot, observation);
}

async function craftIfMissing(
  ctx: SkillContext,
  item: string,
  count: number,
  currentCount = countInventory(ctx.snapshot, item)
): Promise<void> {
  if (currentCount >= count) {
    return;
  }
  const observation = await ctx.harness.perform({
    type: "craft",
    item,
    count: count - currentCount
  });
  applyObservationToSnapshot(ctx.snapshot, observation);
}

function ensureToolState(ctx: SkillContext, tools: string[]): void {
  const next = structuredClone(ctx.snapshot.bot.toolAvailability);
  for (const tool of tools) {
    if (!next.includes(tool)) {
      next.push(tool);
    }
  }
  ctx.snapshot.bot.toolAvailability = next;
}

function findBrief(snapshot: RuntimeSnapshot, briefId: string | null): BuildBrief | null {
  if (!briefId) {
    return null;
  }
  return snapshot.inspiration.acceptedBuildBriefs.find((brief) => brief.briefId === briefId) ?? null;
}

function findQueuedProjectIndex(snapshot: RuntimeSnapshot, briefId: string): number {
  return snapshot.inspiration.projectQueue.findIndex((project) => project.briefId === briefId);
}

function ensureActiveProject(snapshot: RuntimeSnapshot): BuildProject | null {
  if (snapshot.inspiration.activeProject) {
    return snapshot.inspiration.activeProject;
  }

  const nextQueued = snapshot.inspiration.projectQueue[0];
  if (!nextQueued) {
    return null;
  }

  snapshot.inspiration.activeProject = {
    ...nextQueued,
    status: nextQueued.site ? nextQueued.status : "planned",
    updatedAt: new Date().toISOString()
  };
  snapshot.inspiration.projectQueue = snapshot.inspiration.projectQueue.slice(1);
  return snapshot.inspiration.activeProject;
}

function updateProject(snapshot: RuntimeSnapshot, patch: Partial<BuildProject>): void {
  const activeProject = ensureActiveProject(snapshot);
  if (!activeProject) {
    return;
  }
  snapshot.inspiration.activeProject = {
    ...activeProject,
    ...patch,
    updatedAt: new Date().toISOString()
  };
}

function nextPendingPhaseId(project: BuildProject, brief: BuildBrief): string | null {
  return brief.buildPhases.find((phase) => !project.completedPhaseIds.includes(phase.id))?.id ?? null;
}

function rememberBuiltStyle(snapshot: RuntimeSnapshot, brief: BuildBrief): void {
  snapshot.inspiration.recentStyleTags = [...brief.styleTags, ...snapshot.inspiration.recentStyleTags]
    .filter((tag, index, all) => all.indexOf(tag) === index)
    .slice(0, 8);
  snapshot.inspiration.recentStructureTypes = [brief.structureType, ...snapshot.inspiration.recentStructureTypes]
    .filter((type, index, all) => all.indexOf(type) === index)
    .slice(0, 6);
}

function requiredWoodForBuildPhase(brief: BuildBrief, phaseId: string): number {
  if (brief.structureType === "storage_annex") {
    if (phaseId === "shell") {
      return 12;
    }
    if (phaseId === "roof") {
      return 9;
    }
  }
  if (brief.structureType === "market_stall") {
    if (phaseId === "shell") {
      return 8;
    }
    if (phaseId === "roof") {
      return 6;
    }
  }
  if (brief.structureType === "workshop") {
    if (phaseId === "shell") {
      return 14;
    }
    if (phaseId === "roof") {
      return 0;
    }
  }
  if (brief.structureType === "smithy") {
    if (phaseId === "shell") {
      return 12;
    }
    if (phaseId === "roof") {
      return 0;
    }
  }
  if (brief.structureType === "bakery") {
    if (phaseId === "shell") {
      return 10;
    }
    if (phaseId === "roof") {
      return 0;
    }
  }
  if (brief.structureType === "cottage") {
    if (phaseId === "shell") {
      return 12;
    }
    if (phaseId === "roof") {
      return 8;
    }
  }
  if (brief.structureType === "town_house") {
    if (phaseId === "shell") {
      return 16;
    }
    if (phaseId === "roof") {
      return 12;
    }
  }
  if (brief.structureType === "garden_wall") {
    if (phaseId === "shell") {
      return 0;
    }
    if (phaseId === "roof") {
      return 4;
    }
  }
  return phaseId === "shell" || phaseId === "roof" ? 9 : 0;
}

function buildPhaseRequirements(brief: BuildBrief, phaseId: string): Array<{ item: string; count: number }> {
  const requiredWood = requiredWoodForBuildPhase(brief, phaseId);
  const requirements = requiredWood > 0 ? [{ item: "oak_log", count: requiredWood }] : [];
  if (brief.structureType === "storage_annex" && phaseId === "roof") {
    requirements.push({ item: "chest", count: 1 });
  }
  if (brief.structureType === "workshop" && phaseId === "roof") {
    requirements.push({ item: "cobblestone", count: 8 });
    requirements.push({ item: "furnace", count: 1 });
  }
  if (brief.structureType === "smithy" && phaseId === "roof") {
    requirements.push({ item: "cobblestone", count: 10 });
    requirements.push({ item: "chest", count: 1 });
  }
  if (brief.structureType === "bakery" && phaseId === "roof") {
    requirements.push({ item: "cobblestone", count: 6 });
    requirements.push({ item: "furnace", count: 1 });
  }
  if (brief.structureType === "garden_wall" && phaseId === "shell") {
    requirements.push({ item: "cobblestone", count: 8 });
  }
  if (brief.structureType === "garden_wall" && phaseId === "roof") {
    requirements.push({ item: "oak_log", count: 4 });
  }
  if (brief.structureType === "cottage" && phaseId === "roof") {
    requirements.push({ item: "white_bed", count: 1 });
  }
  if (brief.structureType === "town_house" && phaseId === "roof") {
    requirements.push({ item: "white_bed", count: 2 });
  }
  return requirements;
}

function inventoryCountForRequirement(snapshot: RuntimeSnapshot, item: string): number {
  if (item === "oak_log") {
    return countInventory(snapshot, "oak_log", "oak_planks");
  }
  return countInventory(snapshot, item);
}

function upsertReservation(snapshot: RuntimeSnapshot, reservation: MaterialReservation): void {
  const existingIndex = snapshot.world.base.logistics.materialReservations.findIndex(
    (entry) =>
      entry.projectId === reservation.projectId &&
      entry.phaseId === reservation.phaseId &&
      entry.item === reservation.item
  );
  if (existingIndex >= 0) {
    snapshot.world.base.logistics.materialReservations[existingIndex] = reservation;
    return;
  }
  snapshot.world.base.logistics.materialReservations = [
    ...snapshot.world.base.logistics.materialReservations,
    reservation
  ];
}

function routeMarkerPositions(from: Vec3, to: Vec3): Vec3[] {
  const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z));
  if (steps <= 1) {
    return [];
  }

  const markers: Vec3[] = [];
  const desiredMarkers = Math.min(4, Math.max(2, Math.floor(steps / 3)));
  for (let index = 1; index <= desiredMarkers; index += 1) {
    const ratio = index / (desiredMarkers + 1);
    markers.push({
      x: Math.round(from.x + (to.x - from.x) * ratio),
      y: from.y + 1,
      z: Math.round(from.z + (to.z - from.z) * ratio)
    });
  }

  return markers.filter(
    (marker, index, all) =>
      all.findIndex((entry) => entry.x === marker.x && entry.y === marker.y && entry.z === marker.z) === index
  );
}

function hasSupplyRoute(snapshot: RuntimeSnapshot, projectId: string): boolean {
  return snapshot.world.base.logistics.supplyRoutes.some(
    (route) => route.projectId === projectId && route.completedAt !== null
  );
}

function builtStructureTypes(snapshot: RuntimeSnapshot): Set<string> {
  return new Set(
    snapshot.inspiration.acceptedBuildBriefs
      .filter((brief) => brief.approvalStatus === "built")
      .map((brief) => brief.structureType)
  );
}

function hasCompletedSupplyCorridor(snapshot: RuntimeSnapshot): boolean {
  return snapshot.world.base.logistics.supplyRoutes.some((route) => route.corridorCompletedAt !== null);
}

function isUnlockedForQueue(snapshot: RuntimeSnapshot, structureType: string): boolean {
  const builtTypes = builtStructureTypes(snapshot);
  if (structureType === "storage_annex") {
    return true;
  }
  if (structureType === "market_stall") {
    return builtTypes.has("storage_annex");
  }
  if (structureType === "workshop") {
    return builtTypes.has("market_stall") && builtTypes.has("town_house");
  }
  if (structureType === "smithy") {
    return builtTypes.has("market_stall") && builtTypes.has("town_house") && builtTypes.has("workshop");
  }
  if (structureType === "bakery") {
    return (
      builtTypes.has("market_stall") &&
      builtTypes.has("cottage") &&
      (builtTypes.has("workshop") || builtTypes.has("smithy"))
    );
  }
  if (structureType === "garden_wall" || structureType === "cottage") {
    return builtTypes.has("storage_annex") && builtTypes.has("market_stall");
  }
  if (structureType === "town_house") {
    return (
      builtTypes.has("storage_annex") &&
      builtTypes.has("market_stall") &&
      builtTypes.has("cottage") &&
      (builtTypes.has("garden_wall") || hasCompletedSupplyCorridor(snapshot))
    );
  }
  return true;
}

function getSupplyRoute(snapshot: RuntimeSnapshot, projectId: string) {
  return snapshot.world.base.logistics.supplyRoutes.find((route) => route.projectId === projectId) ?? null;
}

function updateStorageLedger(snapshot: RuntimeSnapshot, item: string, delta: number): void {
  const now = new Date().toISOString();
  const next = structuredClone(snapshot.world.base.logistics.storageLedger);
  const existing = next.find((entry) => entry.item === item);
  if (existing) {
    existing.count = Math.max(0, existing.count + delta);
    existing.updatedAt = now;
  } else if (delta > 0) {
    next.push({ item, count: delta, updatedAt: now });
  }
  snapshot.world.base.logistics.storageLedger = next.filter((entry) => entry.count > 0);
}

function storageCount(snapshot: RuntimeSnapshot, item: string): number {
  return snapshot.world.base.logistics.storageLedger.find((entry) => entry.item === item)?.count ?? 0;
}

function storageCountForRequirement(snapshot: RuntimeSnapshot, item: string): number {
  if (item === "oak_log") {
    return storageCount(snapshot, "oak_log") + storageCount(snapshot, "oak_planks");
  }
  return storageCount(snapshot, item);
}

function serviceStockTargets(snapshot: RuntimeSnapshot): Array<{ item: string; count: number; label: string }> {
  const builtTypes = builtStructureTypes(snapshot);
  const targets: Array<{ item: string; count: number; label: string }> = [];
  if (builtTypes.has("bakery")) {
    targets.push({ item: "bread", count: 4, label: "bakery pantry" });
    targets.push({ item: "oak_log", count: 6, label: "bakery fuel stack" });
  }
  if (builtTypes.has("workshop")) {
    targets.push({ item: "oak_log", count: 6, label: "workshop lumber rack" });
    targets.push({ item: "cobblestone", count: 4, label: "workshop stone bin" });
  }
  if (builtTypes.has("smithy")) {
    targets.push({ item: "cobblestone", count: 8, label: "smithy forge stock" });
    targets.push({ item: "chest", count: 1, label: "smithy tool chest" });
  }
  return targets;
}

function civicSupplyTargets(snapshot: RuntimeSnapshot): Array<{ item: string; count: number; label: string }> {
  const targets: Array<{ item: string; count: number; label: string }> = [];
  const hasTownBlocks =
    snapshot.world.base.townZones.some((zone) => zone.kind === "market_lane" || zone.kind === "residential_ring") ||
    builtStructureTypes(snapshot).has("market_stall") ||
    builtStructureTypes(snapshot).has("cottage") ||
    builtStructureTypes(snapshot).has("town_house");
  if (hasTownBlocks) {
    targets.push({ item: "oak_log", count: 12, label: "civic timber reserve" });
    targets.push({ item: "cobblestone", count: 8, label: "civic stone reserve" });
  }
  return targets;
}

function stockShortfalls(
  snapshot: RuntimeSnapshot,
  targets: Array<{ item: string; count: number; label: string }>
): Array<{ item: string; count: number; label: string; shortfall: number }> {
  return targets
    .map((target) => ({
      ...target,
      shortfall: Math.max(0, target.count - storageCountForRequirement(snapshot, target.item))
    }))
    .filter((target) => target.shortfall > 0);
}

async function depositNamedItemsToStorage(ctx: SkillContext, items: string[]): Promise<Record<string, number>> {
  const target = ctx.snapshot.world.base.chest ?? ctx.snapshot.world.base.anchor ?? null;
  if (!target) {
    return {};
  }

  const names = [...new Set(items)].filter((name) => countInventory(ctx.snapshot, name) > 0);
  if (names.length === 0) {
    return {};
  }

  const deposited: Record<string, number> = {};
  for (const name of names) {
    deposited[name] = countInventory(ctx.snapshot, name);
  }

  await performAndApply(ctx, {
    type: "deposit",
    target,
    items: names
  });

  for (const [name, count] of Object.entries(deposited)) {
    if (count > 0) {
      updateStorageLedger(ctx.snapshot, name, count);
    }
  }

  return deposited;
}

function corridorPositions(from: Vec3, to: Vec3): Vec3[] {
  const positions: Vec3[] = [];
  let current = { ...from };
  while (current.x !== to.x || current.z !== to.z) {
    const next = stepToward(current, to);
    current = {
      x: next.x,
      y: from.y,
      z: next.z
    };
    positions.push(current);
    if (positions.length > 64) {
      break;
    }
  }
  return positions;
}

function carriedOrStoredCount(snapshot: RuntimeSnapshot, item: string): number {
  return inventoryCountForRequirement(snapshot, item) + storageCountForRequirement(snapshot, item);
}

function inventoryNamesForReservationItem(item: string): string[] {
  if (item === "oak_log") {
    return ["oak_log", "oak_planks"];
  }
  return [item];
}

async function executeInspiredBuildPhase(
  ctx: SkillContext,
  brief: BuildBrief,
  project: BuildProject,
  phaseId: string
): Promise<void> {
  if (brief.structureType === "storage_annex") {
    if (phaseId === "shell") {
      await performAndApply(ctx, {
        type: "build",
        structure: "storage_annex",
        at: project.site as Vec3,
        phase: "frame"
      });
      return;
    }
    if (phaseId === "roof") {
      await performAndApply(ctx, {
        type: "build",
        structure: "storage_annex",
        at: project.site as Vec3,
        phase: "stockpile"
      });
      return;
    }
  }

  if (brief.structureType === "market_stall") {
    if (phaseId === "shell") {
      await performAndApply(ctx, {
        type: "build",
        structure: "market_stall",
        at: project.site as Vec3,
        phase: "frame"
      });
      return;
    }
    if (phaseId === "roof") {
      await performAndApply(ctx, {
        type: "build",
        structure: "market_stall",
        at: project.site as Vec3,
        phase: "canopy"
      });
      return;
    }
  }

  if (brief.structureType === "workshop") {
    if (phaseId === "shell") {
      await performAndApply(ctx, {
        type: "build",
        structure: "workshop",
        at: project.site as Vec3,
        phase: "frame"
      });
      return;
    }
    if (phaseId === "roof") {
      await performAndApply(ctx, {
        type: "build",
        structure: "workshop",
        at: project.site as Vec3,
        phase: "roof"
      });
      return;
    }
  }

  if (brief.structureType === "smithy") {
    if (phaseId === "shell") {
      await performAndApply(ctx, {
        type: "build",
        structure: "smithy",
        at: project.site as Vec3,
        phase: "frame"
      });
      return;
    }
    if (phaseId === "roof") {
      await performAndApply(ctx, {
        type: "build",
        structure: "smithy",
        at: project.site as Vec3,
        phase: "forge"
      });
      return;
    }
  }

  if (brief.structureType === "bakery") {
    if (phaseId === "shell") {
      await performAndApply(ctx, {
        type: "build",
        structure: "bakery",
        at: project.site as Vec3,
        phase: "frame"
      });
      return;
    }
    if (phaseId === "roof") {
      await performAndApply(ctx, {
        type: "build",
        structure: "bakery",
        at: project.site as Vec3,
        phase: "oven"
      });
      return;
    }
  }

  if (brief.structureType === "garden_wall") {
    if (phaseId === "shell") {
      await performAndApply(ctx, {
        type: "build",
        structure: "garden_wall",
        at: project.site as Vec3,
        phase: "footing"
      });
      return;
    }
    if (phaseId === "roof") {
      await performAndApply(ctx, {
        type: "build",
        structure: "garden_wall",
        at: project.site as Vec3,
        phase: "planters"
      });
      return;
    }
  }

  if (brief.structureType === "cottage") {
    if (phaseId === "shell") {
      await performAndApply(ctx, {
        type: "build",
        structure: "cottage",
        at: project.site as Vec3,
        phase: "frame"
      });
      return;
    }
    if (phaseId === "roof") {
      await performAndApply(ctx, {
        type: "build",
        structure: "cottage",
        at: project.site as Vec3,
        phase: "roof"
      });
      return;
    }
  }

  if (brief.structureType === "town_house") {
    if (phaseId === "shell") {
      await performAndApply(ctx, {
        type: "build",
        structure: "town_house",
        at: project.site as Vec3,
        phase: "frame"
      });
      return;
    }
    if (phaseId === "roof") {
      await performAndApply(ctx, {
        type: "build",
        structure: "town_house",
        at: project.site as Vec3,
        phase: "roof"
      });
      return;
    }
  }

  if (phaseId === "shell" || phaseId === "roof") {
    await performAndApply(ctx, {
      type: "build",
      structure: "basic_shelter",
      at: project.site as Vec3
    });
    return;
  }

  await performAndApply(ctx, {
    type: "move",
    destination: project.site as Vec3,
    reason: `build_from_brief_phase:${phaseId}`
  });
}

const skillMap: Record<SkillName, (ctx: SkillContext) => Promise<SkillResult>> = {
  async follow_player(ctx) {
    const player = findMainPlayer(ctx.snapshot, ctx.mainPlayer);
    if (!player?.visible) {
      return { ok: false, summary: `Main player ${ctx.mainPlayer} is not currently visible to follow.` };
    }
    await moveTo(ctx.harness, offset(player.position, -2, 0, -2), "follow_player");
    return {
      ok: true,
      summary: `Moved into loose escort position near ${player.username}.`
    };
  },

  async find_main_player(ctx) {
    const player = findMainPlayer(ctx.snapshot, ctx.mainPlayer);
    if (!player) {
      return { ok: false, summary: `No tracked state exists yet for main player ${ctx.mainPlayer}.` };
    }
    if (player.visible) {
      await moveTo(ctx.harness, offset(player.position, -2, 0, -2), "find_main_player:visible");
      return {
        ok: true,
        summary: `Reacquired ${player.username} and moved back into escort range.`
      };
    }

    const target =
      player.position ??
      ctx.snapshot.world.base.anchor ??
      ctx.snapshot.world.lastSafeShelter ??
      ctx.snapshot.bot.position;
    const searchPoint = nextSearchPoint(ctx.snapshot, target);
    await performAndApply(ctx, {
      type: "move",
      destination: searchPoint,
      reason: "find_main_player"
    });
    return {
      ok: true,
      summary: `Searching for ${player.username} near ${Math.round(searchPoint.x)}, ${Math.round(searchPoint.y)}, ${Math.round(searchPoint.z)} based on last known player state.`
    };
  },

  async escort_player_to_cover(ctx) {
    const player = findMainPlayer(ctx.snapshot, ctx.mainPlayer);
    if (!player?.visible) {
      return { ok: false, summary: `Main player ${ctx.mainPlayer} is not currently visible to protect.` };
    }

    const retreatAnchor = safeRetreatAnchor(ctx.snapshot);
    const destination = coverPosition(ctx.snapshot, player.position);
    await performAndApply(ctx, {
      type: "move",
      destination,
      reason: "escort_player_to_cover"
    });

    const threatCount = Math.max(
      ctx.snapshot.world.nearbyHostiles.length,
      ctx.snapshot.bot.hostileThreatLevel,
      player.threatProximity
    );
    const retreatSummary =
      retreatAnchor && distance(player.position, retreatAnchor) <= 20
        ? `toward cover at ${retreatAnchor.x}, ${retreatAnchor.y}, ${retreatAnchor.z}`
        : "into a tighter guard lane";

    return {
      ok: true,
      summary: `Moved into a protective position near ${player.username} ${retreatSummary} while ${threatCount} nearby hostile threat${threatCount === 1 ? "" : "s"} remained active.`
    };
  },

  async avoid_hostiles(ctx) {
    const player = findMainPlayer(ctx.snapshot, ctx.mainPlayer);
    const retreatAnchor = safeRetreatAnchor(ctx.snapshot);
    const stockedItems = stockedFood(ctx.snapshot);
    const threatCount = Math.max(
      ctx.snapshot.world.nearbyHostiles.length,
      ctx.snapshot.bot.hostileThreatLevel,
      player?.threatProximity ?? 0
    );
    const carriedLoad = inventoryLoad(ctx.snapshot);
    const lowReserves = ctx.snapshot.bot.health <= 12 || ctx.snapshot.bot.hunger <= 10;

    if (lowReserves) {
      return skillMap.recover_safely(ctx);
    }

    if (retreatAnchor && (threatCount >= 3 || carriedLoad >= 12) && (!player || player.threatProximity === 0)) {
      await performAndApply(ctx, {
        type: "return",
        target: retreatAnchor,
        reason: "avoid_hostiles"
      });
      return {
        ok: true,
        summary: `Broke contact and returned to cover at ${retreatAnchor.x}, ${retreatAnchor.y}, ${retreatAnchor.z} while hostile pressure stayed elevated.`
      };
    }

    if (player) {
      return skillMap.escort_player_to_cover(ctx);
    }

    if (retreatAnchor) {
      await performAndApply(ctx, {
        type: "return",
        target: retreatAnchor,
        reason: "avoid_hostiles"
      });

      if (ctx.snapshot.bot.hunger <= 12 && stockedItems.length > 0) {
        await performAndApply(ctx, {
          type: "eat",
          preferredItems: stockedItems
        });
        return {
          ok: true,
          summary: `Returned to cover at ${retreatAnchor.x}, ${retreatAnchor.y}, ${retreatAnchor.z} and ate ${stockedItems[0]} before re-evaluating the area.`
        };
      }

      return {
        ok: true,
        summary: `Returned to cover at ${retreatAnchor.x}, ${retreatAnchor.y}, ${retreatAnchor.z} to avoid a direct hostile engagement.`
      };
    }

    return {
      ok: false,
      summary: "Hostiles are nearby, but there is no player or safe retreat anchor available to avoid them cleanly."
    };
  },

  async patrol_local_area(ctx) {
    const heuristics = await readRecorderDerivedHeuristics().catch(() => null);
    const player = findMainPlayer(ctx.snapshot, ctx.mainPlayer);
    const patrolAnchor =
      (player?.visible ? player.position : null) ??
      ctx.snapshot.world.base.anchor ??
      ctx.snapshot.world.lastSafeShelter ??
      player?.position ??
      ctx.snapshot.bot.position;
    const patrolPoint = nextPatrolPoint(ctx.snapshot, patrolAnchor, heuristics);
    await performAndApply(ctx, {
      type: "move",
      destination: patrolPoint,
      reason: "patrol_local_area"
    });
    return {
      ok: true,
      summary: `Patrolling local terrain toward ${Math.round(patrolPoint.x)}, ${Math.round(patrolPoint.y)}, ${Math.round(patrolPoint.z)} using recorder-derived exploration hints to avoid idling.`
    };
  },

  async goto_position(ctx) {
    const anchor = ctx.snapshot.world.base.anchor ?? ctx.snapshot.players[0]?.position;
    if (!anchor) {
      return { ok: false, summary: "No destination available." };
    }
    await moveTo(ctx.harness, anchor, "goto_position");
    return { ok: true, summary: "Moved to destination." };
  },

  async stop_action() {
    return { ok: true, summary: "Stopped current action." };
  },

  async scan_nearby(ctx) {
    return {
      ok: true,
      summary: `Nearby resources: ${ctx.snapshot.world.nearbyResources.join(", ") || "none"}. Nearby hostiles: ${ctx.snapshot.world.nearbyHostiles.join(", ") || "none"}.`
    };
  },

  async report_status(ctx) {
    return {
      ok: true,
      summary: `Health ${ctx.snapshot.bot.health}/20, hunger ${ctx.snapshot.bot.hunger}/20, mode ${ctx.snapshot.goal.currentMode}.`
    };
  },

  async eat_food(ctx) {
    if (ctx.snapshot.bot.hunger >= 18) {
      return { ok: true, summary: "Hunger is already stable; skipping food use." };
    }

    const edibleItems = stockedFood(ctx.snapshot);

    if (edibleItems.length === 0) {
      return { ok: false, summary: "No safe food is stocked right now." };
    }

    await performAndApply(ctx, {
      type: "eat",
      preferredItems: edibleItems
    });

    return {
      ok: true,
      summary: `Ate ${edibleItems[0]} to recover hunger.`
    };
  },

  async recover_safely(ctx) {
    const retreatAnchor = safeRetreatAnchor(ctx.snapshot);
    const stockedItems = stockedFood(ctx.snapshot);
    const shouldRetreat =
      retreatAnchor !== null &&
      (ctx.snapshot.world.nearbyHostiles.length > 0 || ctx.snapshot.bot.health <= 8) &&
      distance(ctx.snapshot.bot.position, retreatAnchor) > 3;

    if (shouldRetreat && retreatAnchor) {
      await performAndApply(ctx, {
        type: "return",
        target: retreatAnchor,
        reason: "recover_safely"
      });
      const nearFull = ctx.snapshot.bot.hunger >= 16;
      const firstFood = stockedItems[0];
      return {
        ok: true,
        summary:
          nearFull || !firstFood
            ? `Fell back to cover at ${retreatAnchor.x}, ${retreatAnchor.y}, ${retreatAnchor.z} to preserve health.`
            : `Fell back to cover at ${retreatAnchor.x}, ${retreatAnchor.y}, ${retreatAnchor.z} to recover and prepare to eat ${firstFood}.`
      };
    }

    if (ctx.snapshot.bot.hunger <= 16 && stockedItems.length > 0) {
      const plannedFood = stockedItems[0];
      await performAndApply(ctx, {
        type: "eat",
        preferredItems: stockedItems
      });
      return {
        ok: true,
        summary: `Ate ${plannedFood} to stabilize hunger before taking more risk.`
      };
    }

    if (ctx.snapshot.bot.hunger <= 12 && ctx.snapshot.world.nearbyResources.includes("sweet_berry_bush")) {
      return skillMap.gather_food(ctx);
    }

    if (retreatAnchor && distance(ctx.snapshot.bot.position, retreatAnchor) > 3) {
      await performAndApply(ctx, {
        type: "return",
        target: retreatAnchor,
        reason: "recover_safely"
      });
      return {
        ok: true,
        summary: `Returned to the nearest safe anchor at ${retreatAnchor.x}, ${retreatAnchor.y}, ${retreatAnchor.z} to avoid overextending while hurt.`
      };
    }

    return {
      ok: false,
      summary: "Recovery is blocked: no stocked food, no nearby berries, and no safer anchor to fall back to."
    };
  },

  async deposit_items(ctx) {
    const items = ctx.snapshot.bot.inventory
      .filter((item) => item.count >= 4 || item.value === "high")
      .map((item) => item.name);
    if (items.length === 0) {
      return { ok: true, summary: "Nothing worth depositing right now." };
    }
    const depositedCounts = items
      .map((item) => ({ item, count: countInventory(ctx.snapshot, item) }))
      .filter((entry) => entry.count > 0);
    await performAndApply(ctx, {
      type: "deposit",
      target: ctx.snapshot.world.base.chest ?? ctx.snapshot.world.base.anchor,
      items
    });
    for (const deposited of depositedCounts) {
      updateStorageLedger(ctx.snapshot, deposited.item, deposited.count);
    }
    return {
      ok: true,
      summary: `Deposited items: ${items.join(", ")}.`,
      events: [makeEvent("item_deposited", { items })]
    };
  },

  async pickup_items(ctx) {
    await performAndApply(ctx, {
      type: "pickup",
      maxItems: 4,
      maxDistance: 10
    });
    return {
      ok: true,
      summary: "Collected nearby dropped items when reachable.",
      events: [makeEvent("item_gathered", { item: "dropped_items", count: 1 })]
    };
  },

  async return_to_base(ctx) {
    const destination = ctx.snapshot.world.base.anchor ?? ctx.snapshot.players[0]?.position;
    if (!destination) {
      return { ok: false, summary: "No base or player anchor available." };
    }
    await performAndApply(ctx, {
      type: "return",
      target: destination,
      reason: "return_to_base"
    });
    return { ok: true, summary: "Returned to base anchor." };
  },

  async mark_base(ctx) {
    const player = findMainPlayer(ctx.snapshot, ctx.mainPlayer);
    const anchor = ctx.snapshot.world.base.anchor ?? player?.position ?? ctx.snapshot.bot.position;
    ctx.snapshot.world.base.anchor = offset(anchor, 2, 0, 2);
    return {
      ok: true,
      summary: `Base anchor marked at ${ctx.snapshot.world.base.anchor.x}, ${ctx.snapshot.world.base.anchor.y}, ${ctx.snapshot.world.base.anchor.z}.`
    };
  },

  async choose_build_site(ctx) {
    const player = findMainPlayer(ctx.snapshot, ctx.mainPlayer);
    if (!player?.visible) {
      return { ok: false, summary: `Cannot choose build site until ${ctx.mainPlayer} is visible nearby.` };
    }
    const site = chooseWaterAwareBaseSite(ctx.snapshot, player.position);
    await performAndApply(ctx, {
      type: "move",
      destination: site,
      reason: "choose_build_site"
    });
    ctx.snapshot.world.base.anchor = site;
    ctx.snapshot.world.base.siteValidated = true;
    return {
      ok: true,
      summary: `Validated a starter base site at ${site.x}, ${site.y}, ${site.z}${nearestResourceNode(ctx.snapshot, "water") ? " 5-10 blocks from nearby water" : " near the player with no water fallback available"}.`
    };
  },

  async build_basic_shelter(ctx) {
    const player = findMainPlayer(ctx.snapshot, ctx.mainPlayer);
    if (!player?.visible) {
      return { ok: false, summary: `Cannot build the starter shelter until ${ctx.mainPlayer} is visible nearby.` };
    }

    const logs = ctx.snapshot.bot.inventory.find((item) => item.name === "oak_log")?.count ?? 0;
    const planks = ctx.snapshot.bot.inventory.find((item) => item.name === "oak_planks")?.count ?? 0;
    if (logs + planks < 9) {
      return { ok: false, summary: "Not enough wood to build a basic shelter." };
    }

    const buildAt =
      ctx.snapshot.world.base.anchor && distance(ctx.snapshot.world.base.anchor, player.position) <= 24
        ? ctx.snapshot.world.base.anchor
        : chooseWaterAwareBaseSite(ctx.snapshot, player.position);
    const layout = starterBaseLayout(buildAt);

    ctx.snapshot.world.base.anchor = buildAt;
    ctx.snapshot.world.base.siteValidated = true;
    ctx.snapshot.world.base.shelterFootprint = { width: 5, length: 5, height: 3 };

    await performAndApply(ctx, {
      type: "dig",
      structure: "dugout_shelter",
      at: buildAt
    });

    await performAndApply(ctx, {
      type: "build",
      structure: "basic_shelter",
      at: buildAt
    });

    await performAndApply(ctx, {
      type: "dig",
      structure: "exit_stairs",
      at: layout.stairs
    });

    ctx.snapshot.world.base.lastShelter = buildAt;
    ctx.snapshot.world.lastSafeShelter = buildAt;

    return {
      ok: true,
      summary: `Built a dugout shelter with a roof and exit stairs near ${player.username} at ${buildAt.x}, ${buildAt.y}, ${buildAt.z}.`,
      events: [makeEvent("structure_built", { structure: "basic_shelter", at: buildAt })]
    };
  },

  async gather_wood(ctx) {
    const woodNearby = ctx.snapshot.world.nearbyResources.filter((item) => item === "oak_log").length;
    const node = nearestResourceNode(ctx.snapshot, "oak_log");
    if (woodNearby === 0) {
      if (node) {
        if (distance(ctx.snapshot.bot.position, node.position) > 3) {
          await performAndApply(ctx, {
            type: "move",
            destination: node.position,
            reason: "gather_wood:approach_node"
          });
          return {
            ok: true,
            summary: `Moved toward a known tree at ${node.position.x}, ${node.position.y}, ${node.position.z} to continue stocking shelter wood.`
          };
        }
        await performAndApply(ctx, {
          type: "gather",
          resource: "oak_log",
          count: 6
        });
        return {
          ok: true,
          summary: "Gathered oak logs from a previously identified tree cluster.",
          events: [makeEvent("item_gathered", { item: "oak_log", count: 6 })]
        };
      }
      return { ok: false, summary: "No nearby wood detected." };
    }
    const count = Math.min(6, woodNearby);
    await performAndApply(ctx, {
      type: "gather",
      resource: "oak_log",
      count
    });
    return {
      ok: true,
      summary: `Gathered ${count} oak logs.`,
      events: [makeEvent("item_gathered", { item: "oak_log", count })]
    };
  },

  async gather_food(ctx) {
    const berryNearby = ctx.snapshot.world.nearbyResources.includes("sweet_berry_bush");
    const alreadyFed = stockedFood(ctx.snapshot).length > 0;

    if (berryNearby) {
      await performAndApply(ctx, {
        type: "gather",
        resource: "berry",
        count: 4
      });
    }

    if (ctx.snapshot.bot.hunger <= 16 && (berryNearby || alreadyFed)) {
      await performAndApply(ctx, {
        type: "eat",
        preferredItems: [...ediblePreference]
      });
      return {
        ok: true,
        summary: berryNearby ? "Gathered food and ate to recover hunger." : "Ate stocked food to recover hunger.",
        events: [makeEvent("item_gathered", { item: berryNearby ? "berry" : "stored_food", count: berryNearby ? 4 : 1 })]
      };
    }

    if (!berryNearby && !alreadyFed) {
      return { ok: false, summary: "No nearby berries or stocked food available." };
    }

    return {
      ok: true,
      summary: berryNearby ? "Gathered nearby food." : "Food is already stocked for later use.",
      events: [makeEvent("item_gathered", { item: "berry", count: 4 })]
    };
  },

  async gather_stone(ctx) {
    await performAndApply(ctx, {
      type: "gather",
      resource: "cobblestone",
      count: 16
    });
    return {
      ok: true,
      summary: "Gathered nearby stone for upgraded tools and shelter work.",
      events: [makeEvent("item_gathered", { item: "cobblestone", count: 16 })]
    };
  },

  async gather_wool(ctx) {
    const woolCount = countInventory(ctx.snapshot, "white_wool");
    if (woolCount >= 3) {
      return { ok: true, summary: "Enough wool is already stocked for a bed." };
    }

    await performAndApply(ctx, {
      type: "hunt",
      mob: "sheep",
      item: "white_wool",
      count: 3 - woolCount
    });
    return {
      ok: true,
      summary: "Gathered wool from nearby sheep for a bed.",
      events: [makeEvent("item_gathered", { item: "white_wool", count: 3 - woolCount })]
    };
  },

  async craft_basic_tools(ctx) {
    const woodLogs = countInventory(ctx.snapshot, "oak_log");
    const plankCount = countInventory(ctx.snapshot, "oak_planks");
    const woodCount = woodLogs + plankCount;
    const stoneCount = countInventory(ctx.snapshot, "cobblestone");
    const anchor = ctx.snapshot.world.base.anchor ?? ctx.snapshot.players[0]?.position ?? ctx.snapshot.bot.position;
    const layout = starterBaseLayout(anchor);

    if (woodCount < 4) {
      return { ok: false, summary: "Not enough wood to establish crafting before tool work." };
    }

    await craftOperations(ctx, "oak_planks", Math.min(woodLogs, Math.max(0, Math.ceil((16 - plankCount) / 4))));
    await craftIfMissing(ctx, "crafting_table", 1);

    if (!ctx.snapshot.world.base.craftingTable) {
      await performAndApply(ctx, {
        type: "place",
        item: "crafting_table",
        at: layout.craftingTable
      });
      ctx.snapshot.world.base.craftingTable = layout.craftingTable;
    }
    if (!ctx.snapshot.world.base.chest && woodCount >= 8) {
      await craftIfMissing(ctx, "chest", 1);
      await performAndApply(ctx, {
        type: "place",
        item: "chest",
        at: layout.chest
      });
      ctx.snapshot.world.base.chest = layout.chest;
    }

    await craftOperations(ctx, "stick", Math.max(0, Math.ceil((8 - countInventory(ctx.snapshot, "stick")) / 4)));
    await craftIfMissing(ctx, "wooden_pickaxe", 1);
    await craftIfMissing(ctx, "wooden_axe", 1);
    await craftIfMissing(ctx, "wooden_shovel", 1);
    ensureToolState(ctx, ["wooden_pickaxe", "wooden_axe", "wooden_shovel"]);

    if (stoneCount >= 11) {
      await craftIfMissing(ctx, "stone_pickaxe", 1);
      await craftIfMissing(ctx, "stone_axe", 1);
      await craftIfMissing(ctx, "stone_shovel", 1);
      ensureToolState(ctx, ["stone_pickaxe", "stone_axe", "stone_shovel"]);
    }

    return {
      ok: true,
      summary:
        stoneCount >= 11
          ? "Established the crafting area and crafted wooden and stone starter tools."
          : "Established the crafting area and crafted wooden starter tools."
    };
  },

  async prepare_bed(ctx) {
    const woolCount = countInventory(ctx.snapshot, "white_wool");
    const woodLogs = countInventory(ctx.snapshot, "oak_log");
    const plankCount = countInventory(ctx.snapshot, "oak_planks");
    const woodCount = woodLogs + plankCount;
    const anchor = ctx.snapshot.world.base.anchor ?? ctx.snapshot.players[0]?.position ?? ctx.snapshot.bot.position;
    const layout = starterBaseLayout(anchor);

    if (woolCount < 3) {
      return { ok: false, summary: "Need at least 3 wool to craft a bed." };
    }
    if (woodCount < 3) {
      return { ok: false, summary: "Need more wood to craft a bed." };
    }

    await craftOperations(ctx, "oak_planks", Math.min(woodLogs, Math.max(0, Math.ceil((3 - plankCount) / 4))));
    await craftIfMissing(ctx, "white_bed", 1);

    const bedAt = ctx.snapshot.world.base.bed ?? layout.bed;
    await performAndApply(ctx, {
      type: "place",
      item: "white_bed",
      at: bedAt
    });
    ctx.snapshot.world.base.bed = bedAt;

    return {
      ok: true,
      summary: "Crafted and placed a bed in the shelter."
    };
  },

  async prepare_starter_utilities(ctx) {
    const anchor = ctx.snapshot.world.base.anchor ?? ctx.snapshot.players[0]?.position ?? ctx.snapshot.bot.position;
    const layout = starterBaseLayout(anchor);
    const stoneCount = countInventory(ctx.snapshot, "cobblestone");
    const foodBefore = stockedFood(ctx.snapshot).length;
    let preparedFurnace = false;
    let stabilizedFood = false;

    if (!ctx.snapshot.world.base.furnace && stoneCount >= 8) {
      await craftIfMissing(ctx, "furnace", 1);
      await performAndApply(ctx, {
        type: "place",
        item: "furnace",
        at: layout.furnace
      });
      ctx.snapshot.world.base.furnace = layout.furnace;
      preparedFurnace = true;
    }

    const berryNearby = ctx.snapshot.world.nearbyResources.includes("sweet_berry_bush");
    if (berryNearby && foodBefore === 0) {
      await performAndApply(ctx, {
        type: "gather",
        resource: "berry",
        count: 4
      });
    }

    if (ctx.snapshot.bot.hunger <= 16 && stockedFood(ctx.snapshot).length > 0) {
      await performAndApply(ctx, {
        type: "eat",
        preferredItems: [...ediblePreference]
      });
      stabilizedFood = true;
    } else if (stockedFood(ctx.snapshot).length > 0 || berryNearby) {
      stabilizedFood = true;
    }

    if (!preparedFurnace && !stabilizedFood) {
      return { ok: false, summary: "Starter utilities are blocked: not enough stone for a furnace and no food stabilization available." };
    }

    return {
      ok: true,
      summary: [
        preparedFurnace ? "Placed a furnace in the starter shelter." : null,
        stabilizedFood ? "Stabilized first-night food recovery around the shelter." : null
      ]
        .filter(Boolean)
        .join(" ")
    };
  },

  async discover_inspiration(ctx) {
    const candidates = discoverInspirationCandidates(ctx.snapshot, ctx.config);
    const existing = new Map(ctx.snapshot.inspiration.cachedCandidates.map((candidate) => [candidate.candidateId, candidate]));
    for (const candidate of candidates) {
      existing.set(candidate.candidateId, candidate);
    }
    ctx.snapshot.inspiration.cachedCandidates = Array.from(existing.values());
    ctx.snapshot.inspiration.pendingCandidateId = ctx.snapshot.inspiration.cachedCandidates[0]?.candidateId ?? null;

    return {
      ok: true,
      summary:
        ctx.snapshot.inspiration.cachedCandidates.length > 0
          ? `Discovered ${ctx.snapshot.inspiration.cachedCandidates.length} inspiration candidates from approved sources.`
          : "No inspiration candidates were available from approved sources."
    };
  },

  async translate_build_brief(ctx) {
    const translatedIds = new Set(ctx.snapshot.inspiration.acceptedBuildBriefs.map((brief) => brief.candidateId));
    const candidate =
      ctx.snapshot.inspiration.cachedCandidates.find((entry) => entry.candidateId === ctx.snapshot.inspiration.pendingCandidateId) ??
      ctx.snapshot.inspiration.cachedCandidates.find((entry) => !translatedIds.has(entry.candidateId));
    if (!candidate) {
      return { ok: false, summary: "No inspiration candidate is ready for translation." };
    }

    const brief = translateCandidateToBuildBrief(candidate, ctx.snapshot);
    ctx.snapshot.inspiration.acceptedBuildBriefs = [
      ...ctx.snapshot.inspiration.acceptedBuildBriefs.filter((entry) => entry.briefId !== brief.briefId),
      brief
    ];
    ctx.snapshot.inspiration.pendingCandidateId = null;
    ctx.snapshot.inspiration.pendingBriefId = brief.briefId;

    return {
      ok: true,
      summary: `Translated ${candidate.sourceTitle} into a ${brief.structureType.replace(/_/g, " ")} build brief.`
    };
  },

  async select_expansion_project(ctx) {
    const preferredBrief = findBrief(ctx.snapshot, ctx.snapshot.inspiration.pendingBriefId);
    const brief =
      (preferredBrief?.riskTier === "noncritical" && preferredBrief.approvalStatus !== "built" ? preferredBrief : null) ??
      ctx.snapshot.inspiration.acceptedBuildBriefs.find(
        (entry) =>
          entry.riskTier === "noncritical" &&
          entry.approvalStatus !== "built" &&
          isUnlockedForQueue(ctx.snapshot, entry.structureType) &&
          entry.briefId !== ctx.snapshot.inspiration.activeProject?.briefId &&
          findQueuedProjectIndex(ctx.snapshot, entry.briefId) === -1
      ) ??
      null;
    if (!brief) {
      return { ok: false, summary: "No translated noncritical build brief is ready to queue." };
    }

    const project: BuildProject = {
      projectId: `project-${brief.briefId}`,
      briefId: brief.briefId,
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: brief.buildPhases[0]?.id ?? null,
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const existingIndex = findQueuedProjectIndex(ctx.snapshot, brief.briefId);
    if (existingIndex >= 0) {
      ctx.snapshot.inspiration.projectQueue[existingIndex] = project;
    } else {
      ctx.snapshot.inspiration.projectQueue = [...ctx.snapshot.inspiration.projectQueue, project];
    }
    ctx.snapshot.inspiration.pendingBriefId = null;

    return {
      ok: true,
      summary: `Queued ${brief.structureType.replace(/_/g, " ")} in the inspired town build queue.`
    };
  },

  async choose_expansion_site(ctx) {
    const project = ensureActiveProject(ctx.snapshot);
    const anchor = ctx.snapshot.world.base.anchor;
    const brief = findBrief(ctx.snapshot, project?.briefId ?? null);
    if (!project || !anchor || !brief) {
      return { ok: false, summary: "Cannot choose an expansion site without an active project, base anchor, and brief." };
    }

    const sitePlan = chooseExpansionSite(ctx.snapshot, anchor, brief);
    const site = sitePlan.site;
    await performAndApply(ctx, {
      type: "move",
      destination: site,
      reason: "choose_expansion_site"
    });
    const existingZone = ctx.snapshot.world.base.townZones.find((zone) => zone.zoneId === sitePlan.zone.zoneId);
    ctx.snapshot.world.base.townZones = existingZone
      ? ctx.snapshot.world.base.townZones.map((zone) => (zone.zoneId === sitePlan.zone.zoneId ? sitePlan.zone : zone))
      : [...ctx.snapshot.world.base.townZones, sitePlan.zone];
    updateProject(ctx.snapshot, {
      site,
      zoneId: sitePlan.zone.zoneId,
      siteReason: sitePlan.siteReason,
      status: "building"
    });

    return {
      ok: true,
      summary: `Expansion site selected at ${site.x}, ${site.y}, ${site.z} for ${brief.structureType.replace(/_/g, " ")} in ${sitePlan.zone.kind.replace(/_/g, " ")}.`
    };
  },

  async reserve_project_materials(ctx) {
    const project = ensureActiveProject(ctx.snapshot);
    const brief = findBrief(ctx.snapshot, project?.briefId ?? null);
    if (!project || !brief) {
      return { ok: false, summary: "No active inspired project is ready for material reservations." };
    }

    const phaseId = nextPendingPhaseId(project, brief);
    if (!phaseId) {
      return { ok: false, summary: "No active build phase needs materials right now." };
    }

    const requirements = buildPhaseRequirements(brief, phaseId);
    if (requirements.length === 0) {
      return {
        ok: true,
        summary: `The ${phaseId} phase for ${brief.structureType.replace(/_/g, " ")} does not need staged materials.`
      };
    }

    const target = ctx.snapshot.world.base.chest ?? ctx.snapshot.world.base.anchor ?? project.site ?? null;
    const now = new Date().toISOString();
    const staged: string[] = [];
    const shortages: string[] = [];

    for (const requirement of requirements) {
      const available = inventoryCountForRequirement(ctx.snapshot, requirement.item);
      const reservedCount = Math.min(available, requirement.count);
      const shortfallCount = Math.max(0, requirement.count - reservedCount);
      upsertReservation(ctx.snapshot, {
        reservationId: `reservation-${project.projectId}-${phaseId}-${requirement.item}`,
        projectId: project.projectId,
        briefId: brief.briefId,
        phaseId,
        item: requirement.item,
        requiredCount: requirement.count,
        reservedCount,
        shortfallCount,
        target,
        status: shortfallCount > 0 ? "short" : "planned",
        createdAt: now,
        updatedAt: now
      });

      if (shortfallCount > 0) {
        shortages.push(`${shortfallCount} more ${requirement.item.replace(/_/g, " ")}`);
      } else {
        staged.push(`${requirement.count} ${requirement.item.replace(/_/g, " ")}`);
      }
    }

    return {
      ok: true,
      summary:
        shortages.length > 0
          ? `Staged ${staged.join(", ") || "partial materials"} for ${brief.structureType.replace(/_/g, " ")} and still need ${shortages.join(", ")} before ${phaseId}.`
          : `Reserved ${staged.join(", ")} at the base for the ${phaseId} phase of ${brief.structureType.replace(/_/g, " ")}.`
    };
  },

  async mark_supply_route(ctx) {
    const project = ensureActiveProject(ctx.snapshot);
    const brief = findBrief(ctx.snapshot, project?.briefId ?? null);
    const anchor = ctx.snapshot.world.base.anchor;
    if (!project || !project.site || !brief || !anchor) {
      return { ok: false, summary: "Need a base anchor and active project site before marking a supply route." };
    }

    if (hasSupplyRoute(ctx.snapshot, project.projectId)) {
      return { ok: true, summary: "A supply route to the active project is already marked." };
    }

    const markerPositions = routeMarkerPositions(anchor, project.site);
    const markerItem = countInventory(ctx.snapshot, "oak_planks") >= markerPositions.length ? "oak_planks" : "cobblestone";
    for (const marker of markerPositions) {
      if (countInventory(ctx.snapshot, markerItem) > 0) {
        await performAndApply(ctx, {
          type: "place",
          item: markerItem,
          at: marker
        });
      } else {
        await performAndApply(ctx, {
          type: "move",
          destination: marker,
          reason: "mark_supply_route"
        });
      }
    }

    ctx.snapshot.world.base.logistics.supplyRoutes = [
      ...ctx.snapshot.world.base.logistics.supplyRoutes.filter((route) => route.projectId !== project.projectId),
      {
        routeId: `route-${project.projectId}`,
        projectId: project.projectId,
        briefId: brief.briefId,
        kind: "base_to_project",
        markerItem,
        from: anchor,
        to: project.site,
        markerPositions,
        corridorItem: null,
        corridorPositions: [],
        corridorCompletedAt: null,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    ];

    return {
      ok: true,
      summary: `Marked a starter supply route from the base to the ${brief.structureType.replace(/_/g, " ")} site with ${markerPositions.length} guide markers.`
    };
  },

  async expand_storage(ctx) {
    const anchor = ctx.snapshot.world.base.anchor;
    if (!anchor) {
      return { ok: false, summary: "Cannot expand storage before the base anchor is established." };
    }

    if (ctx.snapshot.world.base.logistics.storageAnnexes.length > 0 || ctx.snapshot.world.nearbyStructures.includes("storage_annex")) {
      return { ok: true, summary: "Storage is already expanded with a dedicated annex." };
    }

    if (!ctx.snapshot.world.base.chest) {
      return { ok: false, summary: "Need a starter chest before expanding into a storage annex." };
    }

    if (countInventory(ctx.snapshot, "oak_log", "oak_planks") < 21) {
      return { ok: false, summary: "Need at least 21 wood blocks ready before building a storage annex." };
    }

    const annexAnchor = offset(anchor, 4, 0, 1);
    await performAndApply(ctx, {
      type: "build",
      structure: "storage_annex",
      at: annexAnchor,
      phase: "frame"
    });
    await performAndApply(ctx, {
      type: "build",
      structure: "storage_annex",
      at: annexAnchor,
      phase: "stockpile"
    });

    if (!ctx.snapshot.world.base.logistics.storageAnnexes.some((entry) => entry.x === annexAnchor.x && entry.y === annexAnchor.y && entry.z === annexAnchor.z)) {
      ctx.snapshot.world.base.logistics.storageAnnexes = [...ctx.snapshot.world.base.logistics.storageAnnexes, annexAnchor];
    }
    ctx.snapshot.world.base.logistics.lastStorageExpansionAt = new Date().toISOString();

    return {
      ok: true,
      summary: `Expanded storage with a dedicated annex at ${annexAnchor.x}, ${annexAnchor.y}, ${annexAnchor.z}.`,
      events: [makeEvent("structure_built", { structure: "storage_annex", at: annexAnchor })]
    };
  },

  async restock_town_services(ctx) {
    const shortfalls = stockShortfalls(ctx.snapshot, serviceStockTargets(ctx.snapshot));
    if (shortfalls.length === 0) {
      return { ok: true, summary: "Town services are already stocked with their current base reserves." };
    }

    if (!ctx.snapshot.world.base.chest) {
      return { ok: false, summary: "Need a base chest before restocking service buildings." };
    }

    const breadShortfall = shortfalls.find((entry) => entry.item === "bread");
    if (breadShortfall) {
      const craftableBread = Math.floor(countInventory(ctx.snapshot, "wheat") / 3);
      if (craftableBread > 0) {
        await craftOperations(ctx, "bread", Math.min(craftableBread, breadShortfall.shortfall));
      }
    }

    const depositNames = shortfalls.flatMap((entry) => inventoryNamesForReservationItem(entry.item));
    const deposited = await depositNamedItemsToStorage(ctx, depositNames);
    const remaining = stockShortfalls(ctx.snapshot, serviceStockTargets(ctx.snapshot));

    if (remaining.length > 0) {
      return {
        ok: false,
        summary: `Service restock is still short on ${remaining.map((entry) => `${entry.shortfall} ${entry.item.replace(/_/g, " ")}`).join(", ")}.`
      };
    }

    return {
      ok: true,
      summary: `Restocked town services from base storage with ${Object.keys(deposited).join(", ")}.`
    };
  },

  async refill_civic_supplies(ctx) {
    const currentShortfalls = stockShortfalls(ctx.snapshot, civicSupplyTargets(ctx.snapshot));
    if (currentShortfalls.length === 0) {
      return { ok: true, summary: "Civic supplies are already stable for ongoing town operations." };
    }

    if (!ctx.snapshot.world.base.chest) {
      return { ok: false, summary: "Need a base chest before refilling civic supplies." };
    }

    const woodShortfall = currentShortfalls.find((entry) => entry.item === "oak_log");
    if (woodShortfall && inventoryCountForRequirement(ctx.snapshot, "oak_log") < woodShortfall.shortfall) {
      await performAndApply(ctx, {
        type: "gather",
        resource: "oak_log",
        count: Math.min(3, woodShortfall.shortfall)
      });
    }

    const stoneShortfall = currentShortfalls.find((entry) => entry.item === "cobblestone");
    if (stoneShortfall && inventoryCountForRequirement(ctx.snapshot, "cobblestone") < stoneShortfall.shortfall) {
      await performAndApply(ctx, {
        type: "gather",
        resource: "cobblestone",
        count: Math.min(4, stoneShortfall.shortfall)
      });
    }

    const deposited = await depositNamedItemsToStorage(ctx, ["oak_log", "oak_planks", "cobblestone"]);
    const remaining = stockShortfalls(ctx.snapshot, civicSupplyTargets(ctx.snapshot));
    if (remaining.length > 0) {
      return {
        ok: false,
        summary: `Civic supplies are still short on ${remaining.map((entry) => `${entry.shortfall} ${entry.item.replace(/_/g, " ")}`).join(", ")} after this refill cycle.`
      };
    }

    return {
      ok: true,
      summary: `Refilled civic supplies into storage with ${Object.keys(deposited).join(", ")}.`
    };
  },

  async build_supply_corridor(ctx) {
    const project = ensureActiveProject(ctx.snapshot);
    const anchor = ctx.snapshot.world.base.anchor;
    if (!project || !project.site || !anchor) {
      return { ok: false, summary: "Need an anchored base and active project site before building a supply corridor." };
    }

    const route = getSupplyRoute(ctx.snapshot, project.projectId);
    if (!route) {
      return { ok: false, summary: "Mark the supply route before trying to build its corridor." };
    }
    if (route.corridorCompletedAt) {
      return { ok: true, summary: "A physical supply corridor is already in place for the active project." };
    }

    const path = corridorPositions(anchor, project.site).slice(0, 12);
    const corridorItem = countInventory(ctx.snapshot, "cobblestone") >= path.length ? "cobblestone" : "oak_planks";
    if (countInventory(ctx.snapshot, corridorItem) < path.length) {
      return { ok: false, summary: `Need ${path.length} ${corridorItem.replace(/_/g, " ")} to lay the first supply corridor.` };
    }

    for (const target of path) {
      await performAndApply(ctx, {
        type: "place",
        item: corridorItem,
        at: target
      });
    }

    ctx.snapshot.world.base.logistics.supplyRoutes = ctx.snapshot.world.base.logistics.supplyRoutes.map((entry) =>
      entry.projectId === project.projectId
        ? {
            ...entry,
            corridorItem,
            corridorPositions: path,
            corridorCompletedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          }
        : entry
    );

    return {
      ok: true,
      summary: `Built a starter ${corridorItem.replace(/_/g, " ")} corridor with ${path.length} segments toward the active project.`,
      events: [makeEvent("structure_built", { structure: "supply_corridor", at: path[0] ?? anchor })]
    };
  },

  async stage_reserved_materials(ctx) {
    const project = ensureActiveProject(ctx.snapshot);
    const brief = findBrief(ctx.snapshot, project?.briefId ?? null);
    if (!project || !brief) {
      return { ok: false, summary: "No active inspired project is ready for storage staging." };
    }

    const phaseId = nextPendingPhaseId(project, brief);
    if (!phaseId) {
      return { ok: false, summary: "No active build phase needs staging right now." };
    }

    const reservations = ctx.snapshot.world.base.logistics.materialReservations.filter(
      (reservation) => reservation.projectId === project.projectId && reservation.phaseId === phaseId
    );
    if (reservations.length === 0) {
      return { ok: false, summary: "Reserve the next build materials before trying to stage them." };
    }

    const target = ctx.snapshot.world.base.chest ?? ctx.snapshot.world.base.anchor;
    if (!target) {
      return { ok: false, summary: "No storage target is available for staged materials." };
    }

    const toDeposit = reservations
      .flatMap((reservation) => inventoryNamesForReservationItem(reservation.item))
      .filter((item, index, all) => all.indexOf(item) === index)
      .filter((item) => countInventory(ctx.snapshot, item) > 0);

    if (toDeposit.length === 0) {
      return { ok: true, summary: "Reserved materials are already staged or not currently carried." };
    }

    const deposited = toDeposit.map((item) => ({
      item,
      count: countInventory(ctx.snapshot, item)
    }));

    await performAndApply(ctx, {
      type: "deposit",
      target,
      items: toDeposit
    });

    for (const item of deposited) {
      updateStorageLedger(ctx.snapshot, item.item, item.count);
    }

    ctx.snapshot.world.base.logistics.materialReservations = ctx.snapshot.world.base.logistics.materialReservations.map((reservation) => {
      if (reservation.projectId !== project.projectId || reservation.phaseId !== phaseId) {
        return reservation;
      }
      const stagedCount = Math.min(carriedOrStoredCount(ctx.snapshot, reservation.item), reservation.requiredCount);
      const shortfallCount = Math.max(0, reservation.requiredCount - stagedCount);
      return {
        ...reservation,
        reservedCount: stagedCount,
        shortfallCount,
        status: shortfallCount > 0 ? "short" : "staged",
        updatedAt: new Date().toISOString()
      };
    });

    return {
      ok: true,
      summary: `Staged reserved materials into base storage for the ${phaseId} phase of ${brief.structureType.replace(/_/g, " ")}.`,
      events: [makeEvent("item_deposited", { items: toDeposit, reason: "stage_reserved_materials" })]
    };
  },

  async load_reserved_materials(ctx) {
    const project = ensureActiveProject(ctx.snapshot);
    const brief = findBrief(ctx.snapshot, project?.briefId ?? null);
    if (!project || !brief) {
      return { ok: false, summary: "No active inspired project is ready for material loading." };
    }

    const phaseId = nextPendingPhaseId(project, brief);
    const target = ctx.snapshot.world.base.chest ?? ctx.snapshot.world.base.anchor;
    if (!phaseId || !target) {
      return { ok: false, summary: "Need an active build phase and storage target before loading reserved materials." };
    }

    const reservations = ctx.snapshot.world.base.logistics.materialReservations.filter(
      (reservation) => reservation.projectId === project.projectId && reservation.phaseId === phaseId
    );
    if (reservations.length === 0) {
      return { ok: false, summary: "No reserved materials are staged for loading yet." };
    }

    const requested = reservations
      .map((reservation) => ({
        names: inventoryNamesForReservationItem(reservation.item),
        count: Math.max(0, reservation.requiredCount - inventoryCountForRequirement(ctx.snapshot, reservation.item))
      }))
      .flatMap((entry) => {
        let remaining = entry.count;
        return entry.names
          .map((name) => {
            const available = storageCount(ctx.snapshot, name);
            const taken = Math.min(available, remaining);
            remaining -= taken;
            return taken > 0 ? { name, count: taken } : null;
          })
          .filter(Boolean) as Array<{ name: string; count: number }>;
      });

    if (requested.length === 0) {
      return { ok: true, summary: "Reserved materials are already loaded or no staged stock is available yet." };
    }

    await performAndApply(ctx, {
      type: "withdraw",
      target,
      items: requested
    });

    for (const request of requested) {
      updateStorageLedger(ctx.snapshot, request.name, -request.count);
    }

    ctx.snapshot.world.base.logistics.materialReservations = ctx.snapshot.world.base.logistics.materialReservations.map((reservation) => {
      if (reservation.projectId !== project.projectId || reservation.phaseId !== phaseId) {
        return reservation;
      }
      const loadedCount = Math.min(inventoryCountForRequirement(ctx.snapshot, reservation.item), reservation.requiredCount);
      const shortfallCount = Math.max(0, reservation.requiredCount - loadedCount);
      return {
        ...reservation,
        reservedCount: loadedCount,
        shortfallCount,
        status: shortfallCount > 0 ? "staged" : "fulfilled",
        updatedAt: new Date().toISOString()
      };
    });

    return {
      ok: true,
      summary: `Loaded staged materials from storage for the ${phaseId} phase of ${brief.structureType.replace(/_/g, " ")}.`
    };
  },

  async prepare_foundation(ctx) {
    const project = ensureActiveProject(ctx.snapshot);
    const brief = findBrief(ctx.snapshot, project?.briefId ?? null);
    if (!project || !project.site || !brief) {
      return { ok: false, summary: "No active inspired project site is ready for foundation work." };
    }

    await performAndApply(ctx, {
      type: "move",
      destination: project.site,
      reason: "prepare_foundation"
    });
    const completedPhaseIds = [...new Set([...project.completedPhaseIds, "foundation"])];
    updateProject(ctx.snapshot, {
      completedPhaseIds,
      currentPhaseId: nextPendingPhaseId({ ...project, completedPhaseIds }, brief)
    });

    return {
      ok: true,
      summary: `Prepared the foundation area for ${brief.structureType.replace(/_/g, " ")} at ${project.site.x}, ${project.site.y}, ${project.site.z}.`
    };
  },

  async build_from_brief_phase(ctx) {
    const project = ensureActiveProject(ctx.snapshot);
    const brief = findBrief(ctx.snapshot, project?.briefId ?? null);
    if (!project || !project.site || !brief) {
      return { ok: false, summary: "No active inspired project is ready for phased building." };
    }

    const phaseId = nextPendingPhaseId(project, brief);
    if (!phaseId) {
      return { ok: true, summary: "Inspired build project is already complete." };
    }

    const requirements = buildPhaseRequirements(brief, phaseId);
    for (const requirement of requirements) {
      if (inventoryCountForRequirement(ctx.snapshot, requirement.item) < requirement.count) {
        return {
          ok: false,
          summary: `Need at least ${requirement.count} ${requirement.item.replace(/_/g, " ")} ready before the ${phaseId} phase of ${brief.structureType.replace(/_/g, " ")}.`
        };
      }
    }

    await executeInspiredBuildPhase(ctx, brief, project, phaseId);

    const completedPhaseIds = [...new Set([...project.completedPhaseIds, phaseId])];
    const nextPhaseId = nextPendingPhaseId({ ...project, completedPhaseIds }, brief);
    ctx.snapshot.world.base.logistics.materialReservations = ctx.snapshot.world.base.logistics.materialReservations.map((reservation) =>
      reservation.projectId === project.projectId && reservation.phaseId === phaseId
        ? {
            ...reservation,
            status: "fulfilled",
            shortfallCount: 0,
            updatedAt: new Date().toISOString()
          }
        : reservation
    );
    updateProject(ctx.snapshot, {
      completedPhaseIds,
      currentPhaseId: nextPhaseId,
      status: nextPhaseId ? "building" : "completed"
    });

    if (!nextPhaseId) {
      rememberBuiltStyle(ctx.snapshot, brief);
      if (brief.structureType === "storage_annex" && !ctx.snapshot.world.base.logistics.storageAnnexes.some((entry) => entry.x === project.site!.x && entry.y === project.site!.y && entry.z === project.site!.z)) {
        ctx.snapshot.world.base.logistics.storageAnnexes = [...ctx.snapshot.world.base.logistics.storageAnnexes, project.site as Vec3];
        ctx.snapshot.world.base.logistics.lastStorageExpansionAt = new Date().toISOString();
      }
      if (project.zoneId) {
        ctx.snapshot.world.base.townZones = ctx.snapshot.world.base.townZones.map((zone) =>
          zone.zoneId === project.zoneId
            ? {
                ...zone,
                structures: [...new Set([...zone.structures, brief.structureType])],
                updatedAt: new Date().toISOString()
              }
            : zone
        );
      }
      ctx.snapshot.inspiration.acceptedBuildBriefs = ctx.snapshot.inspiration.acceptedBuildBriefs.map((entry) =>
        entry.briefId === brief.briefId ? { ...entry, approvalStatus: "built" } : entry
      );
      ctx.snapshot.inspiration.activeProject = null;
      return {
        ok: true,
        summary: `Completed the inspired ${brief.structureType.replace(/_/g, " ")} project.`,
        events: [makeEvent("structure_built", { structure: brief.structureType, at: project.site })]
      };
    }

    return {
      ok: true,
      summary: `Completed the ${phaseId} phase for the inspired ${brief.structureType.replace(/_/g, " ")} build.`
    };
  }
};

export async function executeSkill(
  skill: SkillName,
  ctx: SkillContext
): Promise<SkillResult> {
  return skillMap[skill](ctx);
}
