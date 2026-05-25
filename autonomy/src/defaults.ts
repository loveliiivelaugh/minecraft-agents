import type { AutonomyConfig, GoalState, RuntimeSnapshot } from "./types.ts";

export const defaultConfig: AutonomyConfig = {
  mainPlayer: "mwoodward",
  closeRadius: 12,
  workingRadius: 48,
  extendedScoutRadius: 160,
  keepFoodThreshold: 8,
  depositCountThreshold: 10,
  aggressionLevel: "balanced",
  nightShelterUrgency: 7,
  valuableItems: ["iron_ingot", "gold_ingot", "diamond", "coal", "bed", "shield"],
  plannerIntervalSeconds: 20,
  modelBackend: "none",
  enableInspirationWebSearch: false
};

export const defaultSnapshot: RuntimeSnapshot = {
  bot: {
    position: { x: 0, y: 64, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    health: 20,
    hunger: 20,
    armor: 0,
    heldItem: null,
    inventory: [],
    toolAvailability: [],
    hostileThreatLevel: 0,
    currentAction: null,
    currentTarget: null,
    currentTask: null,
    stuck: false,
    lastActionAt: null
  },
  players: [
    {
      username: "mwoodward",
      position: { x: 8, y: 64, z: 3 },
      distanceFromBot: 8.5,
      online: true,
      visible: true,
      lastSeenAt: null,
      lastJoinedAt: null,
      lastLeftAt: null,
      health: 20,
      heading: "east",
      threatProximity: 0,
      recentChat: [],
      recentRequests: []
    }
  ],
  world: {
    timeOfDay: "day",
    weather: "clear",
    biome: "plains",
    nearbyResources: ["oak_log", "oak_log", "oak_log", "water", "sweet_berry_bush", "stone_patch"],
    nearbyResourceNodes: [
      { resource: "water", position: { x: 6, y: 64, z: 8 } },
      { resource: "oak_log", position: { x: 3, y: 64, z: -1 } },
      { resource: "stone_patch", position: { x: 11, y: 63, z: 5 } }
    ],
    nearbyHostiles: [],
    nearbyPassives: ["sheep"],
    nearbyStructures: [],
    base: {
      anchor: null,
      siteValidated: false,
      chest: null,
      craftingTable: null,
      furnace: null,
      bed: null,
      shelterFootprint: null,
      lastShelter: null,
      logistics: {
        materialReservations: [],
        supplyRoutes: [],
        storageAnnexes: [],
        storageLedger: [],
        lastStorageExpansionAt: null
      },
      townZones: []
    },
    lastSafeShelter: null
  },
  goal: {
    activeGoal: "support main player survival and progression",
    subgoals: ["gather wood", "build nearby shelter before night"],
    currentMode: "gather",
    missionPhase: "first-night",
    completedChecklist: [],
    priorities: [
      "stay alive",
      "protect main player from immediate danger",
      "maintain shelter/base viability",
      "keep essential tools/food/materials stocked"
    ],
    cooldowns: {},
    explicitDirectives: []
  },
  inspiration: {
    approvedSources: [],
    cachedCandidates: [],
    acceptedBuildBriefs: [],
    recentStyleTags: [],
    recentStructureTypes: [],
    pendingCandidateId: null,
    pendingBriefId: null,
    activeProject: null,
    projectQueue: []
  }
};

export const defaultGoal = (): GoalState => structuredClone(defaultSnapshot.goal);
