export type Vec3 = {
  x: number;
  y: number;
  z: number;
};

export type Mode =
  | "escort"
  | "gather"
  | "explore"
  | "build"
  | "plan"
  | "defend"
  | "return"
  | "deposit"
  | "recover"
  | "idle-safe";

export type SkillName =
  | "follow_player"
  | "find_main_player"
  | "escort_player_to_cover"
  | "avoid_hostiles"
  | "patrol_local_area"
  | "goto_position"
  | "stop_action"
  | "scan_nearby"
  | "report_status"
  | "eat_food"
  | "recover_safely"
  | "deposit_items"
  | "pickup_items"
  | "return_to_base"
  | "mark_base"
  | "choose_build_site"
  | "build_basic_shelter"
  | "gather_wood"
  | "gather_food"
  | "gather_stone"
  | "gather_wool"
  | "craft_basic_tools"
  | "prepare_bed"
  | "prepare_starter_utilities"
  | "discover_inspiration"
  | "translate_build_brief"
  | "select_expansion_project"
  | "choose_expansion_site"
  | "reserve_project_materials"
  | "mark_supply_route"
  | "build_supply_corridor"
  | "stage_reserved_materials"
  | "load_reserved_materials"
  | "expand_storage"
  | "restock_town_services"
  | "refill_civic_supplies"
  | "prepare_foundation"
  | "build_from_brief_phase";

export type InspirationSource = {
  id: string;
  kind: "curated-url" | "web-search";
  url: string;
  title: string;
  notes: string;
  tags: string[];
  approved: boolean;
  addedAt: string;
};

export type InspirationCandidate = {
  candidateId: string;
  sourceId: string | null;
  sourceKind: InspirationSource["kind"];
  sourceUrl: string;
  sourceTitle: string;
  summary: string;
  styleTags: string[];
  structureTypeHints: string[];
  discoveredAt: string;
  discoveryMethod: "curated" | "web-search";
};

export type BuildPhase = {
  id: string;
  label: string;
  goal: string;
  autoExecutable: boolean;
};

export type BuildBrief = {
  briefId: string;
  candidateId: string;
  sourceUrl: string;
  sourceTitle: string;
  styleTags: string[];
  structureType: string;
  footprint: {
    width: number;
    length: number;
    shape: "rectangular" | "square" | "courtyard" | "tower";
  };
  heightBands: string[];
  levels: number;
  keyMotifs: string[];
  materialPalette: {
    primary: string[];
    secondary: string[];
    accents: string[];
    fallback: string[];
  };
  terrainConstraints: string[];
  placementHints: string[];
  buildPhases: BuildPhase[];
  riskTier: "critical" | "noncritical";
  confidence: number;
  translationRationale: string;
  approvalStatus: "auto-approved" | "pending-approval" | "approved" | "rejected" | "built";
  translatedAt: string;
};

export type BuildProject = {
  projectId: string;
  briefId: string;
  status: "planned" | "auto-queued" | "building" | "completed" | "blocked";
  site: Vec3 | null;
  zoneId: string | null;
  siteReason: string | null;
  currentPhaseId: string | null;
  completedPhaseIds: string[];
  createdAt: string;
  updatedAt: string;
};

export type InspirationState = {
  approvedSources: InspirationSource[];
  cachedCandidates: InspirationCandidate[];
  acceptedBuildBriefs: BuildBrief[];
  recentStyleTags: string[];
  recentStructureTypes: string[];
  pendingCandidateId: string | null;
  pendingBriefId: string | null;
  activeProject: BuildProject | null;
  projectQueue: BuildProject[];
};

export type InventoryItem = {
  name: string;
  count: number;
  tags?: string[];
  value?: "low" | "medium" | "high";
};

export type BotState = {
  position: Vec3;
  velocity: Vec3;
  health: number;
  hunger: number;
  armor: number;
  heldItem: string | null;
  inventory: InventoryItem[];
  toolAvailability: string[];
  hostileThreatLevel: number;
  currentAction: string | null;
  currentTarget: string | null;
  currentTask: string | null;
  stuck: boolean;
  lastActionAt: string | null;
};

export type PlayerState = {
  username: string;
  position: Vec3;
  distanceFromBot: number;
  online?: boolean;
  visible?: boolean;
  lastSeenAt?: string | null;
  lastJoinedAt?: string | null;
  lastLeftAt?: string | null;
  health?: number | null;
  heading?: string | null;
  threatProximity: number;
  recentChat: string[];
  recentRequests: string[];
};

export type MaterialReservation = {
  reservationId: string;
  projectId: string;
  briefId: string;
  phaseId: string;
  item: string;
  requiredCount: number;
  reservedCount: number;
  shortfallCount: number;
  target: Vec3 | null;
  status: "planned" | "staged" | "short" | "fulfilled";
  createdAt: string;
  updatedAt: string;
};

export type SupplyRoute = {
  routeId: string;
  projectId: string;
  briefId: string;
  kind: "base_to_project";
  markerItem: string;
  from: Vec3;
  to: Vec3;
  markerPositions: Vec3[];
  corridorItem: string | null;
  corridorPositions: Vec3[];
  corridorCompletedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
};

