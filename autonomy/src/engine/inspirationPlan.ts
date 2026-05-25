import type { BuildBrief, BuildProject, InspirationCandidate, RuntimeSnapshot, SkillName, TownZone, Vec3 } from "../types.ts";

type InspirationDecision = {
  skill: SkillName;
  subgoals: string[];
};

type StockTarget = {
  item: string;
  count: number;
};

function pickCandidate(snapshot: RuntimeSnapshot): InspirationCandidate | null {
  const recentStyles = new Set(snapshot.inspiration.recentStyleTags);
  const recentTypes = new Set(snapshot.inspiration.recentStructureTypes);
  const translated = new Set(snapshot.inspiration.acceptedBuildBriefs.map((brief) => brief.candidateId));
  const sorted = [...snapshot.inspiration.cachedCandidates].sort((left, right) => {
    const leftRank = left.discoveryMethod === "curated" ? 0 : 1;
    const rightRank = right.discoveryMethod === "curated" ? 0 : 1;
    return leftRank - rightRank;
  });

  for (const candidate of sorted) {
    if (translated.has(candidate.candidateId)) {
      continue;
    }
    if (candidate.styleTags.some((tag) => recentStyles.has(tag))) {
      continue;
    }
    if (candidate.structureTypeHints.some((tag) => recentTypes.has(tag.replace(/-/g, "_")))) {
      continue;
    }
    return candidate;
  }

  return sorted.find((candidate) => !translated.has(candidate.candidateId)) ?? null;
}

function pickBrief(snapshot: RuntimeSnapshot): BuildBrief | null {
  const inUse = new Set([
    snapshot.inspiration.activeProject?.briefId,
    ...snapshot.inspiration.projectQueue.map((project) => project.briefId)
  ]);
  const builtTypes = new Set(
    snapshot.inspiration.acceptedBuildBriefs
      .filter((brief) => brief.approvalStatus === "built")
      .map((brief) => brief.structureType)
  );
  const briefs = snapshot.inspiration.acceptedBuildBriefs.filter((brief) => {
    return (
      brief.riskTier === "noncritical" &&
      brief.approvalStatus !== "built" &&
      !inUse.has(brief.briefId) &&
      isStructureUnlocked(brief.structureType, builtTypes)
    );
  });

  const preferred = briefs
    .filter((brief) => {
      return (
        !brief.styleTags.some((tag) => snapshot.inspiration.recentStyleTags.includes(tag)) &&
        !snapshot.inspiration.recentStructureTypes.includes(brief.structureType)
      );
    })
    .sort((left, right) => briefPriorityScore(snapshot, left) - briefPriorityScore(snapshot, right));

  return preferred[0] ?? briefs.sort((left, right) => briefPriorityScore(snapshot, left) - briefPriorityScore(snapshot, right))[0] ?? null;
}

function isStructureUnlocked(structureType: string, builtTypes: Set<string>): boolean {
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
  if (structureType === "garden_wall") {
    return builtTypes.has("storage_annex") && builtTypes.has("market_stall");
  }
  if (structureType === "cottage") {
    return builtTypes.has("storage_annex") && builtTypes.has("market_stall");
  }
  if (structureType === "town_house") {
    return builtTypes.has("storage_annex") && builtTypes.has("market_stall") && builtTypes.has("cottage");
  }
  return true;
}

type SitePlan = {
  site: Vec3;
  zone: TownZone;
  siteReason: string;
};

function zoneKindForStructure(structureType: string): TownZone["kind"] {
  switch (structureType) {
    case "watchtower":
      return "defense_edge";
    case "market_stall":
    case "workshop":
    case "smithy":
    case "bakery":
      return "market_lane";
    case "storage_annex":
      return "storage_row";
    case "garden_wall":
      return "garden_band";
    case "town_house":
    case "cottage":
      return "residential_ring";
    default:
      return "civic_core";
  }
}

function offsetForZone(kind: TownZone["kind"], structureType: string): { x: number; z: number } {
  if (kind === "defense_edge") {
    return { x: 14, z: 0 };
  }
  if (kind === "market_lane") {
    return { x: 8, z: 6 };
  }
  if (kind === "storage_row") {
    return { x: 5, z: 2 };
  }
  if (kind === "garden_band") {
    return { x: 9, z: -5 };
  }
  if (kind === "residential_ring") {
    return { x: 6, z: 10 };
  }
  return structureType === "hall" ? { x: 10, z: 3 } : { x: 9, z: 4 };
}

