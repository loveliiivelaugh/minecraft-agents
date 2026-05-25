import type { BuildBrief, BuildProject, BuildPhase, EventEntry, InspirationState, RuntimeSnapshot, Vec3 } from "../types.ts";

type MemoryHistoryKind = "gather" | "deposit" | "build";

export type MemoryEventSummary = {
  totalEvents: number;
  window: {
    since: string | null;
    until: string | null;
  };
  countsByType: Record<string, number>;
  gathered: {
    events: number;
    items: Record<string, number>;
  };
  deposited: {
    events: number;
    itemMentions: Record<string, number>;
  };
  built: {
    events: number;
    structures: Record<string, number>;
  };
};

export type MemoryHistoryEntry = {
  ts: string;
  type: EventEntry["type"];
  summary: string;
  detail: Record<string, unknown>;
};

export type TownProjectView = {
  projectId: string;
  briefId: string;
  structureType: string | null;
  sourceTitle: string | null;
  status: BuildProject["status"];
  site: Vec3 | null;
  zoneId: string | null;
  siteReason: string | null;
  currentPhase: {
    id: string;
    label: string | null;
    goal: string | null;
  } | null;
  completedPhases: string[];
  remainingPhases: string[];
  createdAt: string;
  updatedAt: string;
};

export type TownQueueEntry = {
  briefId: string;
  structureType: string;
  sourceTitle: string;
  riskTier: BuildBrief["riskTier"];
  approvalStatus: BuildBrief["approvalStatus"];
  translatedAt: string;
  phaseCount: number;
  phases: string[];
  confidence: number;
  pending: boolean;
  queued: boolean;
};

export type TownStatusReport = {
  activeProject: TownProjectView | null;
  pendingBrief: TownQueueEntry | null;
  nextQueuedBrief: TownQueueEntry | null;
  currentWork: TownWorkFocus | null;
  nextWork: TownWorkFocus | null;
  zones: Array<{ zoneId: string; kind: string; structureCount: number; notes: string }>;
  settlementStage: "bootstrap" | "commerce" | "housing" | "town";
  queueLength: number;
  translatedBriefCount: number;
  builtBriefCount: number;
  summary: string;
};

export type TownQueueReport = {
  activeProject: TownProjectView | null;
  queueLength: number;
  empty: boolean;
  entries: TownQueueEntry[];
};

export type TownWorkFocus = {
  kind: "active-project" | "pending-brief" | "queued-brief";
  briefId: string;
  structureType: string | null;
  sourceTitle: string | null;
  status: string;
  phaseId: string | null;
  phaseLabel: string | null;
  goal: string | null;
};

export type ThreatPostureReport = {
  posture: "critical" | "guarded" | "watchful" | "stable";
  currentMode: RuntimeSnapshot["goal"]["currentMode"];
  hostileCount: number;
  hostiles: string[];
  hostileThreatLevel: number;
  playerThreatProximity: number;
  botHealth: number;
  botHunger: number;
  botArmor: number;
  hasBaseAnchor: boolean;
  hasSafeShelter: boolean;
  summary: string;
};

export type LogisticsReservationView = {
  projectId: string;
  briefId: string;
  phaseId: string;
  item: string;
  requiredCount: number;
  reservedCount: number;
  shortfallCount: number;
  status: string;
  target: Vec3 | null;
  updatedAt: string;
};

export type LogisticsRouteView = {
  routeId: string;
  projectId: string;
  briefId: string;
  markerItem: string;
  markerCount: number;
  corridorItem: string | null;
  corridorCount: number;
  from: Vec3;
  to: Vec3;
  completedAt: string | null;
  corridorCompletedAt: string | null;
};

export type LogisticsStatusReport = {
  reservationCount: number;
  shortfallCount: number;
  activeReservations: LogisticsReservationView[];
  routeCount: number;
  routes: LogisticsRouteView[];
  storageAnnexCount: number;
  storageLedger: Array<{ item: string; count: number; updatedAt: string }>;
  lastStorageExpansionAt: string | null;
  summary: string;
};

