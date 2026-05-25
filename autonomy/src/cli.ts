import { defaultConfig } from "./defaults.ts";
import path from "node:path";
import process from "node:process";
import { bootstrapStarterBase } from "./bootstrap.ts";
import { makeEvent } from "./events.ts";
import { HybridMinecraftHarness } from "./harness/hybridHarness.ts";
import { LiveMinecraftHarness } from "./harness/liveHarness.ts";
import { MockMinecraftHarness } from "./harness/mockHarness.ts";
import { readMemoryHistory, readTownQueue, summarizeEvents, summarizeLogistics, summarizeThreatPosture, summarizeTownStatus } from "./memory/reporting.ts";
import { PiPlannerHarness } from "./planner/piPlanner.ts";
import { executeSkill } from "./skills.ts";
import { RuntimeStore } from "./state/runtimeStore.ts";
import type { InspirationSource, SkillName, Vec3 } from "./types.ts";
import { AutonomyEngine } from "./engine/autonomy.ts";

function isProcessRunning(pid: number | null): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") {
      return true;
    }
    return false;
  }
}

async function summarizeAutonomy(store: RuntimeStore) {
  const config = await store.readConfig();
  const autonomy = await store.readAutonomyState();
  const daemon = await store.readAutonomyDaemonState();
  const pid = await store.readAutonomyDaemonPid();
  const active = isProcessRunning(pid);
  return {
    config,
    autonomy: {
      ...autonomy,
      requestedRunning: autonomy.running,
      running: active,
      daemonPid: active ? pid : null
    },
    daemon: {
      ...daemon,
      pid,
      running: active
    }
  };
}

async function startAutonomyDaemon(store: RuntimeStore): Promise<void> {
  const currentPid = await store.readAutonomyDaemonPid();
  if (isProcessRunning(currentPid)) {
    return;
  }

  const autonomyState = await store.readAutonomyState();
  await store.writeAutonomyState({
    ...autonomyState,
    running: true
  });

  try {
    const daemonEntry = path.join(import.meta.dir, "daemon.ts");
    const child = Bun.spawn([process.execPath, "run", daemonEntry], {
      cwd: import.meta.dir,
      env: process.env,
      detached: true,
      stdio: ["ignore", "ignore", "ignore"]
    });
    child.unref();

    const startedAt = Date.now();
    while (Date.now() - startedAt < 5000) {
      const pid = await store.readAutonomyDaemonPid();
      if (isProcessRunning(pid)) {
        return;
      }
      await Bun.sleep(150);
    }
  } catch (error) {
    await store.writeAutonomyState({
      ...autonomyState,
      running: false
    });
    throw error;
  }

  await store.writeAutonomyState({
    ...autonomyState,
    running: false
  });
  throw new Error("Timed out waiting for autonomy daemon to start.");
}