function frontageIndexForKind(snapshot: RuntimeSnapshot, kind: TownZone["kind"], pendingStructureType: string): number {
  const builtCount = snapshot.inspiration.acceptedBuildBriefs.filter(
    (brief) => brief.approvalStatus === "built" && zoneKindForStructure(brief.structureType) === kind
  ).length;
  const activeCount = [
    snapshot.inspiration.activeProject,
    ...snapshot.inspiration.projectQueue
  ].filter((project): project is BuildProject => Boolean(project))
    .map((project) => snapshot.inspiration.acceptedBuildBriefs.find((brief) => brief.briefId === project.briefId))
    .filter((brief): brief is BuildBrief => Boolean(brief))
    .filter((brief) => zoneKindForStructure(brief.structureType) === kind && brief.structureType !== pendingStructureType).length;
  return builtCount + activeCount;
}

function builtCountForZoneKind(snapshot: RuntimeSnapshot, kind: TownZone["kind"]): number {
  return snapshot.inspiration.acceptedBuildBriefs.filter(
    (brief) => brief.approvalStatus === "built" && zoneKindForStructure(brief.structureType) === kind
  ).length;
}

function hasBuiltType(snapshot: RuntimeSnapshot, structureType: string): boolean {
  return snapshot.inspiration.acceptedBuildBriefs.some(
    (brief) => brief.approvalStatus === "built" && brief.structureType === structureType
  );
}

function districtNeedsService(snapshot: RuntimeSnapshot): boolean {
  const hasCommerce = builtCountForZoneKind(snapshot, "market_lane") >= 1;
  const hasHousing = builtCountForZoneKind(snapshot, "residential_ring") >= 1;
  const hasService = hasBuiltType(snapshot, "bakery");
  return hasCommerce && hasHousing && !hasService;
}

function serviceStockTargets(snapshot: RuntimeSnapshot): StockTarget[] {
  const targets: StockTarget[] = [];
  if (hasBuiltType(snapshot, "bakery")) {
    targets.push({ item: "bread", count: 4 });
    targets.push({ item: "oak_log", count: 6 });
  }
  if (hasBuiltType(snapshot, "workshop")) {
    targets.push({ item: "oak_log", count: 6 });
    targets.push({ item: "cobblestone", count: 4 });
  }
  if (hasBuiltType(snapshot, "smithy")) {
    targets.push({ item: "cobblestone", count: 8 });
    targets.push({ item: "chest", count: 1 });
  }
  return targets;
}

function civicSupplyTargets(snapshot: RuntimeSnapshot): StockTarget[] {
  const targets: StockTarget[] = [];
  if (builtCountForZoneKind(snapshot, "market_lane") > 0 || builtCountForZoneKind(snapshot, "residential_ring") > 0) {
    targets.push({ item: "oak_log", count: 12 });
    targets.push({ item: "cobblestone", count: 8 });
  }
  return targets;
}

function storageCount(snapshot: RuntimeSnapshot, item: string): number {
  if (item === "oak_log") {
    return snapshot.world.base.logistics.storageLedger
      .filter((entry) => entry.item === "oak_log" || entry.item === "oak_planks")
      .reduce((sum, entry) => sum + entry.count, 0);
  }
  return snapshot.world.base.logistics.storageLedger.find((entry) => entry.item === item)?.count ?? 0;
}

function hasStockShortfall(snapshot: RuntimeSnapshot, targets: StockTarget[]): boolean {
  return targets.some((target) => storageCount(snapshot, target.item) < target.count);
}

function briefPriorityScore(snapshot: RuntimeSnapshot, brief: BuildBrief): number {
  const kind = zoneKindForStructure(brief.structureType);
  const recentTypes = snapshot.inspiration.recentStructureTypes;
  const lastType = recentTypes[0] ?? null;
  const lastKind = lastType ? zoneKindForStructure(lastType) : null;
  let score = builtCountForZoneKind(snapshot, kind) * 2;

  if (lastType === brief.structureType) {
    score += 6;
  }
  if (lastKind === kind) {
    score += 3;
  }
  if (lastKind === "market_lane" && kind === "residential_ring") {
    score -= 2;
  }
  if (lastKind === "residential_ring" && kind === "market_lane") {
    score -= 2;
  }
  if (kind === "market_lane") {
    if (brief.structureType === "market_stall") {
      score -= 1;
    }
    if (brief.structureType === "workshop" && recentTypes.includes("market_stall")) {
      score -= 1;
    }
    if (brief.structureType === "smithy" && recentTypes.includes("workshop")) {
      score -= 1;
    }
    if (brief.structureType === "bakery" && districtNeedsService(snapshot)) {
      score -= 6;
    }
  }
  if (kind === "residential_ring" && brief.structureType === "town_house" && recentTypes.includes("cottage")) {
    score -= 1;
  }

  return score;
}