export type StorageLedgerEntry = {
  item: string;
  count: number;
  updatedAt: string;
};

export type BaseLogisticsState = {
  materialReservations: MaterialReservation[];
  supplyRoutes: SupplyRoute[];
  storageAnnexes: Vec3[];
  storageLedger: StorageLedgerEntry[];
  lastStorageExpansionAt: string | null;
};

export type TownZone = {
  zoneId: string;
  kind: "civic_core" | "market_lane" | "storage_row" | "garden_band" | "defense_edge" | "residential_ring";
  center: Vec3;
  radius: number;
  structures: string[];
  notes: string;
  frontageIndex?: number;
  updatedAt: string;
};

export type BaseState = {
  anchor: Vec3 | null;
  siteValidated: boolean;
  chest: Vec3 | null;
  craftingTable: Vec3 | null;
  furnace: Vec3 | null;
  bed: Vec3 | null;
  shelterFootprint: {
    width: number;
    length: number;
    height: number;
  } | null;
  lastShelter: Vec3 | null;
  logistics: BaseLogisticsState;
  townZones: TownZone[];
};

export type WorldState = {
  timeOfDay: "day" | "night";
  weather: "clear" | "rain" | "storm";
  biome: string;
  nearbyResources: string[];
  nearbyResourceNodes: Array<{ resource: string; position: Vec3 }>;
  nearbyHostiles: string[];
  nearbyPassives: string[];
  nearbyStructures: string[];
  base: BaseState;
  lastSafeShelter: Vec3 | null;
};

export type GoalState = {
  activeGoal: string;
  subgoals: string[];
  currentMode: Mode;
  missionPhase: "first-night" | "base-expansion";
  completedChecklist: string[];
  priorities: string[];
  cooldowns: Record<string, string>;
  explicitDirectives: string[];
};

export type EventEntry = {
  id: string;
  ts: string;
  type:
    | "chat_received"
    | "chat_sent"
    | "action_started"
    | "action_completed"
    | "action_failed"
    | "damage_taken"
    | "enemy_detected"
    | "item_gathered"
    | "item_deposited"
    | "structure_built"
    | "player_joined"
    | "player_left"
    | "player_visible"
    | "player_moved_far"
    | "bot_stuck"
    | "mode_changed"
    | "planner_note";
  detail: Record<string, unknown>;
};

export type RuntimeSnapshot = {
  bot: BotState;
  players: PlayerState[];
  world: WorldState;
  goal: GoalState;
  inspiration: InspirationState;
};

export type SkillResult = {
  ok: boolean;
  summary: string;
  events?: EventEntry[];
};

export type PlannerDecision = {
  recommendedMode: Mode;
  nextSkill: SkillName | null;
  reasoning: string;
  subgoals: string[];
};

export type HarnessAction =
  | { type: "move"; destination: Vec3; reason: string }
  | { type: "eat"; preferredItems?: string[] }
  | { type: "pickup"; items?: string[]; maxItems?: number; maxDistance?: number }
  | { type: "return"; target: Vec3; reason: string }
  | { type: "gather"; resource: string; count: number }
  | { type: "hunt"; mob: "sheep"; item: string; count: number }
  | { type: "craft"; item: string; count: number }
  | { type: "place"; item: string; at: Vec3 }
  | { type: "dig"; structure: "dugout_shelter" | "exit_stairs"; at: Vec3 }
  | { type: "build"; structure: "basic_shelter"; at: Vec3 }
  | { type: "build"; structure: "storage_annex"; at: Vec3; phase: "frame" | "stockpile" }
  | { type: "build"; structure: "market_stall"; at: Vec3; phase: "frame" | "canopy" }
  | { type: "build"; structure: "workshop"; at: Vec3; phase: "frame" | "roof" }
  | { type: "build"; structure: "smithy"; at: Vec3; phase: "frame" | "forge" }
  | { type: "build"; structure: "bakery"; at: Vec3; phase: "frame" | "oven" }
  | { type: "build"; structure: "garden_wall"; at: Vec3; phase: "footing" | "planters" }
  | { type: "build"; structure: "cottage"; at: Vec3; phase: "frame" | "roof" }
  | { type: "build"; structure: "town_house"; at: Vec3; phase: "frame" | "roof" }
  | { type: "deposit"; target: Vec3 | null; items: string[] }
  | { type: "withdraw"; target: Vec3 | null; items: Array<{ name: string; count: number }> };

export type HarnessObservation = RuntimeSnapshot & {
  mainPlayer: string;
};

export type AutonomyConfig = {
  mainPlayer: string;
  closeRadius: number;
  workingRadius: number;
  extendedScoutRadius: number;
  keepFoodThreshold: number;
  depositCountThreshold: number;
  aggressionLevel: "low" | "balanced" | "high";
  nightShelterUrgency: number;
  valuableItems: string[];
  plannerIntervalSeconds: number;
  modelBackend: "none" | "pi";
  enableInspirationWebSearch: boolean;
};