async function stopAutonomyDaemon(store: RuntimeStore): Promise<void> {
  const autonomyState = await store.readAutonomyState();
  await store.writeAutonomyState({
    ...autonomyState,
    running: false
  });

  const pid = await store.readAutonomyDaemonPid();
  if (!isProcessRunning(pid)) {
    await store.removeAutonomyDaemonPid();
    const daemon = await store.readAutonomyDaemonState();
    await store.writeAutonomyDaemonState({
      ...daemon,
      running: false,
      pid: null,
      lastLoopStatus: "stopped",
      stoppedAt: new Date().toISOString()
    });
    return;
  }

  process.kill(pid, "SIGTERM");
  const startedAt = Date.now();
  while (Date.now() - startedAt < 10000) {
    const nextPid = await store.readAutonomyDaemonPid();
    if (!isProcessRunning(nextPid)) {
      await store.removeAutonomyDaemonPid();
      const refreshedAutonomyState = await store.readAutonomyState();
      await store.writeAutonomyState({
        ...refreshedAutonomyState,
        running: false,
        daemonPid: null
      });
      return;
    }
    await Bun.sleep(250);
  }

  throw new Error(`Timed out waiting for autonomy daemon ${pid} to stop.`);
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function parseOptionalLimit(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Expected a positive numeric limit, received: ${value}`);
  }
  return parsed;
}

function parseVec3(args: string[]): Vec3 {
  if (args.length < 3) {
    throw new Error("Expected coordinates: <x> <y> <z>");
  }
  const [x, y, z] = args.slice(0, 3).map(Number);
  if ([x, y, z].some(Number.isNaN)) {
    throw new Error("Coordinates must be numbers.");
  }
  return { x, y, z };
}

async function runSkillCommand(store: RuntimeStore, harness: HybridMinecraftHarness, skill: SkillName): Promise<void> {
  const { mainPlayer, ...snapshot } = await harness.observe();
  const config = await store.readConfig();
  const result = await executeSkill(skill, {
    harness,
    snapshot,
    mainPlayer,
    config
  });
  if (result.events) {
    for (const event of result.events) {
      await store.appendEvent(event);
    }
  }
  await store.writeSnapshot(snapshot);
  printJson(result);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const store = new RuntimeStore();
  await store.init();
  const mockHarness = new MockMinecraftHarness(store);
  const liveHarness = new LiveMinecraftHarness(store);
  const harness = new HybridMinecraftHarness(liveHarness, mockHarness);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  if (args[0] !== "bot") {
    printJson({
      ok: false,
      usage: [
        "bun run bot -- bot observe",
        "bun run bot -- bot nearby",
        "bun run bot -- bot inventory",
        "bun run bot -- bot base set <x> <y> <z>",
        "bun run bot -- bot base status",
        "bun run bot -- bot goal set \"...\"",
        "bun run bot -- bot gather wood|stone|food|wool",
        "bun run bot -- bot build shelter",
        "bun run bot -- bot deposit",
        "bun run bot -- bot inspiration status",
        "bun run bot -- bot inspiration add-source <url> [title]",
        "bun run bot -- bot inspiration add-search <query> [title]",
        "bun run bot -- bot inspiration web-search on|off",
        "bun run bot -- bot inspiration discover|translate|project|site|reserve|route|corridor|stage|load|storage|foundation|build",
        "bun run bot -- bot autonomy start|stop|status|tick|bootstrap",
        "bun run bot -- bot memory recent",
        "bun run bot -- bot memory summary [limit]",
        "bun run bot -- bot memory history gather|deposit|build [limit]",
        "bun run bot -- bot posture status",
        "bun run bot -- bot town status",
        "bun run bot -- bot town queue",
        "bun run bot -- bot logistics status"
      ]
    });
    return;
  }

  const subject = args[1];
  const action = args[2];

  if (subject === "observe") {
    printJson(await harness.observe());
    return;
  }

  if (subject === "nearby") {
    const snapshot = await harness.observe();
    printJson({
      resources: snapshot.world.nearbyResources,
      hostiles: snapshot.world.nearbyHostiles,
      passives: snapshot.world.nearbyPassives,
      structures: snapshot.world.nearbyStructures
    });
    return;
  }

  if (subject === "inventory") {
    const snapshot = await harness.observe();
    printJson({
      inventory: snapshot.bot.inventory,
      tools: snapshot.bot.toolAvailability,
      heldItem: snapshot.bot.heldItem
    });
    return;
  }

  if (subject === "base" && action === "set") {
    const snapshot = await store.readSnapshot();
    snapshot.world.base.anchor = parseVec3(args.slice(3));
    await store.writeSnapshot(snapshot);
    await store.appendEvent(makeEvent("action_completed", { command: "base set", anchor: snapshot.world.base.anchor }));
    printJson({ ok: true, base: snapshot.world.base });
    return;
  }

  if (subject === "base" && action === "status") {
    const snapshot = await store.readSnapshot();
    printJson(snapshot.world.base);
    return;
  }

  if (subject === "goal" && action === "set") {
    const goalText = args.slice(3).join(" ").trim();
    if (!goalText) {
      throw new Error("Goal text is required.");
    }
    const snapshot = await store.readSnapshot();
    snapshot.goal.activeGoal = goalText;
    await store.writeSnapshot(snapshot);
    await store.appendEvent(makeEvent("action_completed", { command: "goal set", goal: goalText }));
    printJson({ ok: true, goal: snapshot.goal });
    return;
  }

  if (subject === "gather") {
    const skillName = (`gather_${action}` as SkillName);
    await runSkillCommand(store, harness, skillName);
    return;
  }

  if (subject === "build" && action === "shelter") {
    await runSkillCommand(store, harness, "build_basic_shelter");
    return;
  }

  if (subject === "deposit") {
    await runSkillCommand(store, harness, "deposit_items");
    return;
  }

  if (subject === "inspiration" && action === "status") {
    const snapshot = await store.readSnapshot();
    const config = await store.readConfig();
    printJson({
      config: {
        enableInspirationWebSearch: config.enableInspirationWebSearch
      },
      inspiration: snapshot.inspiration
    });
    return;
  }

  if (subject === "inspiration" && action === "add-source") {
    const url = args[3]?.trim();
    if (!url) {
      throw new Error("Usage: bot inspiration add-source <url> [title]");
    }
    const title = args.slice(4).join(" ").trim() || url;
    const snapshot = await store.readSnapshot();
    const source: InspirationSource = {
      id: `source-${snapshot.inspiration.approvedSources.length + 1}`,
      kind: "curated-url",
      url,
      title,
      notes: "",
      tags: [],
      approved: true,
      addedAt: new Date().toISOString()
    };
    snapshot.inspiration.approvedSources = [...snapshot.inspiration.approvedSources, source];
    await store.writeSnapshot(snapshot);
    printJson({ ok: true, source, inspiration: snapshot.inspiration });
    return;
  }

  if (subject === "inspiration" && action === "add-search") {
    const query = args[3]?.trim();
    if (!query) {
      throw new Error("Usage: bot inspiration add-search <query> [title]");
    }
    const title = args.slice(4).join(" ").trim() || query;
    const snapshot = await store.readSnapshot();
    const source: InspirationSource = {
      id: `source-${snapshot.inspiration.approvedSources.length + 1}`,
      kind: "web-search",
      url: query,
      title,
      notes: "",
      tags: [],
      approved: true,
      addedAt: new Date().toISOString()
    };
    snapshot.inspiration.approvedSources = [...snapshot.inspiration.approvedSources, source];
    await store.writeSnapshot(snapshot);
    printJson({ ok: true, source, inspiration: snapshot.inspiration });
    return;
  }

  if (subject === "inspiration" && action === "web-search") {
    const setting = args[3];
    if (!setting || !["on", "off"].includes(setting)) {
      throw new Error("Usage: bot inspiration web-search on|off");
    }
    const config = await store.readConfig();
    config.enableInspirationWebSearch = setting === "on";
    await store.writeConfig(config);
    printJson({ ok: true, config });
    return;
  }

  if (subject === "inspiration" && action === "discover") {
    await runSkillCommand(store, harness, "discover_inspiration");
    return;
  }

  if (subject === "inspiration" && action === "translate") {
    await runSkillCommand(store, harness, "translate_build_brief");
    return;
  }

  if (subject === "inspiration" && action === "project") {
    await runSkillCommand(store, harness, "select_expansion_project");
    return;
  }

  if (subject === "inspiration" && action === "site") {
    await runSkillCommand(store, harness, "choose_expansion_site");
    return;
  }

  if (subject === "inspiration" && action === "foundation") {
    await runSkillCommand(store, harness, "prepare_foundation");
    return;
  }

  if (subject === "inspiration" && action === "reserve") {
    await runSkillCommand(store, harness, "reserve_project_materials");
    return;
  }

  if (subject === "inspiration" && action === "route") {
    await runSkillCommand(store, harness, "mark_supply_route");
    return;
  }

  if (subject === "inspiration" && action === "corridor") {
    await runSkillCommand(store, harness, "build_supply_corridor");
    return;
  }

  if (subject === "inspiration" && action === "stage") {
    await runSkillCommand(store, harness, "stage_reserved_materials");
    return;
  }

  if (subject === "inspiration" && action === "load") {
    await runSkillCommand(store, harness, "load_reserved_materials");
    return;
  }

  if (subject === "inspiration" && action === "storage") {
    await runSkillCommand(store, harness, "expand_storage");
    return;
  }

  if (subject === "inspiration" && action === "build") {
    await runSkillCommand(store, harness, "build_from_brief_phase");
    return;
  }

  if (subject === "escort") {
    await runSkillCommand(store, harness, "follow_player");
    return;
  }

  if (subject === "defend") {
    await runSkillCommand(store, harness, "follow_player");
    return;
  }

  if (subject === "autonomy" && action === "start") {
    const bootstrap = await bootstrapStarterBase(store, engine);
    if (!bootstrap.completed) {
      printJson({
        ok: false,
        bootstrap,
        message: "Starter-base bootstrap did not complete, so the long-running autonomy daemon was not started."
      });
      return;
    }
    await startAutonomyDaemon(store);
    printJson({ ok: true, bootstrap, ...(await summarizeAutonomy(store)) });
    return;
  }

  if (subject === "autonomy" && action === "stop") {
    await stopAutonomyDaemon(store);
    printJson({ ok: true, ...(await summarizeAutonomy(store)) });
    return;
  }

  if (subject === "autonomy" && action === "status") {
    printJson(await summarizeAutonomy(store));
    return;
  }

  if (subject === "autonomy" && action === "tick") {
    const result = await engine.tick(true);
    printJson({ ok: true, ...result });
    return;
  }

  if (subject === "autonomy" && action === "bootstrap") {
    const bootstrap = await bootstrapStarterBase(store, engine);
    printJson({
      ok: bootstrap.completed,
      bootstrap,
      snapshot: await store.readSnapshot()
    });
    return;
  }

  if (subject === "memory" && action === "recent") {
    printJson(await store.readRecentEvents(20));
    return;
  }

  if (subject === "memory" && action === "summary") {
    const limit = parseOptionalLimit(args[3], 100);
    const events = await store.readEvents(limit);
    printJson({
      ok: true,
      limit,
      ...summarizeEvents(events)
    });
    return;
  }

  if (subject === "memory" && action === "history") {
    const kind = args[3];
    if (kind !== "gather" && kind !== "deposit" && kind !== "build") {
      throw new Error("Expected memory history kind: gather | deposit | build");
    }

    const limit = parseOptionalLimit(args[4], 10);
    const events = await store.readEvents();
    printJson({
      ok: true,
      kind,
      limit,
      entries: readMemoryHistory(events, kind, limit)
    });
    return;
  }

  if (subject === "posture" && action === "status") {
    const snapshot = await store.readSnapshot();
    printJson({
      ok: true,
      posture: summarizeThreatPosture(snapshot)
    });
    return;
  }

  if (subject === "town" && action === "status") {
    const snapshot = await store.readSnapshot();
    printJson({
      ok: true,
      town: summarizeTownStatus(snapshot)
    });
    return;
  }

  if (subject === "town" && action === "queue") {
    const snapshot = await store.readSnapshot();
    printJson({
      ok: true,
      town: readTownQueue(snapshot.inspiration)
    });
    return;
  }

  if (subject === "logistics" && action === "status") {
    const snapshot = await store.readSnapshot();
    printJson({
      ok: true,
      logistics: summarizeLogistics(snapshot)
    });
    return;
  }

  if (subject === "config" && action === "show") {
    printJson(await store.readConfig());
    return;
  }

  if (subject === "config" && action === "reset") {
    await store.writeConfig(structuredClone(defaultConfig));
    printJson({ ok: true, config: await store.readConfig() });
    return;
  }

  throw new Error(`Unknown command: ${args.join(" ")}`);
}

await main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2));
  process.exitCode = 1;
});