function applyFrontageOffset(kind: TownZone["kind"], baseOffset: { x: number; z: number }, frontageIndex: number): { x: number; z: number } {
  if (kind === "market_lane") {
    return {
      x: baseOffset.x + frontageIndex * 6,
      z: baseOffset.z + (frontageIndex % 2 === 0 ? 0 : 2)
    };
  }
  if (kind === "residential_ring") {
    return {
      x: baseOffset.x + frontageIndex * 5,
      z: baseOffset.z + (frontageIndex % 2 === 0 ? 0 : 2)
    };
  }
  return baseOffset;
}

function upsertZone(snapshot: RuntimeSnapshot, zone: TownZone): void {
  const existingIndex = snapshot.world.base.townZones.findIndex((entry) => entry.zoneId === zone.zoneId);
  if (existingIndex >= 0) {
    snapshot.world.base.townZones[existingIndex] = zone;
    return;
  }
  snapshot.world.base.townZones = [...snapshot.world.base.townZones, zone];
}

function structureNamesForZone(snapshot: RuntimeSnapshot, kind: TownZone["kind"]): string[] {
  return snapshot.inspiration.acceptedBuildBriefs
    .filter((brief) => zoneKindForStructure(brief.structureType) === kind && brief.approvalStatus === "built")
    .map((brief) => brief.structureType);
}

function chooseZoneSite(snapshot: RuntimeSnapshot, anchor: Vec3, brief: BuildBrief): SitePlan {
  const kind = zoneKindForStructure(brief.structureType);
  const frontageIndex = frontageIndexForKind(snapshot, kind, brief.structureType);
  const offset = applyFrontageOffset(kind, offsetForZone(kind, brief.structureType), frontageIndex);
  const routeCount = snapshot.world.base.logistics.supplyRoutes.length;
  const site = {
    x: anchor.x + offset.x + Math.min(routeCount, 2),
    y: anchor.y,
    z: anchor.z + offset.z
  };
  const zoneId = `${kind}-${brief.structureType}`;
  const zone: TownZone = {
    zoneId,
    kind,
    center: site,
    radius: kind === "defense_edge" ? 8 : 6,
    structures: [...new Set([...structureNamesForZone(snapshot, kind), brief.structureType])],
    frontageIndex,
    notes:
      kind === "market_lane"
        ? "Keep light commerce and utility fronts aligned to the main corridor."
        : kind === "defense_edge"
          ? "Reserve the outer edge for lookout and perimeter-facing structures."
          : kind === "storage_row"
            ? "Keep storage and utility builds adjacent to the base core."
            : kind === "garden_band"
              ? "Leave room for farms, walls, and soft boundary structures."
              : kind === "residential_ring"
                ? "Grow housing outward as a shallow frontage around the civic core."
                : "Anchor high-value civic structures near the settlement center.",
    updatedAt: new Date().toISOString()
  };

  return {
    site,
    zone,
    siteReason:
      kind === "market_lane" || kind === "residential_ring"
        ? `Placed ${brief.structureType.replace(/_/g, " ")} in ${kind.replace(/_/g, " ")} frontage slot ${frontageIndex + 1} to form a cleaner street block.`
        : `Placed ${brief.structureType.replace(/_/g, " ")} in ${kind.replace(/_/g, " ")} to keep the town layout coherent.`
  };
}

function nextPendingPhase(project: BuildProject, brief: BuildBrief): string | null {
  return brief.buildPhases.find((phase) => !project.completedPhaseIds.includes(phase.id))?.id ?? null;
}

function countBuildWood(snapshot: RuntimeSnapshot): number {
  return snapshot.bot.inventory
    .filter((item) => item.name === "oak_log" || item.name === "oak_planks")
    .reduce((sum, item) => sum + item.count, 0);
}

function reservationForPhase(snapshot: RuntimeSnapshot, projectId: string, phaseId: string) {
  return snapshot.world.base.logistics.materialReservations.filter(
    (reservation) => reservation.projectId === projectId && reservation.phaseId === phaseId
  );
}