function incrementCounter(counter: Record<string, number>, key: string, amount = 1): void {
  counter[key] = (counter[key] ?? 0) + amount;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

function findBrief(inspiration: InspirationState, briefId: string | null | undefined): BuildBrief | null {
  if (!briefId) {
    return null;
  }
  return inspiration.acceptedBuildBriefs.find((brief) => brief.briefId === briefId) ?? null;
}

function findPhase(brief: BuildBrief | null, phaseId: string | null): BuildPhase | null {
  if (!brief || !phaseId) {
    return null;
  }
  return brief.buildPhases.find((phase) => phase.id === phaseId) ?? null;
}

function toTownQueueEntry(
  brief: BuildBrief,
  options: {
    pendingBriefId?: string | null;
    queuedBriefIds?: string[];
  } = {}
): TownQueueEntry {
  const queuedBriefIds = new Set(options.queuedBriefIds ?? []);
  return {
    briefId: brief.briefId,
    structureType: brief.structureType,
    sourceTitle: brief.sourceTitle,
    riskTier: brief.riskTier,
    approvalStatus: brief.approvalStatus,
    translatedAt: brief.translatedAt,
    phaseCount: brief.buildPhases.length,
    phases: brief.buildPhases.map((phase) => phase.label),
    confidence: brief.confidence,
    pending: brief.briefId === options.pendingBriefId,
    queued: queuedBriefIds.has(brief.briefId)
  };
}

function toTownProjectView(project: BuildProject | null, inspiration: InspirationState): TownProjectView | null {
  if (!project) {
    return null;
  }

  const brief = findBrief(inspiration, project.briefId);
  const currentPhase = findPhase(brief, project.currentPhaseId);
  const remainingPhases = brief
    ? brief.buildPhases
        .map((phase) => phase.id)
        .filter((phaseId) => !project.completedPhaseIds.includes(phaseId))
    : [];

  return {
    projectId: project.projectId,
    briefId: project.briefId,
    structureType: brief?.structureType ?? null,
    sourceTitle: brief?.sourceTitle ?? null,
    status: project.status,
    site: project.site,
    zoneId: project.zoneId ?? null,
    siteReason: project.siteReason ?? null,
    currentPhase: project.currentPhaseId
      ? {
          id: project.currentPhaseId,
          label: currentPhase?.label ?? null,
          goal: currentPhase?.goal ?? null
        }
      : null,
    completedPhases: project.completedPhaseIds,
    remainingPhases,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt
  };
}

function toTownWorkFocusFromProject(project: TownProjectView): TownWorkFocus {
  return {
    kind: "active-project",
    briefId: project.briefId,
    structureType: project.structureType,
    sourceTitle: project.sourceTitle,
    status: project.status,
    phaseId: project.currentPhase?.id ?? null,
    phaseLabel: project.currentPhase?.label ?? null,
    goal: project.currentPhase?.goal ?? null
  };
}

function toTownWorkFocusFromQueueEntry(entry: TownQueueEntry): TownWorkFocus {
  return {
    kind: entry.queued ? "queued-brief" : "pending-brief",
    briefId: entry.briefId,
    structureType: entry.structureType,
    sourceTitle: entry.sourceTitle,
    status: entry.queued ? "queued" : "pending",
    phaseId: null,
    phaseLabel: entry.phases[0] ?? null,
    goal: null
  };
}

export function summarizeTownStatus(snapshotOrInspiration: InspirationState | RuntimeSnapshot): TownStatusReport {
  const inspiration = "inspiration" in snapshotOrInspiration ? snapshotOrInspiration.inspiration : snapshotOrInspiration;
  const zones =
    "world" in snapshotOrInspiration
      ? snapshotOrInspiration.world.base.townZones.map((zone) => ({
          zoneId: zone.zoneId,
          kind: zone.kind,
          structureCount: zone.structures.length,
          notes: zone.notes
        }))
      : [];
  const builtTypes = inspiration.acceptedBuildBriefs
    .filter((brief) => brief.approvalStatus === "built")
    .map((brief) => brief.structureType);
  const settlementStage: TownStatusReport["settlementStage"] =
    builtTypes.includes("town_house")
      ? "town"
      : builtTypes.includes("cottage")
        ? builtTypes.includes("garden_wall") ? "town" : "housing"
      : builtTypes.includes("market_stall")
        ? "commerce"
        : "bootstrap";
  const activeProject = toTownProjectView(inspiration.activeProject, inspiration);
  const pendingBrief = findBrief(inspiration, inspiration.pendingBriefId);
  const queueEntries = readTownQueue(inspiration).entries;
  const builtBriefCount = inspiration.acceptedBuildBriefs.filter((brief) => brief.approvalStatus === "built").length;
  const pendingEntry = pendingBrief ? toTownQueueEntry(pendingBrief, { pendingBriefId: inspiration.pendingBriefId }) : null;
  const nextDistinctQueuedEntry = pendingEntry ? queueEntries.find((entry) => entry.briefId !== pendingEntry.briefId) ?? null : null;
  const currentWork = activeProject
    ? toTownWorkFocusFromProject(activeProject)
    : pendingEntry
      ? toTownWorkFocusFromQueueEntry(pendingEntry)
      : queueEntries[0]
        ? toTownWorkFocusFromQueueEntry(queueEntries[0])
        : null;
  const nextWork = activeProject
    ? queueEntries[0]
      ? toTownWorkFocusFromQueueEntry(queueEntries[0])
      : pendingEntry && pendingEntry.briefId !== activeProject.briefId
        ? toTownWorkFocusFromQueueEntry(pendingEntry)
        : null
    : pendingEntry
      ? nextDistinctQueuedEntry
        ? toTownWorkFocusFromQueueEntry(nextDistinctQueuedEntry)
        : null
      : queueEntries[1]
        ? toTownWorkFocusFromQueueEntry(queueEntries[1])
        : null;

  let summary = "No active town build project or queued briefs yet.";
  if (activeProject && queueEntries.length > 0) {
    summary = `Active ${activeProject.structureType ?? "build"} project with ${queueEntries.length} additional queued brief${queueEntries.length === 1 ? "" : "s"}.`;
  } else if (activeProject) {
    summary = `Active ${activeProject.structureType ?? "build"} project is ${activeProject.status}.`;
  } else if (queueEntries.length > 0) {
    summary = `${queueEntries.length} translated town build brief${queueEntries.length === 1 ? "" : "s"} ready for queueing.`;
  }
  if (zones.length > 0 && activeProject?.zoneId) {
    summary = `${summary} Current site is aligned to ${activeProject.zoneId.replace(/_/g, " ")}.`;
  }

  return {
    activeProject,
    pendingBrief: pendingEntry,
    nextQueuedBrief: queueEntries[0] ?? null,
    currentWork,
    nextWork,
    zones,
    settlementStage,
    queueLength: queueEntries.length,
    translatedBriefCount: inspiration.acceptedBuildBriefs.length,
    builtBriefCount,
    summary
  };
}

export function summarizeLogistics(snapshot: RuntimeSnapshot): LogisticsStatusReport {
  const logistics = snapshot.world.base.logistics;
  const activeReservations = logistics.materialReservations
    .slice()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map((reservation) => ({
      projectId: reservation.projectId,
      briefId: reservation.briefId,
      phaseId: reservation.phaseId,
      item: reservation.item,
      requiredCount: reservation.requiredCount,
      reservedCount: reservation.reservedCount,
      shortfallCount: reservation.shortfallCount,
      status: reservation.status,
      target: reservation.target,
      updatedAt: reservation.updatedAt
    }));
  const routes = logistics.supplyRoutes
    .slice()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map((route) => ({
      routeId: route.routeId,
      projectId: route.projectId,
      briefId: route.briefId,
      markerItem: route.markerItem,
      markerCount: route.markerPositions.length,
      corridorItem: route.corridorItem,
      corridorCount: route.corridorPositions.length,
      from: route.from,
      to: route.to,
      completedAt: route.completedAt,
      corridorCompletedAt: route.corridorCompletedAt
    }));
  const shortfallCount = activeReservations.filter((reservation) => reservation.shortfallCount > 0).length;

  let summary = "No active logistics reservations or routes yet.";
  if (shortfallCount > 0) {
    summary = `${shortfallCount} logistics reservation shortfall${shortfallCount === 1 ? "" : "s"} need restocking before the next build phase.`;
  } else if (activeReservations.length > 0 || routes.length > 0) {
    const corridorCount = routes.filter((route) => route.corridorCompletedAt !== null).length;
    summary = `${activeReservations.length} material reservation${activeReservations.length === 1 ? "" : "s"}, ${routes.length} marked route${routes.length === 1 ? "" : "s"}, and ${corridorCount} finished corridor${corridorCount === 1 ? "" : "s"} are supporting town growth.`;
  } else if (logistics.storageAnnexes.length > 0) {
    summary = `${logistics.storageAnnexes.length} storage annex${logistics.storageAnnexes.length === 1 ? "" : "es"} are ready to support town growth.`;
  }

  return {
    reservationCount: activeReservations.length,
    shortfallCount,
    activeReservations,
    routeCount: routes.length,
    routes,
    storageAnnexCount: logistics.storageAnnexes.length,
    storageLedger: logistics.storageLedger
      .slice()
      .sort((left, right) => left.item.localeCompare(right.item))
      .map((entry) => ({ item: entry.item, count: entry.count, updatedAt: entry.updatedAt })),
    lastStorageExpansionAt: logistics.lastStorageExpansionAt,
    summary
  };
}

export function readTownQueue(inspiration: InspirationState): TownQueueReport {
  const activeProject = toTownProjectView(inspiration.activeProject, inspiration);
  const queuedBriefIds = inspiration.projectQueue.map((project) => project.briefId);
  const entries = inspiration.projectQueue
    .map((project) => findBrief(inspiration, project.briefId))
    .filter((brief): brief is BuildBrief => Boolean(brief))
    .map((brief) =>
      toTownQueueEntry(brief, {
        pendingBriefId: inspiration.pendingBriefId,
        queuedBriefIds
      })
    );

  return {
    activeProject,
    queueLength: entries.length,
    empty: entries.length === 0,
    entries
  };
}

export function summarizeThreatPosture(snapshot: RuntimeSnapshot): ThreatPostureReport {
  const hostileCount = snapshot.world.nearbyHostiles.length;
  const hostileThreatLevel = snapshot.bot.hostileThreatLevel;
  const playerThreatProximity = snapshot.players.reduce((highest, player) => Math.max(highest, player.threatProximity), 0);
  const hasBaseAnchor = Boolean(snapshot.world.base.anchor);
  const hasSafeShelter = Boolean(snapshot.world.lastSafeShelter || snapshot.world.base.lastShelter || snapshot.world.base.shelterFootprint);

  let posture: ThreatPostureReport["posture"] = "stable";
  let summary = "Area stable with no immediate hostile pressure.";

  if (snapshot.bot.health <= 8 || snapshot.bot.hunger <= 6) {
    posture = "critical";
    summary = `Recovery posture: health ${snapshot.bot.health} and hunger ${snapshot.bot.hunger} require immediate stabilization.`;
  } else if (hostileCount > 0 || hostileThreatLevel >= 7 || playerThreatProximity >= 7) {
    posture = "guarded";
    summary = `Guarded posture: ${hostileCount} nearby hostile${hostileCount === 1 ? "" : "s"} with threat level ${hostileThreatLevel}.`;
  } else if (snapshot.world.timeOfDay === "night" || snapshot.world.weather === "storm" || !hasSafeShelter || !hasBaseAnchor) {
    posture = "watchful";
    summary = hasSafeShelter
      ? "Watchful posture: conditions are elevated, but the bot has a fallback shelter path."
      : "Watchful posture: no confirmed safe shelter is available yet.";
  }

  return {
    posture,
    currentMode: snapshot.goal.currentMode,
    hostileCount,
    hostiles: snapshot.world.nearbyHostiles,
    hostileThreatLevel,
    playerThreatProximity,
    botHealth: snapshot.bot.health,
    botHunger: snapshot.bot.hunger,
    botArmor: snapshot.bot.armor,
    hasBaseAnchor,
    hasSafeShelter,
    summary
  };
}

function formatHistorySummary(event: EventEntry): string {
  if (event.type === "item_gathered") {
    const item = asString(event.detail.item) ?? "unknown";
    const count = asNumber(event.detail.count) ?? 0;
    return `Gathered ${count} ${item}`;
  }

  if (event.type === "item_deposited") {
    const items = asStringArray(event.detail.items);
    return items.length > 0 ? `Deposited ${items.join(", ")}` : "Deposited items";
  }

  if (event.type === "structure_built") {
    const structure = asString(event.detail.structure) ?? "unknown structure";
    return `Built ${structure}`;
  }

  if (event.type === "player_joined") {
    const username = asString(event.detail.username) ?? "player";
    return `${username} joined`;
  }

  if (event.type === "player_visible") {
    const username = asString(event.detail.username) ?? "player";
    return `${username} visible nearby`;
  }

  if (event.type === "player_left") {
    const username = asString(event.detail.username) ?? "player";
    return `${username} left`;
  }

  return event.type;
}

export function summarizeEvents(events: EventEntry[]): MemoryEventSummary {
  const countsByType: Record<string, number> = {};
  const gatheredItems: Record<string, number> = {};
  const depositedItemMentions: Record<string, number> = {};
  const builtStructures: Record<string, number> = {};

  for (const event of events) {
    incrementCounter(countsByType, event.type);

    if (event.type === "item_gathered") {
      const item = asString(event.detail.item) ?? "unknown";
      incrementCounter(gatheredItems, item, asNumber(event.detail.count) ?? 1);
    }

    if (event.type === "item_deposited") {
      for (const item of asStringArray(event.detail.items)) {
        incrementCounter(depositedItemMentions, item);
      }
    }

    if (event.type === "structure_built") {
      const structure = asString(event.detail.structure) ?? "unknown";
      incrementCounter(builtStructures, structure);
    }
  }

  return {
    totalEvents: events.length,
    window: {
      since: events[0]?.ts ?? null,
      until: events.at(-1)?.ts ?? null
    },
    countsByType,
    gathered: {
      events: countsByType.item_gathered ?? 0,
      items: gatheredItems
    },
    deposited: {
      events: countsByType.item_deposited ?? 0,
      itemMentions: depositedItemMentions
    },
    built: {
      events: countsByType.structure_built ?? 0,
      structures: builtStructures
    }
  };
}

export function readMemoryHistory(
  events: EventEntry[],
  kind: MemoryHistoryKind,
  limit = 10
): MemoryHistoryEntry[] {
  const targetType =
    kind === "gather" ? "item_gathered" : kind === "deposit" ? "item_deposited" : "structure_built";

  return events
    .filter((event) => event.type === targetType)
    .slice(-limit)
    .map((event) => ({
      ts: event.ts,
      type: event.type,
      summary: formatHistorySummary(event),
      detail: event.detail
    }));
}
