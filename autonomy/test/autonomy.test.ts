import { beforeEach, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import path from "node:path";
import { bootstrapStarterBase } from "../src/bootstrap.ts";
import { chooseInspiredExpansionDecision } from "../src/engine/inspirationPlan.ts";
import { MockMinecraftHarness } from "../src/harness/mockHarness.ts";
import { discoverInspirationCandidates } from "../src/inspiration/discovery.ts";
import { translateCandidateToBuildBrief } from "../src/inspiration/translation.ts";
import { writeJsonFile } from "../src/lib/json.ts";
import { getLiveBotStatePath, getMinecraftCliConfigDir } from "../src/lib/runtimePaths.ts";
import { readTownQueue, summarizeLogistics, summarizeTownStatus } from "../src/memory/reporting.ts";
import { PiPlannerHarness } from "../src/planner/piPlanner.ts";
import { RuntimeStore } from "../src/state/runtimeStore.ts";
import { executeSkill } from "../src/skills.ts";
import { AutonomyEngine } from "../src/engine/autonomy.ts";

const testHome = path.join(process.cwd(), ".tmp-test-home");
const runtimePath = getMinecraftCliConfigDir({ HOME: testHome } as NodeJS.ProcessEnv);

beforeEach(async () => {
  await rm(runtimePath, { recursive: true, force: true });
});

test.serial("gather wood updates inventory", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  const result = await executeSkill("gather_wood", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const updated = await store.readSnapshot();
  const logs = updated.bot.inventory.find((item) => item.name === "oak_log");

  expect(result.ok).toBe(true);
  expect(logs?.count).toBe(3);
});

test.serial("building shelter requires wood and records shelter", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);

  await harness.perform({ type: "gather", resource: "oak_log", count: 9 });
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  const result = await executeSkill("build_basic_shelter", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const updated = await store.readSnapshot();
  expect(result.ok).toBe(true);
  expect(updated.world.lastSafeShelter).not.toBeNull();
});

test.serial("queued storage annex project builds a distinct civic structure in phases", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [
    { name: "oak_log", count: 24, value: "medium" },
    { name: "chest", count: 1, value: "medium" }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-storage",
      candidateId: "candidate-storage",
      sourceUrl: "https://example.com/storage-annex",
      sourceTitle: "Village Storage Annex",
      styleTags: ["farmhouse"],
      structureType: "storage_annex",
      footprint: { width: 7, length: 5, shape: "rectangular" },
      heightBands: ["foundation", "wall plate", "roofline"],
      levels: 1,
      keyMotifs: ["open bays", "stockpile edge"],
      materialPalette: {
        primary: ["oak_planks"],
        secondary: ["cobblestone"],
        accents: ["chest"],
        fallback: ["oak_log"]
      },
      terrainConstraints: ["prefer flat ground"],
      placementHints: ["keep near the shelter path"],
      buildPhases: [
        { id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Frame", goal: "build frame", autoExecutable: true },
        { id: "roof", label: "Stockpile", goal: "finish stockpile", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "storage annex test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-storage",
      briefId: "brief-storage",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  const siteResult = await executeSkill("choose_expansion_site", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  const foundationResult = await executeSkill("prepare_foundation", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  const frameResult = await executeSkill("build_from_brief_phase", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  const nextPhaseAfterFrame = snapshot.inspiration.activeProject?.currentPhaseId;

  const midBuild = await store.readSnapshot();

  const stockpileResult = await executeSkill("build_from_brief_phase", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const updated = await store.readSnapshot();

  expect(siteResult.ok).toBe(true);
  expect(foundationResult.ok).toBe(true);
  expect(frameResult.ok).toBe(true);
  expect(midBuild.world.nearbyStructures).toContain("storage_annex");
  expect(nextPhaseAfterFrame).toBe("roof");
  expect(stockpileResult.ok).toBe(true);
  expect(snapshot.inspiration.activeProject).toBeNull();
  expect(snapshot.inspiration.acceptedBuildBriefs[0]?.approvalStatus).toBe("built");
  expect(snapshot.inspiration.recentStructureTypes).toContain("storage_annex");
  expect(updated.world.base.chest).not.toBeNull();
});

test.serial("queued market stall project builds a distinct civic structure in phases", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [{ name: "oak_log", count: 16, value: "medium" }];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-market-build",
      candidateId: "candidate-market-build",
      sourceUrl: "https://example.com/market-stall",
      sourceTitle: "Village Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base", "awning"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: {
        primary: ["oak_planks"],
        secondary: ["cobblestone"],
        accents: ["lantern"],
        fallback: ["oak_log"]
      },
      terrainConstraints: ["prefer flat ground"],
      placementHints: ["near roads"],
      buildPhases: [
        { id: "foundation", label: "Footprint", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Frame", goal: "build frame", autoExecutable: true },
        { id: "roof", label: "Canopy", goal: "add canopy", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "market stall test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-market-build",
      briefId: "brief-market-build",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  await executeSkill("choose_expansion_site", { harness, snapshot, mainPlayer: "mwoodward", config });
  await executeSkill("prepare_foundation", { harness, snapshot, mainPlayer: "mwoodward", config });
  const frameResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });
  const canopyResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });

  expect(frameResult.ok).toBe(true);
  expect(canopyResult.ok).toBe(true);
  expect(snapshot.inspiration.activeProject).toBeNull();
  expect(snapshot.world.nearbyStructures).toContain("market_stall");
});

test.serial("queued workshop project builds a distinct street-front utility structure in phases", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [
    { name: "oak_log", count: 18, value: "medium" },
    { name: "cobblestone", count: 10, value: "medium" },
    { name: "furnace", count: 1, value: "medium" }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-workshop-build",
      candidateId: "candidate-workshop-build",
      sourceUrl: "https://example.com/workshop",
      sourceTitle: "Lane Workshop",
      styleTags: ["industrial"],
      structureType: "workshop",
      footprint: { width: 6, length: 7, shape: "rectangular" },
      heightBands: ["foundation", "shop wall", "roofline", "forge corner"],
      levels: 1,
      keyMotifs: ["street work bay"],
      materialPalette: {
        primary: ["oak_planks"],
        secondary: ["cobblestone"],
        accents: ["furnace"],
        fallback: ["oak_log"]
      },
      terrainConstraints: ["prefer flat ground"],
      placementHints: ["front the main lane"],
      buildPhases: [
        { id: "foundation", label: "Trade Pad", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Shop Frame", goal: "build frame", autoExecutable: true },
        { id: "roof", label: "Forge Corner", goal: "finish utility corner", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.84,
      translationRationale: "workshop test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-workshop-build",
      briefId: "brief-workshop-build",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  await executeSkill("choose_expansion_site", { harness, snapshot, mainPlayer: "mwoodward", config });
  await executeSkill("prepare_foundation", { harness, snapshot, mainPlayer: "mwoodward", config });
  const shellResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });
  const roofResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });

  expect(shellResult.ok).toBe(true);
  expect(roofResult.ok).toBe(true);
  expect(snapshot.inspiration.activeProject).toBeNull();
  expect(snapshot.world.nearbyStructures).toContain("workshop");
});

test.serial("queued smithy project builds a second lane-facing utility structure in phases", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [
    { name: "oak_log", count: 16, value: "medium" },
    { name: "cobblestone", count: 12, value: "medium" },
    { name: "chest", count: 1, value: "medium" }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-smithy-build",
      candidateId: "candidate-smithy-build",
      sourceUrl: "https://example.com/smithy",
      sourceTitle: "Lane Smithy",
      styleTags: ["industrial"],
      structureType: "smithy",
      footprint: { width: 6, length: 6, shape: "rectangular" },
      heightBands: ["foundation", "stone bay", "forge hood", "street trim"],
      levels: 1,
      keyMotifs: ["open forge mouth"],
      materialPalette: {
        primary: ["oak_planks"],
        secondary: ["cobblestone"],
        accents: ["chest"],
        fallback: ["oak_log"]
      },
      terrainConstraints: ["prefer flat ground"],
      placementHints: ["front the trade lane"],
      buildPhases: [
        { id: "foundation", label: "Forge Pad", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Stone Bay", goal: "build frame", autoExecutable: true },
        { id: "roof", label: "Forge Hood", goal: "finish forge hood", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.84,
      translationRationale: "smithy test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-smithy-build",
      briefId: "brief-smithy-build",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  await executeSkill("choose_expansion_site", { harness, snapshot, mainPlayer: "mwoodward", config });
  await executeSkill("prepare_foundation", { harness, snapshot, mainPlayer: "mwoodward", config });
  const shellResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });
  const forgeResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });

  expect(shellResult.ok).toBe(true);
  expect(forgeResult.ok).toBe(true);
  expect(snapshot.inspiration.activeProject).toBeNull();
  expect(snapshot.world.nearbyStructures).toContain("smithy");
});

test.serial("queued bakery project builds a district support structure in phases", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [
    { name: "oak_log", count: 12, value: "medium" },
    { name: "cobblestone", count: 8, value: "medium" },
    { name: "furnace", count: 1, value: "medium" }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-bakery-build",
      candidateId: "candidate-bakery-build",
      sourceUrl: "https://example.com/bakery",
      sourceTitle: "Lane Bakery",
      styleTags: ["farmhouse"],
      structureType: "bakery",
      footprint: { width: 5, length: 6, shape: "rectangular" },
      heightBands: ["foundation", "shop front", "roofline", "oven corner"],
      levels: 1,
      keyMotifs: ["oven nook"],
      materialPalette: {
        primary: ["oak_planks"],
        secondary: ["cobblestone"],
        accents: ["furnace"],
        fallback: ["oak_log"]
      },
      terrainConstraints: ["prefer flat ground"],
      placementHints: ["serve the nearby homes and trade lane"],
      buildPhases: [
        { id: "foundation", label: "Service Pad", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Shop Front", goal: "build frame", autoExecutable: true },
        { id: "roof", label: "Oven Corner", goal: "finish oven corner", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.84,
      translationRationale: "bakery test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-bakery-build",
      briefId: "brief-bakery-build",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  await executeSkill("choose_expansion_site", { harness, snapshot, mainPlayer: "mwoodward", config });
  await executeSkill("prepare_foundation", { harness, snapshot, mainPlayer: "mwoodward", config });
  const shellResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });
  const ovenResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });

  expect(shellResult.ok).toBe(true);
  expect(ovenResult.ok).toBe(true);
  expect(snapshot.inspiration.activeProject).toBeNull();
  expect(snapshot.world.nearbyStructures).toContain("bakery");
});

test.serial("queued garden wall project builds a distinct civic structure in phases", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [
    { name: "cobblestone", count: 12, value: "medium" },
    { name: "oak_log", count: 8, value: "medium" }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-garden-build",
      candidateId: "candidate-garden-build",
      sourceUrl: "https://example.com/garden-wall",
      sourceTitle: "Garden Wall",
      styleTags: ["rustic"],
      structureType: "garden_wall",
      footprint: { width: 7, length: 3, shape: "rectangular" },
      heightBands: ["base", "cap"],
      levels: 1,
      keyMotifs: ["planter edge"],
      materialPalette: {
        primary: ["cobblestone"],
        secondary: ["oak_planks"],
        accents: ["lantern"],
        fallback: ["stone"]
      },
      terrainConstraints: ["prefer flat ground"],
      placementHints: ["near gardens"],
      buildPhases: [
        { id: "foundation", label: "Footing", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Wall Run", goal: "build wall", autoExecutable: true },
        { id: "roof", label: "Planters", goal: "add planters", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.78,
      translationRationale: "garden wall test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-garden-build",
      briefId: "brief-garden-build",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  await executeSkill("choose_expansion_site", { harness, snapshot, mainPlayer: "mwoodward", config });
  await executeSkill("prepare_foundation", { harness, snapshot, mainPlayer: "mwoodward", config });
  const wallResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });
  const planterResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });

  expect(wallResult.ok).toBe(true);
  expect(planterResult.ok).toBe(true);
  expect(snapshot.inspiration.activeProject).toBeNull();
  expect(snapshot.world.nearbyStructures).toContain("garden_wall");
});

test.serial("queued cottage project builds a distinct residential structure in phases", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [
    { name: "oak_log", count: 20, value: "medium" },
    { name: "white_bed", count: 1, value: "high" }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-cottage-build",
      candidateId: "candidate-cottage-build",
      sourceUrl: "https://example.com/cottage",
      sourceTitle: "Tudor Cottage",
      styleTags: ["tudor"],
      structureType: "cottage",
      footprint: { width: 7, length: 9, shape: "rectangular" },
      heightBands: ["foundation", "roofline"],
      levels: 1,
      keyMotifs: ["timber framing"],
      materialPalette: {
        primary: ["oak_planks"],
        secondary: ["cobblestone"],
        accents: ["lantern"],
        fallback: ["oak_log"]
      },
      terrainConstraints: ["prefer flat ground"],
      placementHints: ["align with residential ring"],
      buildPhases: [
        { id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Shell", goal: "build shell", autoExecutable: true },
        { id: "roof", label: "Roof", goal: "finish roof", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "cottage test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-cottage-build",
      briefId: "brief-cottage-build",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  await executeSkill("choose_expansion_site", { harness, snapshot, mainPlayer: "mwoodward", config });
  await executeSkill("prepare_foundation", { harness, snapshot, mainPlayer: "mwoodward", config });
  const shellResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });
  const roofResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });

  expect(shellResult.ok).toBe(true);
  expect(roofResult.ok).toBe(true);
  expect(snapshot.inspiration.activeProject).toBeNull();
  expect(snapshot.world.nearbyStructures).toContain("cottage");
});