export function chooseInspiredExpansionDecision(snapshot: RuntimeSnapshot): InspirationDecision | null {
  if (snapshot.goal.missionPhase !== "base-expansion") {
    return null;
  }

  if (snapshot.inspiration.approvedSources.length === 0) {
    return null;
  }

  const activeProject = snapshot.inspiration.activeProject ?? snapshot.inspiration.projectQueue[0] ?? null;

  if (!activeProject) {
    if (hasStockShortfall(snapshot, serviceStockTargets(snapshot))) {
      return {
        skill: "restock_town_services",
        subgoals: ["restock built service buildings from base storage", "prevent key support structures from running empty"]
      };
    }
    if (hasStockShortfall(snapshot, civicSupplyTargets(snapshot))) {
      return {
        skill: "refill_civic_supplies",
        subgoals: ["replenish core civic materials in base storage", "maintain town upkeep before starting the next build"]
      };
    }
  }

  if (snapshot.inspiration.cachedCandidates.length === 0) {
    return {
      skill: "discover_inspiration",
      subgoals: ["discover approved architectural references", "seed diverse expansion ideas from curated sources first"]
    };
  }

  if (snapshot.inspiration.pendingCandidateId) {
    return {
      skill: "translate_build_brief",
      subgoals: ["translate the selected reference into a Minecraft build brief", "adapt the style to local terrain and available materials"]
    };
  }

  if (snapshot.inspiration.pendingBriefId) {
    return {
      skill: "select_expansion_project",
      subgoals: ["queue the newly translated noncritical build brief", "move from inspiration planning into base expansion work"]
    };
  }

  const nextCandidate = pickCandidate(snapshot);
  if (nextCandidate) {
    return {
      skill: "translate_build_brief",
      subgoals: ["translate a new curated reference into a build brief", "avoid repeating recent styles and structure types"]
    };
  }

  if (!activeProject) {
    const brief = pickBrief(snapshot);
    if (brief) {
      return {
        skill: "select_expansion_project",
        subgoals: ["choose the next noncritical expansion structure", "auto-queue a creative but safe build project"]
      };
    }
    return null;
  }

  const brief = snapshot.inspiration.acceptedBuildBriefs.find((entry) => entry.briefId === activeProject.briefId);
  if (!brief) {
    return null;
  }

  if (
    brief.structureType !== "storage_annex" &&
    snapshot.world.base.chest &&
    snapshot.world.base.logistics.storageAnnexes.length === 0 &&
    !snapshot.world.nearbyStructures.includes("storage_annex") &&
    countBuildWood(snapshot) >= 21
  ) {
    return {
      skill: "expand_storage",
      subgoals: ["expand storage before the next civic structure", "keep materials staged in a dedicated annex instead of a single chest"]
    };
  }

  if (!activeProject.site && snapshot.world.base.anchor) {
    return {
      skill: "choose_expansion_site",
      subgoals: ["choose an expansion site near the base", "preserve emergency access to shelter and storage"]
    };
  }

  const phaseId = nextPendingPhase(activeProject, brief);
  if (!phaseId) {
    return null;
  }

  if (activeProject.site && snapshot.world.base.anchor && !hasCompletedSupplyRoute(snapshot, activeProject.projectId)) {
    return {
      skill: "mark_supply_route",
      subgoals: ["mark a repeatable route from storage to the active build site", "turn isolated structures into a connected town footprint"]
    };
  }

  if (activeProject.site && !hasCompletedSupplyCorridor(snapshot, activeProject.projectId)) {
    return {
      skill: "build_supply_corridor",
      subgoals: ["turn the marked route into a starter roadbed", "make repeated storage-to-build runs more deterministic"]
    };
  }

  if (phaseId === "foundation") {
    return {
      skill: "prepare_foundation",
      subgoals: ["prepare the expansion build pad", "align the structure footprint with the translated brief"]
    };
  }

  const reservations = reservationForPhase(snapshot, activeProject.projectId, phaseId);
  if (reservations.length === 0) {
    return {
      skill: "reserve_project_materials",
      subgoals: ["stage the next phase materials before building", "keep storage and build demand visible to the operator"]
    };
  }

  if (reservations.some((reservation) => reservation.shortfallCount > 0 && reservation.item === "oak_log")) {
    return {
      skill: "gather_wood",
      subgoals: ["fill the reserved wood shortfall for the active build phase", "keep the base stocked ahead of the next structure step"]
    };
  }

  if (reservations.some((reservation) => reservation.status === "planned")) {
    return {
      skill: "stage_reserved_materials",
      subgoals: ["move reserved materials into base storage", "keep a stable staging area for civic build phases"]
    };
  }

  if (reservations.some((reservation) => reservation.status === "staged")) {
    return {
      skill: "load_reserved_materials",
      subgoals: ["load staged materials from storage into inventory", "arrive at the build site with the exact next phase payload"]
    };
  }

  return {
    skill: "build_from_brief_phase",
    subgoals: [`execute the ${phaseId} phase of the active build brief`, "keep the build stylistically aligned with the translated architecture"]
  };
}

function hasCompletedSupplyRoute(snapshot: RuntimeSnapshot, projectId: string): boolean {
  return snapshot.world.base.logistics.supplyRoutes.some(
    (route) => route.projectId === projectId && route.completedAt !== null
  );
}

function hasCompletedSupplyCorridor(snapshot: RuntimeSnapshot, projectId: string): boolean {
  return snapshot.world.base.logistics.supplyRoutes.some(
    (route) => route.projectId === projectId && route.corridorCompletedAt !== null
  );
}

export function chooseExpansionSite(snapshot: RuntimeSnapshot, anchor: Vec3, brief: BuildBrief): SitePlan {
  return chooseZoneSite(snapshot, anchor, brief);
}