test.serial("queued town house project builds a denser residential structure in phases", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [
    { name: "oak_log", count: 32, value: "medium" },
    { name: "white_bed", count: 2, value: "high" }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-town-house-build",
      candidateId: "candidate-town-house-build",
      sourceUrl: "https://example.com/town-house",
      sourceTitle: "Compact Town House",
      styleTags: ["medieval"],
      structureType: "town_house",
      footprint: { width: 5, length: 8, shape: "rectangular" },
      heightBands: ["foundation", "main floor", "upper floor", "roofline"],
      levels: 2,
      keyMotifs: ["narrow frontage"],
      materialPalette: {
        primary: ["oak_planks"],
        secondary: ["cobblestone"],
        accents: ["lantern"],
        fallback: ["oak_log"]
      },
      terrainConstraints: ["prefer flat ground"],
      placementHints: ["align with residential ring frontage"],
      buildPhases: [
        { id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Street Frame", goal: "build frame", autoExecutable: true },
        { id: "roof", label: "Upper Floor", goal: "finish upper floor", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.84,
      translationRationale: "town house test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-town-house-build",
      briefId: "brief-town-house-build",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  await executeSkill("choose_expansion_site", { harness, snapshot, mainPlayer: "mwoodward", config });
  await executeSkill("prepare_foundation", { harness, snapshot, mainPlayer: "mwoodward", config });
  const shellResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });
  const roofResult = await executeSkill("build_from_brief_phase", { harness, snapshot, mainPlayer: "mwoodward", config });

  expect(shellResult.ok).toBe(true);
  expect(roofResult.ok).toBe(true);
  expect(snapshot.inspiration.activeProject).toBeNull();
  expect(snapshot.world.nearbyStructures).toContain("town_house");
});

test.serial("reserving project materials records staged counts and shortfalls", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.chest = { x: 12, y: 64, z: 5 };
  snapshot.bot.inventory = [{ name: "oak_log", count: 8, value: "medium" }];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-route",
      candidateId: "candidate-route",
      sourceUrl: "https://example.com/watchtower",
      sourceTitle: "Village Watchtower",
      styleTags: ["gothic"],
      structureType: "watchtower",
      footprint: { width: 5, length: 5, shape: "tower" },
      heightBands: ["base", "midshaft"],
      levels: 2,
      keyMotifs: ["vertical emphasis"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["at edge of town"],
      buildPhases: [
        { id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Shell", goal: "raise the starter tower shell", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "route test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.activeProject = {
    projectId: "project-route",
    briefId: "brief-route",
    status: "building",
    site: { x: 20, y: 64, z: 8 },
    zoneId: null,
    siteReason: null,
    currentPhaseId: "shell",
    completedPhaseIds: ["foundation"],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("reserve_project_materials", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const reservation = snapshot.world.base.logistics.materialReservations[0];

  expect(result.ok).toBe(true);
  expect(reservation?.requiredCount).toBe(9);
  expect(reservation?.reservedCount).toBe(8);
  expect(reservation?.shortfallCount).toBe(1);
  expect(reservation?.target).toEqual({ x: 12, y: 64, z: 5 });
});

test.serial("marking a supply route records guide markers for the active project", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [{ name: "oak_planks", count: 6, value: "medium" }];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-storage-route",
      candidateId: "candidate-storage-route",
      sourceUrl: "https://example.com/storage",
      sourceTitle: "Storage Annex",
      styleTags: ["farmhouse"],
      structureType: "storage_annex",
      footprint: { width: 7, length: 5, shape: "rectangular" },
      heightBands: ["base", "roof"],
      levels: 1,
      keyMotifs: ["stockpile edge"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["chest"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near the shelter path"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.85,
      translationRationale: "supply route test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.activeProject = {
    projectId: "project-storage-route",
    briefId: "brief-storage-route",
    status: "building",
    site: { x: 22, y: 64, z: 9 },
    zoneId: null,
    siteReason: null,
    currentPhaseId: "foundation",
    completedPhaseIds: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("mark_supply_route", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const route = snapshot.world.base.logistics.supplyRoutes[0];

  expect(result.ok).toBe(true);
  expect(route?.projectId).toBe("project-storage-route");
  expect(route?.markerPositions.length).toBeGreaterThan(1);
  expect(route?.completedAt).not.toBeNull();
});

test.serial("building a supply corridor upgrades a route into a physical roadbed", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [{ name: "cobblestone", count: 16, value: "medium" }];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-corridor",
      candidateId: "candidate-corridor",
      sourceUrl: "https://example.com/stall",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 5, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.7,
      translationRationale: "corridor test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.activeProject = {
    projectId: "project-corridor",
    briefId: "brief-corridor",
    status: "building",
    site: { x: 18, y: 64, z: 8 },
    zoneId: null,
    siteReason: null,
    currentPhaseId: "foundation",
    completedPhaseIds: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  snapshot.world.base.logistics.supplyRoutes = [
    {
      routeId: "route-project-corridor",
      projectId: "project-corridor",
      briefId: "brief-corridor",
      kind: "base_to_project",
      markerItem: "oak_planks",
      from: { x: 10, y: 64, z: 5 },
      to: { x: 18, y: 64, z: 8 },
      markerPositions: [{ x: 13, y: 65, z: 6 }],
      corridorItem: null,
      corridorPositions: [],
      corridorCompletedAt: null,
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("build_supply_corridor", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const route = snapshot.world.base.logistics.supplyRoutes[0];
  expect(result.ok).toBe(true);
  expect(route?.corridorItem).toBe("cobblestone");
  expect(route?.corridorPositions.length).toBeGreaterThan(2);
  expect(route?.corridorCompletedAt).not.toBeNull();
});

test.serial("staging and loading reserved materials moves them through the storage ledger", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.chest = { x: 12, y: 64, z: 5 };
  snapshot.bot.inventory = [{ name: "oak_log", count: 12, value: "medium" }];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-stage",
      candidateId: "candidate-stage",
      sourceUrl: "https://example.com/watchtower",
      sourceTitle: "Watchtower",
      styleTags: ["gothic"],
      structureType: "watchtower",
      footprint: { width: 5, length: 5, shape: "tower" },
      heightBands: ["base", "midshaft"],
      levels: 2,
      keyMotifs: ["vertical emphasis"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["at edge of town"],
      buildPhases: [
        { id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true },
        { id: "shell", label: "Shell", goal: "raise the shell", autoExecutable: true }
      ],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "stage test brief",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.activeProject = {
    projectId: "project-stage",
    briefId: "brief-stage",
    status: "building",
    site: { x: 20, y: 64, z: 8 },
    zoneId: null,
    siteReason: null,
    currentPhaseId: "shell",
    completedPhaseIds: ["foundation"],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  snapshot.world.base.logistics.materialReservations = [
    {
      reservationId: "reservation-project-stage-shell-oak_log",
      projectId: "project-stage",
      briefId: "brief-stage",
      phaseId: "shell",
      item: "oak_log",
      requiredCount: 9,
      reservedCount: 9,
      shortfallCount: 0,
      target: { x: 12, y: 64, z: 5 },
      status: "planned",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  const stageResult = await executeSkill("stage_reserved_materials", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(stageResult.ok).toBe(true);
  expect(snapshot.world.base.logistics.storageLedger[0]?.count).toBe(12);
  expect(snapshot.world.base.logistics.materialReservations[0]?.status).toBe("staged");
  await store.writeSnapshot(snapshot);

  const loadResult = await executeSkill("load_reserved_materials", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(loadResult.ok).toBe(true);
  expect(snapshot.world.base.logistics.storageLedger[0]?.count).toBe(3);
  expect(snapshot.world.base.logistics.materialReservations[0]?.status).toBe("fulfilled");
  expect(snapshot.bot.inventory.find((item) => item.name === "oak_log")?.count).toBe(9);
});

test.serial("logistics summary reports storage expansion after annex build", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.chest = { x: 12, y: 64, z: 5 };
  snapshot.bot.inventory = [{ name: "oak_log", count: 24, value: "medium" }];
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("expand_storage", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const logistics = summarizeLogistics(snapshot);

  expect(result.ok).toBe(true);
  expect(logistics.storageAnnexCount).toBe(1);
  expect(logistics.summary).toContain("support town growth");
});

test.serial("restock town services deposits bakery supplies into storage", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.chest = { x: 11, y: 64, z: 5 };
  snapshot.bot.inventory = [
    { name: "bread", count: 4, value: "low" },
    { name: "oak_log", count: 6, value: "medium" }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-bakery-built",
      candidateId: "candidate-bakery-built",
      sourceUrl: "https://example.com/bakery",
      sourceTitle: "Lane Bakery",
      styleTags: ["farmhouse"],
      structureType: "bakery",
      footprint: { width: 5, length: 6, shape: "rectangular" },
      heightBands: ["foundation"],
      levels: 1,
      keyMotifs: ["oven nook"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["serve homes"],
      buildPhases: [{ id: "foundation", label: "Service Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "bakery built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("restock_town_services", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  expect(result.ok).toBe(true);
  expect(snapshot.world.base.logistics.storageLedger.find((entry) => entry.item === "bread")?.count).toBe(4);
  expect(snapshot.world.base.logistics.storageLedger.find((entry) => entry.item === "oak_log")?.count).toBe(6);
});

test.serial("refill civic supplies gathers and deposits basic upkeep stock", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.chest = { x: 11, y: 64, z: 5 };
  snapshot.world.base.townZones = [
    {
      zoneId: "market_lane-market_stall",
      kind: "market_lane",
      center: { x: 18, y: 64, z: 11 },
      radius: 6,
      structures: ["market_stall"],
      notes: "test",
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("refill_civic_supplies", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  expect(result.ok).toBe(false);
  expect(snapshot.world.base.logistics.storageLedger.find((entry) => entry.item === "oak_log")?.count).toBe(3);
  expect(snapshot.world.base.logistics.storageLedger.find((entry) => entry.item === "cobblestone")?.count).toBe(4);
});

test.serial("autonomy tick gathers wood first", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  const result = await engine.tick(false);

  expect(result.mode).toBe("escort");
  expect(result.skill).toBe("mark_base");
});

test.serial("defend mode uses hostile avoidance posture near the player", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  const snapshot = await store.readSnapshot();
  snapshot.goal.missionPhase = "base-expansion";
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.bed = { x: 10, y: 64, z: 6 };
  snapshot.world.lastSafeShelter = { x: 10, y: 64, z: 5 };
  snapshot.world.nearbyHostiles = ["zombie", "skeleton"];
  snapshot.players[0].threatProximity = 2;
  snapshot.bot.toolAvailability = ["wooden_pickaxe", "wooden_axe", "wooden_shovel", "stone_pickaxe", "stone_axe", "stone_shovel"];
  await store.writeSnapshot(snapshot);

  const result = await engine.tick(false);
  const updated = await store.readSnapshot();

  expect(result.mode).toBe("defend");
  expect(result.skill).toBe("avoid_hostiles");
  expect(updated.bot.position).toEqual({ x: 9, y: 64, z: 4 });
});

test.serial("urgent hostiles override expansion work and force retreat with carried loot", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  const snapshot = await store.readSnapshot();
  snapshot.goal.missionPhase = "base-expansion";
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.chest = { x: 11, y: 64, z: 5 };
  snapshot.world.base.bed = { x: 10, y: 64, z: 6 };
  snapshot.world.lastSafeShelter = { x: 10, y: 64, z: 5 };
  snapshot.bot.position = { x: 22, y: 64, z: 18 };
  snapshot.bot.inventory = [
    { name: "oak_log", count: 8, value: "medium" },
    { name: "cobblestone", count: 8, value: "medium" },
    { name: "bread", count: 2, value: "low" }
  ];
  snapshot.bot.toolAvailability = ["wooden_pickaxe", "wooden_axe", "wooden_shovel", "stone_pickaxe", "stone_axe", "stone_shovel"];
  snapshot.world.nearbyHostiles = ["zombie", "skeleton", "spider"];
  snapshot.bot.hostileThreatLevel = 3;
  snapshot.players[0].threatProximity = 0;
  await store.writeSnapshot(snapshot);

  const result = await engine.tick(false);
  const updated = await store.readSnapshot();

  expect(result.mode).toBe("return");
  expect(result.skill).toBe("avoid_hostiles");
  expect(updated.bot.position).toEqual({ x: 10, y: 64, z: 5 });
  expect(updated.bot.currentAction).toBe("return:avoid_hostiles");
});

test.serial("hostile pressure near a hurt bot chooses recover over defend", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  const snapshot = await store.readSnapshot();
  snapshot.goal.missionPhase = "base-expansion";
  snapshot.bot.position = { x: 18, y: 64, z: 11 };
  snapshot.bot.health = 11;
  snapshot.bot.hunger = 9;
  snapshot.bot.inventory = [{ name: "bread", count: 2, value: "low" }];
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.bed = { x: 10, y: 64, z: 6 };
  snapshot.world.lastSafeShelter = { x: 10, y: 64, z: 5 };
  snapshot.world.nearbyHostiles = ["zombie", "skeleton"];
  snapshot.bot.hostileThreatLevel = 2;
  snapshot.players[0].threatProximity = 1;
  snapshot.bot.toolAvailability = ["wooden_pickaxe", "wooden_axe", "wooden_shovel", "stone_pickaxe", "stone_axe", "stone_shovel"];
  await store.writeSnapshot(snapshot);

  const result = await engine.tick(false);
  const updated = await store.readSnapshot();

  expect(result.mode).toBe("recover");
  expect(result.skill).toBe("recover_safely");
  expect(updated.bot.position).toEqual({ x: 10, y: 64, z: 5 });
});

test.serial("deterministic first-night flow crafts tools before shelter", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  const snapshot = await store.readSnapshot();
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.siteValidated = true;
  snapshot.bot.inventory = [{ name: "oak_log", count: 12, value: "medium" }];
  await store.writeSnapshot(snapshot);

  const result = await engine.tick(false);
  const updated = await store.readSnapshot();

  expect(result.skill).toBe("craft_basic_tools");
  expect(updated.goal.missionPhase).toBe("first-night");
  expect(updated.world.base.craftingTable).not.toBeNull();
  expect(updated.bot.toolAvailability).toContain("wooden_pickaxe");
});

test.serial("choose build site validates a starter shelter position near water", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);
  const snapshot = await store.readSnapshot();
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  await store.writeSnapshot(snapshot);

  const result = await engine.tick(false);

  const updated = await store.readSnapshot();
  expect(result.skill).toBe("choose_build_site");
  expect(updated.world.base.siteValidated).toBe(true);
  expect(updated.world.base.anchor).not.toBeNull();
  expect(updated.bot.position).toEqual(updated.world.base.anchor);
});

test.serial("prepare bed crafts and places shelter bed", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [
    { name: "oak_planks", count: 6, value: "medium" },
    { name: "white_wool", count: 3, value: "medium" }
  ];
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("prepare_bed", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const updated = await store.readSnapshot();
  expect(result.ok).toBe(true);
  expect(updated.world.base.bed).not.toBeNull();
});

test.serial("prepare starter utilities places a furnace and stabilizes food", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.bot.hunger = 12;
  snapshot.bot.inventory = [{ name: "cobblestone", count: 8, value: "medium" }];
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("prepare_starter_utilities", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const updated = await store.readSnapshot();
  expect(result.ok).toBe(true);
  expect(updated.world.base.furnace).toEqual({ x: 11, y: 64, z: 6 });
  expect(updated.bot.hunger).toBeGreaterThan(12);
});

test.serial("recover skill eats stocked food before taking more risk", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.goal.missionPhase = "base-expansion";
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.bed = { x: 10, y: 64, z: 6 };
  snapshot.world.lastSafeShelter = { x: 10, y: 64, z: 5 };
  snapshot.bot.position = { x: 10, y: 64, z: 5 };
  snapshot.bot.hunger = 10;
  snapshot.bot.inventory = [{ name: "bread", count: 2, value: "low" }];
  snapshot.bot.toolAvailability = ["wooden_pickaxe", "wooden_axe", "wooden_shovel", "stone_pickaxe", "stone_axe", "stone_shovel"];
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("recover_safely", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  const updated = await store.readSnapshot();
  const bread = updated.bot.inventory.find((item) => item.name === "bread");

  expect(result.ok).toBe(true);
  expect(updated.bot.hunger).toBe(15);
  expect(bread?.count).toBe(1);
});

test.serial("recover mode falls back to shelter when health is low under threat", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  const snapshot = await store.readSnapshot();
  snapshot.goal.missionPhase = "base-expansion";
  snapshot.bot.position = { x: 0, y: 64, z: 0 };
  snapshot.bot.health = 6;
  snapshot.bot.hunger = 10;
  snapshot.bot.inventory = [{ name: "bread", count: 1, value: "low" }];
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.bed = { x: 10, y: 64, z: 6 };
  snapshot.world.lastSafeShelter = { x: 10, y: 64, z: 5 };
  snapshot.world.nearbyHostiles = ["zombie"];
  snapshot.bot.toolAvailability = ["wooden_pickaxe", "wooden_axe", "wooden_shovel", "stone_pickaxe", "stone_axe", "stone_shovel"];
  await store.writeSnapshot(snapshot);

  const result = await engine.tick(false);
  const updated = await store.readSnapshot();

  expect(result.mode).toBe("recover");
  expect(result.skill).toBe("recover_safely");
  expect(updated.bot.position).toEqual({ x: 10, y: 64, z: 5 });
});

test.serial("deterministic first-night flow relaxes after validated shelter stone tools bed and furnace", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  const snapshot = await store.readSnapshot();
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.siteValidated = true;
  snapshot.world.base.chest = { x: 11, y: 64, z: 5 };
  snapshot.world.base.craftingTable = { x: 12, y: 64, z: 5 };
  snapshot.world.base.furnace = { x: 11, y: 64, z: 6 };
  snapshot.world.base.bed = { x: 10, y: 64, z: 6 };
  snapshot.world.lastSafeShelter = { x: 10, y: 64, z: 5 };
  snapshot.bot.inventory = [{ name: "bread", count: 2, value: "low" }];
  snapshot.bot.toolAvailability = ["wooden_pickaxe", "wooden_axe", "wooden_shovel", "stone_pickaxe", "stone_axe", "stone_shovel"];
  await store.writeSnapshot(snapshot);

  const result = await engine.tick(false);
  const updated = await store.readSnapshot();

  expect(updated.goal.missionPhase).toBe("base-expansion");
  expect(updated.goal.subgoals[0]).toContain("keep the player safe");
  expect(result.skill).toBe("patrol_local_area");
});

test.serial("base expansion returns to base and deposits when carrying a large haul", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  const snapshot = await store.readSnapshot();
  snapshot.goal.missionPhase = "base-expansion";
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.siteValidated = true;
  snapshot.world.base.chest = { x: 12, y: 64, z: 5 };
  snapshot.world.base.craftingTable = { x: 11, y: 64, z: 5 };
  snapshot.world.base.furnace = { x: 11, y: 64, z: 6 };
  snapshot.world.base.bed = { x: 10, y: 64, z: 6 };
  snapshot.world.lastSafeShelter = { x: 10, y: 64, z: 5 };
  snapshot.bot.position = { x: 36, y: 64, z: 22 };
  snapshot.bot.inventory = [
    { name: "oak_log", count: 12, value: "medium" },
    { name: "cobblestone", count: 16, value: "medium" },
    { name: "bread", count: 2, value: "low" }
  ];
  snapshot.bot.toolAvailability = ["wooden_pickaxe", "wooden_axe", "wooden_shovel", "stone_pickaxe", "stone_axe", "stone_shovel"];
  await store.writeSnapshot(snapshot);

  const returnResult = await engine.tick(false);
  const afterReturn = await store.readSnapshot();
  expect(returnResult.skill).toBe("return_to_base");
  expect(afterReturn.bot.position).toEqual({ x: 10, y: 64, z: 5 });

  const depositResult = await engine.tick(false);
  const afterDeposit = await store.readSnapshot();
  expect(depositResult.skill).toBe("deposit_items");
  expect(afterDeposit.bot.inventory.find((item) => item.name === "oak_log")).toBeUndefined();
});

test.serial("discover inspiration prefers curated sources before web search", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  config.enableInspirationWebSearch = true;
  snapshot.inspiration.approvedSources = [
    {
      id: "source-1",
      kind: "curated-url",
      url: "https://example.com/tudor-cottage",
      title: "Tudor Cottage",
      notes: "Half-timbered village house",
      tags: ["tudor", "cottage"],
      approved: true,
      addedAt: new Date().toISOString()
    },
    {
      id: "source-2",
      kind: "web-search",
      url: "stone watchtower references",
      title: "stone watchtower references",
      notes: "search expansion",
      tags: ["gothic", "watchtower"],
      approved: true,
      addedAt: new Date().toISOString()
    }
  ];

  const candidates = discoverInspirationCandidates(snapshot, config);

  expect(candidates[0]?.discoveryMethod).toBe("curated");
  expect(candidates[1]?.discoveryMethod).toBe("web-search");
});

test.serial("translation creates a style-adapted minecraft build brief", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const snapshot = await store.readSnapshot();

  const brief = translateCandidateToBuildBrief(
    {
      candidateId: "candidate-1",
      sourceId: "source-1",
      sourceKind: "curated-url",
      sourceUrl: "https://example.com/tudor-cottage",
      sourceTitle: "Tudor Cottage",
      summary: "Half-timber cottage with steep roof and stone base",
      styleTags: ["tudor", "cottage"],
      structureTypeHints: ["cottage"],
      discoveredAt: new Date().toISOString(),
      discoveryMethod: "curated"
    },
    snapshot
  );

  expect(brief.structureType).toBe("cottage");
  expect(brief.styleTags).toContain("tudor");
  expect(brief.materialPalette.primary).toContain("oak_planks");
  expect(brief.buildPhases.length).toBeGreaterThan(2);
});

test.serial("base expansion with approved sources chooses inspiration planning", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const snapshot = await store.readSnapshot();
  snapshot.goal.missionPhase = "base-expansion";
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.bed = { x: 10, y: 64, z: 6 };
  snapshot.world.base.chest = { x: 11, y: 64, z: 5 };
  snapshot.world.base.craftingTable = { x: 12, y: 64, z: 5 };
  snapshot.world.lastSafeShelter = { x: 10, y: 64, z: 5 };
  snapshot.inspiration.approvedSources = [
    {
      id: "source-1",
      kind: "curated-url",
      url: "https://example.com/watchtower",
      title: "Village Watchtower",
      notes: "",
      tags: ["watchtower", "gothic"],
      approved: true,
      addedAt: new Date().toISOString()
    }
  ];

  const decision = chooseInspiredExpansionDecision(snapshot);

  expect(decision?.skill).toBe("discover_inspiration");
});

test.serial("base expansion prefers town service restock before new briefs when bakery stock is low", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const snapshot = await store.readSnapshot();
  snapshot.goal.missionPhase = "base-expansion";
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.base.chest = { x: 11, y: 64, z: 5 };
  snapshot.inspiration.approvedSources = [
    {
      id: "source-1",
      kind: "curated-url",
      url: "https://example.com/watchtower",
      title: "Village Watchtower",
      notes: "",
      tags: ["watchtower", "gothic"],
      approved: true,
      addedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-bakery-built",
      candidateId: "candidate-bakery-built",
      sourceUrl: "https://example.com/bakery",
      sourceTitle: "Lane Bakery",
      styleTags: ["farmhouse"],
      structureType: "bakery",
      footprint: { width: 5, length: 6, shape: "rectangular" },
      heightBands: ["foundation"],
      levels: 1,
      keyMotifs: ["oven nook"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["serve homes"],
      buildPhases: [{ id: "foundation", label: "Service Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "bakery built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];

  const decision = chooseInspiredExpansionDecision(snapshot);
  expect(decision?.skill).toBe("restock_town_services");
});

test.serial("select expansion project only auto-queues noncritical briefs", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-critical",
      candidateId: "candidate-critical",
      sourceUrl: "https://example.com/hall",
      sourceTitle: "Stone Hall",
      styleTags: ["medieval"],
      structureType: "hall",
      footprint: { width: 9, length: 13, shape: "rectangular" },
      heightBands: ["foundation", "wall plate", "roofline"],
      levels: 2,
      keyMotifs: ["arched openings"],
      materialPalette: { primary: ["stone_bricks"], secondary: ["oak_planks"], accents: ["lantern"], fallback: ["stone"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near base"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "critical",
      confidence: 0.7,
      translationRationale: "critical hall",
      approvalStatus: "pending-approval",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-noncritical",
      candidateId: "candidate-noncritical",
      sourceUrl: "https://example.com/watchtower",
      sourceTitle: "Stone Watchtower",
      styleTags: ["gothic"],
      structureType: "watchtower",
      footprint: { width: 5, length: 5, shape: "tower" },
      heightBands: ["base", "midshaft"],
      levels: 3,
      keyMotifs: ["vertical emphasis"],
      materialPalette: { primary: ["stone_bricks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["stone"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["at edge of town"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "safe watchtower",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];

  const result = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  expect(result.ok).toBe(true);
  expect(snapshot.inspiration.activeProject).toBeNull();
  expect(snapshot.inspiration.projectQueue).toHaveLength(1);
  expect(snapshot.inspiration.projectQueue[0]?.briefId).toBe("brief-noncritical");
});

test.serial("housing briefs stay gated until storage and commerce are established", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-cottage-gated",
      candidateId: "candidate-cottage-gated",
      sourceUrl: "https://example.com/cottage",
      sourceTitle: "Tudor Cottage",
      styleTags: ["tudor"],
      structureType: "cottage",
      footprint: { width: 7, length: 9, shape: "rectangular" },
      heightBands: ["foundation", "roofline"],
      levels: 1,
      keyMotifs: ["timber framing"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["align with residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "gated cottage",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-storage-unlock",
      candidateId: "candidate-storage-unlock",
      sourceUrl: "https://example.com/storage",
      sourceTitle: "Storage Annex",
      styleTags: ["farmhouse"],
      structureType: "storage_annex",
      footprint: { width: 7, length: 5, shape: "rectangular" },
      heightBands: ["base", "roof"],
      levels: 1,
      keyMotifs: ["stockpile edge"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["chest"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near the shelter path"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "unlock storage",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];

  const firstResult = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(firstResult.ok).toBe(true);
  expect(snapshot.inspiration.projectQueue[0]?.briefId).toBe("brief-storage-unlock");

  snapshot.inspiration.projectQueue = [];
  snapshot.inspiration.acceptedBuildBriefs = snapshot.inspiration.acceptedBuildBriefs.map((brief) =>
    brief.structureType === "storage_annex" || brief.structureType === "market_stall"
      ? { ...brief, approvalStatus: "built" }
      : brief
  );
  snapshot.inspiration.acceptedBuildBriefs.push({
    briefId: "brief-market-unlock",
    candidateId: "candidate-market-unlock",
    sourceUrl: "https://example.com/market",
    sourceTitle: "Market Stall",
    styleTags: ["market"],
    structureType: "market_stall",
    footprint: { width: 5, length: 4, shape: "rectangular" },
    heightBands: ["base"],
    levels: 1,
    keyMotifs: ["open front"],
    materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
    terrainConstraints: ["flat ground"],
    placementHints: ["near roads"],
    buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
    riskTier: "noncritical",
    confidence: 0.8,
    translationRationale: "unlock market",
    approvalStatus: "built",
    translatedAt: new Date().toISOString()
  });

  const secondResult = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(secondResult.ok).toBe(true);
  expect(snapshot.inspiration.projectQueue[0]?.briefId).toBe("brief-cottage-gated");
});

test.serial("town house briefs stay gated until a cottage and neighborhood infrastructure exist", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-town-house-gated",
      candidateId: "candidate-town-house-gated",
      sourceUrl: "https://example.com/town-house",
      sourceTitle: "Compact Town House",
      styleTags: ["medieval"],
      structureType: "town_house",
      footprint: { width: 5, length: 8, shape: "rectangular" },
      heightBands: ["foundation", "main floor", "upper floor", "roofline"],
      levels: 2,
      keyMotifs: ["narrow frontage"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.81,
      translationRationale: "gated town house",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-storage-built",
      candidateId: "candidate-storage-built",
      sourceUrl: "https://example.com/storage",
      sourceTitle: "Storage Annex",
      styleTags: ["farmhouse"],
      structureType: "storage_annex",
      footprint: { width: 7, length: 5, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["stockpile edge"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["chest"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near path"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "storage built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-market-built",
      candidateId: "candidate-market-built",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];

  const beforeNeighborhoodReady = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(beforeNeighborhoodReady.ok).toBe(false);
  expect(snapshot.inspiration.projectQueue).toHaveLength(0);

  snapshot.inspiration.acceptedBuildBriefs.push({
    briefId: "brief-cottage-built",
    candidateId: "candidate-cottage-built",
    sourceUrl: "https://example.com/cottage",
    sourceTitle: "Tudor Cottage",
    styleTags: ["tudor"],
    structureType: "cottage",
    footprint: { width: 7, length: 9, shape: "rectangular" },
    heightBands: ["foundation"],
    levels: 1,
    keyMotifs: ["timber framing"],
    materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
    terrainConstraints: ["flat ground"],
    placementHints: ["residential ring"],
    buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
    riskTier: "noncritical",
    confidence: 0.8,
    translationRationale: "cottage built",
    approvalStatus: "built",
    translatedAt: new Date().toISOString()
  });
  snapshot.world.base.logistics.supplyRoutes = [
    {
      routeId: "route-1",
      projectId: "project-cottage",
      briefId: "brief-cottage-built",
      kind: "base_to_project",
      markerItem: "torch",
      from: { x: 0, y: 64, z: 0 },
      to: { x: 6, y: 64, z: 10 },
      markerPositions: [],
      corridorItem: "oak_planks",
      corridorPositions: [],
      corridorCompletedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];

  const afterNeighborhoodReady = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(afterNeighborhoodReady.ok).toBe(true);
  expect(snapshot.inspiration.projectQueue[0]?.briefId).toBe("brief-town-house-gated");
});

test.serial("workshop briefs stay gated until commerce and dense housing are established", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-workshop-gated",
      candidateId: "candidate-workshop-gated",
      sourceUrl: "https://example.com/workshop",
      sourceTitle: "Lane Workshop",
      styleTags: ["industrial"],
      structureType: "workshop",
      footprint: { width: 6, length: 7, shape: "rectangular" },
      heightBands: ["foundation", "shop wall"],
      levels: 1,
      keyMotifs: ["street work bay"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["front the main lane"],
      buildPhases: [{ id: "foundation", label: "Trade Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.81,
      translationRationale: "gated workshop",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-market-built",
      candidateId: "candidate-market-built",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];

  const beforeTownReady = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(beforeTownReady.ok).toBe(false);
  expect(snapshot.inspiration.projectQueue).toHaveLength(0);

  snapshot.inspiration.acceptedBuildBriefs.push({
    briefId: "brief-town-house-built",
    candidateId: "candidate-town-house-built",
    sourceUrl: "https://example.com/town-house",
    sourceTitle: "Compact Town House",
    styleTags: ["medieval"],
    structureType: "town_house",
    footprint: { width: 5, length: 8, shape: "rectangular" },
    heightBands: ["foundation", "main floor", "upper floor", "roofline"],
    levels: 2,
    keyMotifs: ["narrow frontage"],
    materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
    terrainConstraints: ["flat ground"],
    placementHints: ["residential ring"],
    buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
    riskTier: "noncritical",
    confidence: 0.82,
    translationRationale: "town house built",
    approvalStatus: "built",
    translatedAt: new Date().toISOString()
  });

  const afterTownReady = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(afterTownReady.ok).toBe(true);
  expect(snapshot.inspiration.projectQueue[0]?.briefId).toBe("brief-workshop-gated");
});

test.serial("smithy briefs stay gated until workshop frontage is established", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-smithy-gated",
      candidateId: "candidate-smithy-gated",
      sourceUrl: "https://example.com/smithy",
      sourceTitle: "Lane Smithy",
      styleTags: ["industrial"],
      structureType: "smithy",
      footprint: { width: 6, length: 6, shape: "rectangular" },
      heightBands: ["foundation", "stone bay"],
      levels: 1,
      keyMotifs: ["open forge mouth"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["chest"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["front the trade lane"],
      buildPhases: [{ id: "foundation", label: "Forge Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "gated smithy",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-market-built",
      candidateId: "candidate-market-built",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-town-house-built",
      candidateId: "candidate-town-house-built",
      sourceUrl: "https://example.com/town-house",
      sourceTitle: "Compact Town House",
      styleTags: ["medieval"],
      structureType: "town_house",
      footprint: { width: 5, length: 8, shape: "rectangular" },
      heightBands: ["foundation", "main floor", "upper floor", "roofline"],
      levels: 2,
      keyMotifs: ["narrow frontage"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "town house built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];

  const beforeWorkshopReady = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(beforeWorkshopReady.ok).toBe(false);
  expect(snapshot.inspiration.projectQueue).toHaveLength(0);

  snapshot.inspiration.acceptedBuildBriefs.push({
    briefId: "brief-workshop-built",
    candidateId: "candidate-workshop-built",
    sourceUrl: "https://example.com/workshop",
    sourceTitle: "Lane Workshop",
    styleTags: ["industrial"],
    structureType: "workshop",
    footprint: { width: 6, length: 7, shape: "rectangular" },
    heightBands: ["foundation", "shop wall", "roofline", "forge corner"],
    levels: 1,
    keyMotifs: ["street work bay"],
    materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
    terrainConstraints: ["flat ground"],
    placementHints: ["front the main lane"],
    buildPhases: [{ id: "foundation", label: "Trade Pad", goal: "prep", autoExecutable: true }],
    riskTier: "noncritical",
    confidence: 0.84,
    translationRationale: "workshop built",
    approvalStatus: "built",
    translatedAt: new Date().toISOString()
  });

  const afterWorkshopReady = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(afterWorkshopReady.ok).toBe(true);
  expect(snapshot.inspiration.projectQueue[0]?.briefId).toBe("brief-smithy-gated");
});

test.serial("bakery briefs stay gated until a district has housing commerce and utility support", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-bakery-gated",
      candidateId: "candidate-bakery-gated",
      sourceUrl: "https://example.com/bakery",
      sourceTitle: "Lane Bakery",
      styleTags: ["farmhouse"],
      structureType: "bakery",
      footprint: { width: 5, length: 6, shape: "rectangular" },
      heightBands: ["foundation", "shop front"],
      levels: 1,
      keyMotifs: ["oven nook"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["serve the nearby homes and trade lane"],
      buildPhases: [{ id: "foundation", label: "Service Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "gated bakery",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-market-built",
      candidateId: "candidate-market-built",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-cottage-built",
      candidateId: "candidate-cottage-built",
      sourceUrl: "https://example.com/cottage",
      sourceTitle: "Tudor Cottage",
      styleTags: ["tudor"],
      structureType: "cottage",
      footprint: { width: 7, length: 9, shape: "rectangular" },
      heightBands: ["foundation"],
      levels: 1,
      keyMotifs: ["timber framing"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "cottage built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];

  const beforeUtilityReady = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(beforeUtilityReady.ok).toBe(false);
  expect(snapshot.inspiration.projectQueue).toHaveLength(0);

  snapshot.inspiration.acceptedBuildBriefs.push({
    briefId: "brief-workshop-built",
    candidateId: "candidate-workshop-built",
    sourceUrl: "https://example.com/workshop",
    sourceTitle: "Lane Workshop",
    styleTags: ["industrial"],
    structureType: "workshop",
    footprint: { width: 6, length: 7, shape: "rectangular" },
    heightBands: ["foundation", "shop wall", "roofline", "forge corner"],
    levels: 1,
    keyMotifs: ["street work bay"],
    materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
    terrainConstraints: ["flat ground"],
    placementHints: ["front the main lane"],
    buildPhases: [{ id: "foundation", label: "Trade Pad", goal: "prep", autoExecutable: true }],
    riskTier: "noncritical",
    confidence: 0.84,
    translationRationale: "workshop built",
    approvalStatus: "built",
    translatedAt: new Date().toISOString()
  });

  const afterUtilityReady = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });
  expect(afterUtilityReady.ok).toBe(true);
  expect(snapshot.inspiration.projectQueue[0]?.briefId).toBe("brief-bakery-gated");
});

test.serial("district service selection prefers bakery once housing commerce and utility are present", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.inspiration.recentStructureTypes = ["town_house"];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-bakery-ready",
      candidateId: "candidate-bakery-ready",
      sourceUrl: "https://example.com/bakery",
      sourceTitle: "Lane Bakery",
      styleTags: ["farmhouse"],
      structureType: "bakery",
      footprint: { width: 5, length: 6, shape: "rectangular" },
      heightBands: ["foundation", "shop front", "roofline", "oven corner"],
      levels: 1,
      keyMotifs: ["oven nook"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["serve the nearby homes and trade lane"],
      buildPhases: [{ id: "foundation", label: "Service Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.84,
      translationRationale: "bakery ready",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-smithy-ready",
      candidateId: "candidate-smithy-ready",
      sourceUrl: "https://example.com/smithy",
      sourceTitle: "Lane Smithy",
      styleTags: ["industrial"],
      structureType: "smithy",
      footprint: { width: 6, length: 6, shape: "rectangular" },
      heightBands: ["foundation", "stone bay", "forge hood", "street trim"],
      levels: 1,
      keyMotifs: ["open forge mouth"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["chest"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["front the trade lane"],
      buildPhases: [{ id: "foundation", label: "Forge Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "smithy ready",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-storage-built",
      candidateId: "candidate-storage-built",
      sourceUrl: "https://example.com/storage",
      sourceTitle: "Storage Annex",
      styleTags: ["farmhouse"],
      structureType: "storage_annex",
      footprint: { width: 7, length: 5, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["stockpile edge"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["chest"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near the shelter path"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "storage built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-market-built",
      candidateId: "candidate-market-built",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-cottage-built",
      candidateId: "candidate-cottage-built",
      sourceUrl: "https://example.com/cottage",
      sourceTitle: "Tudor Cottage",
      styleTags: ["tudor"],
      structureType: "cottage",
      footprint: { width: 7, length: 9, shape: "rectangular" },
      heightBands: ["foundation"],
      levels: 1,
      keyMotifs: ["timber framing"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "cottage built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-town-house-built",
      candidateId: "candidate-town-house-built",
      sourceUrl: "https://example.com/town-house",
      sourceTitle: "Compact Town House",
      styleTags: ["medieval"],
      structureType: "town_house",
      footprint: { width: 5, length: 8, shape: "rectangular" },
      heightBands: ["foundation", "main floor", "upper floor", "roofline"],
      levels: 2,
      keyMotifs: ["narrow frontage"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "town house built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-workshop-built",
      candidateId: "candidate-workshop-built",
      sourceUrl: "https://example.com/workshop",
      sourceTitle: "Lane Workshop",
      styleTags: ["industrial"],
      structureType: "workshop",
      footprint: { width: 6, length: 7, shape: "rectangular" },
      heightBands: ["foundation", "shop wall", "roofline", "forge corner"],
      levels: 1,
      keyMotifs: ["street work bay"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["front the main lane"],
      buildPhases: [{ id: "foundation", label: "Trade Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.84,
      translationRationale: "workshop built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];

  const result = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  expect(result.ok).toBe(true);
  expect(snapshot.inspiration.projectQueue[0]?.briefId).toBe("brief-bakery-ready");
});

test.serial("mixed frontage selection prefers residential follow-up after a market build when both zones are available", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.inspiration.recentStructureTypes = ["market_stall"];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-cottage-ready",
      candidateId: "candidate-cottage-ready",
      sourceUrl: "https://example.com/cottage",
      sourceTitle: "Tudor Cottage",
      styleTags: ["tudor"],
      structureType: "cottage",
      footprint: { width: 7, length: 9, shape: "rectangular" },
      heightBands: ["foundation", "roofline"],
      levels: 1,
      keyMotifs: ["timber framing"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "cottage ready",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-workshop-ready",
      candidateId: "candidate-workshop-ready",
      sourceUrl: "https://example.com/workshop",
      sourceTitle: "Lane Workshop",
      styleTags: ["industrial"],
      structureType: "workshop",
      footprint: { width: 6, length: 7, shape: "rectangular" },
      heightBands: ["foundation", "shop wall", "roofline", "forge corner"],
      levels: 1,
      keyMotifs: ["street work bay"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["front the main lane"],
      buildPhases: [{ id: "foundation", label: "Trade Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.84,
      translationRationale: "workshop ready",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-storage-built",
      candidateId: "candidate-storage-built",
      sourceUrl: "https://example.com/storage",
      sourceTitle: "Storage Annex",
      styleTags: ["farmhouse"],
      structureType: "storage_annex",
      footprint: { width: 7, length: 5, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["stockpile edge"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["chest"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near the shelter path"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "storage built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-market-built",
      candidateId: "candidate-market-built",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-town-house-built",
      candidateId: "candidate-town-house-built",
      sourceUrl: "https://example.com/town-house",
      sourceTitle: "Compact Town House",
      styleTags: ["medieval"],
      structureType: "town_house",
      footprint: { width: 5, length: 8, shape: "rectangular" },
      heightBands: ["foundation", "main floor", "upper floor", "roofline"],
      levels: 2,
      keyMotifs: ["narrow frontage"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "town house built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];

  const result = await executeSkill("select_expansion_project", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  expect(result.ok).toBe(true);
  expect(snapshot.inspiration.projectQueue[0]?.briefId).toBe("brief-cottage-ready");
});

test.serial("frontage site selection advances street blocks for market lane utilities", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-market-built",
      candidateId: "candidate-market-built",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-town-house-built",
      candidateId: "candidate-town-house-built",
      sourceUrl: "https://example.com/town-house",
      sourceTitle: "Compact Town House",
      styleTags: ["medieval"],
      structureType: "town_house",
      footprint: { width: 5, length: 8, shape: "rectangular" },
      heightBands: ["foundation", "main floor", "upper floor", "roofline"],
      levels: 2,
      keyMotifs: ["narrow frontage"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "town house built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-workshop-frontage",
      candidateId: "candidate-workshop-frontage",
      sourceUrl: "https://example.com/workshop",
      sourceTitle: "Lane Workshop",
      styleTags: ["industrial"],
      structureType: "workshop",
      footprint: { width: 6, length: 7, shape: "rectangular" },
      heightBands: ["foundation", "shop wall", "roofline", "forge corner"],
      levels: 1,
      keyMotifs: ["street work bay"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["furnace"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["front the main lane"],
      buildPhases: [{ id: "foundation", label: "Trade Pad", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.84,
      translationRationale: "frontage workshop",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-workshop-frontage",
      briefId: "brief-workshop-frontage",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];
  await store.writeSnapshot(snapshot);

  const result = await executeSkill("choose_expansion_site", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  expect(result.ok).toBe(true);
  expect(snapshot.inspiration.activeProject?.zoneId).toBe("market_lane-workshop");
  expect(snapshot.inspiration.activeProject?.siteReason).toContain("frontage slot 2");
  expect(snapshot.inspiration.activeProject?.site?.x).toBeGreaterThan(18);
});

test.serial("town status reports housing stage after residential structures are built", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const snapshot = await store.readSnapshot();
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-storage-built",
      candidateId: "candidate-storage-built",
      sourceUrl: "https://example.com/storage",
      sourceTitle: "Storage Annex",
      styleTags: ["farmhouse"],
      structureType: "storage_annex",
      footprint: { width: 7, length: 5, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["stockpile edge"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["chest"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near path"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "storage built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-market-built",
      candidateId: "candidate-market-built",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-cottage-built",
      candidateId: "candidate-cottage-built",
      sourceUrl: "https://example.com/cottage",
      sourceTitle: "Tudor Cottage",
      styleTags: ["tudor"],
      structureType: "cottage",
      footprint: { width: 7, length: 9, shape: "rectangular" },
      heightBands: ["foundation"],
      levels: 1,
      keyMotifs: ["timber framing"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "cottage built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];

  const report = summarizeTownStatus(snapshot);
  expect(report.settlementStage).toBe("housing");
});

test.serial("town status reports town stage after townhouse density is established", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const snapshot = await store.readSnapshot();
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-storage-built",
      candidateId: "candidate-storage-built",
      sourceUrl: "https://example.com/storage",
      sourceTitle: "Storage Annex",
      styleTags: ["farmhouse"],
      structureType: "storage_annex",
      footprint: { width: 7, length: 5, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["stockpile edge"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["chest"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near the shelter path"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "storage built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-market-built",
      candidateId: "candidate-market-built",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-town-house-built",
      candidateId: "candidate-town-house-built",
      sourceUrl: "https://example.com/town-house",
      sourceTitle: "Compact Town House",
      styleTags: ["medieval"],
      structureType: "town_house",
      footprint: { width: 5, length: 8, shape: "rectangular" },
      heightBands: ["foundation", "main floor", "upper floor", "roofline"],
      levels: 2,
      keyMotifs: ["narrow frontage"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["residential ring"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.82,
      translationRationale: "town house built",
      approvalStatus: "built",
      translatedAt: new Date().toISOString()
    }
  ];

  const report = summarizeTownStatus(snapshot);
  expect(report.settlementStage).toBe("town");
});

test.serial("queued project drives the next inspiration decision before a new brief is selected", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const snapshot = await store.readSnapshot();
  snapshot.goal.missionPhase = "base-expansion";
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.inspiration.approvedSources = [
    {
      id: "source-1",
      kind: "curated-url",
      url: "https://example.com/watchtower",
      title: "Village Watchtower",
      notes: "",
      tags: ["watchtower", "gothic"],
      approved: true,
      addedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-watchtower",
      candidateId: "candidate-watchtower",
      sourceUrl: "https://example.com/watchtower",
      sourceTitle: "Village Watchtower",
      styleTags: ["gothic"],
      structureType: "watchtower",
      footprint: { width: 5, length: 5, shape: "tower" },
      heightBands: ["base", "midshaft"],
      levels: 3,
      keyMotifs: ["vertical emphasis"],
      materialPalette: { primary: ["stone_bricks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["stone"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["at edge of town"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "safe watchtower",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.cachedCandidates = [
    {
      candidateId: "candidate-watchtower",
      sourceId: "source-1",
      sourceKind: "curated-url",
      sourceUrl: "https://example.com/watchtower",
      sourceTitle: "Village Watchtower",
      summary: "Compact stone tower with lantern cap",
      styleTags: ["gothic"],
      structureTypeHints: ["watchtower"],
      discoveredAt: new Date().toISOString(),
      discoveryMethod: "curated"
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-brief-watchtower",
      briefId: "brief-watchtower",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];

  const decision = chooseInspiredExpansionDecision(snapshot);

  expect(decision?.skill).toBe("choose_expansion_site");
});

test.serial("choosing an expansion site promotes the next queued project when no project is active", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-watchtower",
      candidateId: "candidate-watchtower",
      sourceUrl: "https://example.com/watchtower",
      sourceTitle: "Village Watchtower",
      styleTags: ["gothic"],
      structureType: "watchtower",
      footprint: { width: 5, length: 5, shape: "tower" },
      heightBands: ["base", "midshaft"],
      levels: 3,
      keyMotifs: ["vertical emphasis"],
      materialPalette: { primary: ["stone_bricks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["stone"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["at edge of town"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "safe watchtower",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-brief-watchtower",
      briefId: "brief-watchtower",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];

  const result = await executeSkill("choose_expansion_site", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  expect(result.ok).toBe(true);
  expect(snapshot.inspiration.activeProject?.briefId).toBe("brief-watchtower");
  expect(snapshot.inspiration.activeProject?.status).toBe("building");
  expect(snapshot.inspiration.activeProject?.zoneId).toBe("defense_edge-watchtower");
  expect(snapshot.inspiration.activeProject?.siteReason).toContain("defense edge");
  expect(snapshot.world.base.townZones[0]?.kind).toBe("defense_edge");
  expect(snapshot.inspiration.projectQueue).toHaveLength(0);
});

test.serial("town status includes zone summaries for organized settlement layout", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const snapshot = await store.readSnapshot();
  snapshot.world.base.townZones = [
    {
      zoneId: "market_lane-market_stall",
      kind: "market_lane",
      center: { x: 18, y: 64, z: 11 },
      radius: 6,
      structures: ["market_stall"],
      notes: "Keep light commerce and path-side builds near the main corridor.",
      updatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.activeProject = {
    projectId: "project-market",
    briefId: "brief-market",
    status: "building",
    site: { x: 18, y: 64, z: 11 },
    zoneId: "market_lane-market_stall",
    siteReason: "Placed market stall in market lane to keep the town layout coherent.",
    currentPhaseId: "foundation",
    completedPhaseIds: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-market",
      candidateId: "candidate-market",
      sourceUrl: "https://example.com/market",
      sourceTitle: "Market Stall",
      styleTags: ["market"],
      structureType: "market_stall",
      footprint: { width: 5, length: 4, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["open front"],
      materialPalette: { primary: ["oak_planks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["oak_log"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near roads"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "market zone report test",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];

  const report = summarizeTownStatus(snapshot);
  expect(report.activeProject?.zoneId).toBe("market_lane-market_stall");
  expect(report.zones[0]?.kind).toBe("market_lane");
  expect(report.summary).toContain("market lane");
});

test.serial("town queue reporting only shows queued projects", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const snapshot = await store.readSnapshot();
  snapshot.inspiration.pendingBriefId = "brief-pending";
  snapshot.inspiration.acceptedBuildBriefs = [
    {
      briefId: "brief-pending",
      candidateId: "candidate-pending",
      sourceUrl: "https://example.com/garden-wall",
      sourceTitle: "Garden Wall",
      styleTags: ["rustic"],
      structureType: "garden_wall",
      footprint: { width: 7, length: 3, shape: "rectangular" },
      heightBands: ["base"],
      levels: 1,
      keyMotifs: ["planter edge"],
      materialPalette: { primary: ["cobblestone"], secondary: ["oak_planks"], accents: ["lantern"], fallback: ["stone"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["near gardens"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.65,
      translationRationale: "pending wall",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    },
    {
      briefId: "brief-queued",
      candidateId: "candidate-queued",
      sourceUrl: "https://example.com/watchtower",
      sourceTitle: "Watchtower",
      styleTags: ["gothic"],
      structureType: "watchtower",
      footprint: { width: 5, length: 5, shape: "tower" },
      heightBands: ["base", "midshaft"],
      levels: 3,
      keyMotifs: ["vertical emphasis"],
      materialPalette: { primary: ["stone_bricks"], secondary: ["cobblestone"], accents: ["lantern"], fallback: ["stone"] },
      terrainConstraints: ["flat ground"],
      placementHints: ["at edge of town"],
      buildPhases: [{ id: "foundation", label: "Foundation", goal: "prep", autoExecutable: true }],
      riskTier: "noncritical",
      confidence: 0.8,
      translationRationale: "queued watchtower",
      approvalStatus: "auto-approved",
      translatedAt: new Date().toISOString()
    }
  ];
  snapshot.inspiration.projectQueue = [
    {
      projectId: "project-brief-queued",
      briefId: "brief-queued",
      status: "auto-queued",
      site: null,
      zoneId: null,
      siteReason: null,
      currentPhaseId: "foundation",
      completedPhaseIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];

  const report = readTownQueue(snapshot.inspiration);

  expect(report.queueLength).toBe(1);
  expect(report.entries).toHaveLength(1);
  expect(report.entries[0]?.briefId).toBe("brief-queued");
  expect(report.entries[0]?.queued).toBe(true);
});

test.serial("autonomy emits join and visible events when the main player appears", async () => {
  const env = { HOME: testHome } as NodeJS.ProcessEnv;
  const store = new RuntimeStore(env);
  await store.init();
  const seeded = await store.readSnapshot();
  seeded.players = [
    {
      username: "mwoodward",
      position: { x: 8, y: 64, z: 3 },
      distanceFromBot: 8.5,
      online: false,
      visible: false,
      lastSeenAt: null,
      lastJoinedAt: null,
      lastLeftAt: null,
      health: 20,
      heading: "east",
      threatProximity: 0,
      recentChat: [],
      recentRequests: []
    }
  ];
  await store.writeSnapshot(seeded);
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  await writeJsonFile(getLiveBotStatePath(env), {
    running: true,
    connected: true,
    players: ["codex-bot", "mwoodward"],
    position: { x: 12, y: 64, z: 9 }
  });

  await engine.tick(false);

  const events = await store.readRecentEvents(10);
  expect(events.some((event) => event.type === "player_joined" && event.detail.username === "mwoodward")).toBe(true);
  expect(events.some((event) => event.type === "player_visible" && event.detail.username === "mwoodward")).toBe(true);

  const snapshot = await store.readSnapshot();
  const player = snapshot.players.find((entry) => entry.username === "mwoodward");
  expect(player?.online).toBe(true);
  expect(player?.visible).toBe(true);
  expect(player?.lastJoinedAt).toBeTruthy();
});

test.serial("autonomy emits a leave event when the main player disappears", async () => {
  const env = { HOME: testHome } as NodeJS.ProcessEnv;
  const store = new RuntimeStore(env);
  await store.init();
  const snapshot = await store.readSnapshot();
  snapshot.players = [
    {
      username: "mwoodward",
      position: { x: 18, y: 64, z: 6 },
      distanceFromBot: 5,
      online: true,
      visible: true,
      lastSeenAt: new Date().toISOString(),
      lastJoinedAt: new Date().toISOString(),
      lastLeftAt: null,
      health: 20,
      heading: "east",
      threatProximity: 0,
      recentChat: [],
      recentRequests: []
    }
  ];
  await store.writeSnapshot(snapshot);

  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  await writeJsonFile(getLiveBotStatePath(env), {
    running: true,
    connected: true,
    players: ["codex-bot"],
    position: { x: 12, y: 64, z: 9 }
  });

  await engine.tick(false);

  const events = await store.readRecentEvents(10);
  expect(events.some((event) => event.type === "player_left" && event.detail.username === "mwoodward")).toBe(true);

  const updated = await store.readSnapshot();
  const player = updated.players.find((entry) => entry.username === "mwoodward");
  expect(player?.online).toBe(false);
  expect(player?.visible).toBe(false);
  expect(player?.lastLeftAt).toBeTruthy();
});

test.serial("follow_player does not fall back to another player when the main player is absent", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const snapshot = await store.readSnapshot();
  const config = await store.readConfig();

  snapshot.players = [
    {
      username: "another-player",
      position: { x: 30, y: 64, z: 30 },
      distanceFromBot: 10,
      online: true,
      visible: true,
      lastSeenAt: new Date().toISOString(),
      lastJoinedAt: new Date().toISOString(),
      lastLeftAt: null,
      health: 20,
      heading: "north",
      threatProximity: 0,
      recentChat: [],
      recentRequests: []
    },
    {
      username: "mwoodward",
      position: { x: 8, y: 64, z: 3 },
      distanceFromBot: 8.5,
      online: false,
      visible: false,
      lastSeenAt: null,
      lastJoinedAt: null,
      lastLeftAt: null,
      health: 20,
      heading: "east",
      threatProximity: 0,
      recentChat: [],
      recentRequests: []
    }
  ];

  const result = await executeSkill("follow_player", {
    harness,
    snapshot,
    mainPlayer: "mwoodward",
    config
  });

  expect(result.ok).toBe(false);
  expect(result.summary).toContain("not currently visible");
});

test.serial("starter-base bootstrap completes before handing off to the broader loop", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  const result = await bootstrapStarterBase(store, engine, {
    maxTicks: 24,
    maxIdleSteps: 3
  });

  const snapshot = await store.readSnapshot();
  expect(result.completed).toBe(true);
  expect(snapshot.goal.missionPhase).toBe("base-expansion");
  expect(snapshot.world.lastSafeShelter).not.toBeNull();
  expect(snapshot.world.base.bed).not.toBeNull();
  expect(snapshot.world.base.furnace).not.toBeNull();
});

test.serial("starter-base bootstrap reports stalled when the main player is not visible", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);
  const snapshot = await store.readSnapshot();
  snapshot.players = [
    {
      username: "mwoodward",
      position: { x: 8, y: 64, z: 3 },
      distanceFromBot: 8.5,
      online: false,
      visible: false,
      lastSeenAt: null,
      lastJoinedAt: null,
      lastLeftAt: null,
      health: 20,
      heading: "east",
      threatProximity: 0,
      recentChat: [],
      recentRequests: []
    }
  ];
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  snapshot.world.nearbyResources = ["water", "oak_log", "stone_patch"];
  await store.writeSnapshot(snapshot);

  const result = await bootstrapStarterBase(store, engine, {
    maxTicks: 8,
    maxIdleSteps: 2
  });

  expect(result.completed).toBe(false);
  expect(result.reason).toBe("stalled");
  expect(result.lastSummary).toContain("visible nearby");
});

test.serial("deterministic first-night flow searches for the main player before siting the base", async () => {
  const store = new RuntimeStore({ HOME: testHome } as NodeJS.ProcessEnv);
  await store.init();
  const harness = new MockMinecraftHarness(store);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);
  const snapshot = await store.readSnapshot();

  snapshot.players = [
    {
      username: "mwoodward",
      position: { x: 18, y: 64, z: 12 },
      distanceFromBot: 22,
      online: true,
      visible: false,
      lastSeenAt: new Date().toISOString(),
      lastJoinedAt: new Date().toISOString(),
      lastLeftAt: null,
      health: 20,
      heading: "east",
      threatProximity: 0,
      recentChat: [],
      recentRequests: []
    }
  ];
  snapshot.world.base.anchor = { x: 10, y: 64, z: 5 };
  await store.writeSnapshot(snapshot);

  const result = await engine.tick(false);
  const updated = await store.readSnapshot();

  expect(result.skill).toBe("find_main_player");
  expect(result.summary).toContain("Searching for");
  expect(updated.bot.position).not.toEqual({ x: 0, y: 64, z: 0 });
});
