import process from "node:process";
import { AutonomyEngine } from "./engine/autonomy.ts";
import { HybridMinecraftHarness } from "./harness/hybridHarness.ts";
import { LiveMinecraftHarness } from "./harness/liveHarness.ts";
import { MockMinecraftHarness } from "./harness/mockHarness.ts";
import { PiPlannerHarness } from "./planner/piPlanner.ts";
import { RuntimeStore } from "./state/runtimeStore.ts";

const LOOP_SLEEP_MS = 2000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

async function writeHeartbeat(
  store: RuntimeStore,
  patch: Partial<Awaited<ReturnType<RuntimeStore["readAutonomyDaemonState"]>>>
): Promise<void> {
  const now = new Date().toISOString();
  const daemonState = await store.readAutonomyDaemonState();
  await store.writeAutonomyDaemonState({
    ...daemonState,
    ...patch,
    pid: process.pid,
    lastHeartbeatAt: now
  });

  const autonomyState = await store.readAutonomyState();
  await store.writeAutonomyState({
    ...autonomyState,
    daemonPid: process.pid,
    lastHeartbeatAt: now
  });
}

async function shutdown(store: RuntimeStore, reason: string): Promise<void> {
  const now = new Date().toISOString();
  const autonomyState = await store.readAutonomyState();
  await store.writeAutonomyState({
    ...autonomyState,
    running: false,
    daemonPid: null,
    lastHeartbeatAt: now
  });

  const daemonState = await store.readAutonomyDaemonState();
  await store.writeAutonomyDaemonState({
    ...daemonState,
    running: false,
    pid: null,
    stoppedAt: now,
    lastHeartbeatAt: now,
    lastLoopStatus: "stopped"
  });

  await store.appendAutonomyDaemonLog(`daemon stopped: ${reason}`);
  await store.removeAutonomyDaemonPid();
}

async function main(): Promise<void> {
  const store = new RuntimeStore();
  await store.init();

  const existingPid = await store.readAutonomyDaemonPid();
  if (isProcessRunning(existingPid) && existingPid !== process.pid) {
    throw new Error(`Autonomy daemon already running with pid ${existingPid}.`);
  }

  const mockHarness = new MockMinecraftHarness(store);
  const liveHarness = new LiveMinecraftHarness(store);
  const harness = new HybridMinecraftHarness(liveHarness, mockHarness);
  const planner = new PiPlannerHarness();
  const engine = new AutonomyEngine(store, harness, planner);

  await store.writeAutonomyDaemonPid(process.pid);
  const startedAt = new Date().toISOString();
  await store.writeAutonomyDaemonState({
    running: true,
    pid: process.pid,
    startedAt,
    stoppedAt: null,
    lastHeartbeatAt: startedAt,
    loopCount: 0,
    lastLoopStartedAt: null,
    lastLoopCompletedAt: null,
    lastLoopStatus: "idle",
    lastError: null,
    lastSummary: null
  });

  const autonomyState = await store.readAutonomyState();
  await store.writeAutonomyState({
    ...autonomyState,
    running: true,
    daemonPid: process.pid,
    lastHeartbeatAt: startedAt
  });
  await store.appendAutonomyDaemonLog(`daemon started pid=${process.pid}`);

  let stopping = false;
  const handleSignal = (signal: string) => {
    if (stopping) {
      return;
    }
    stopping = true;
    void store.appendAutonomyDaemonLog(`received ${signal}`);
  };

  process.on("SIGTERM", () => handleSignal("SIGTERM"));
  process.on("SIGINT", () => handleSignal("SIGINT"));

  try {
    while (!stopping) {
      const autonomy = await store.readAutonomyState();
      if (!autonomy.running) {
        await writeHeartbeat(store, { running: true, lastLoopStatus: "stopping" });
        stopping = true;
        break;
      }

      const loopStartedAt = new Date().toISOString();
      const daemonState = await store.readAutonomyDaemonState();
      await store.writeAutonomyDaemonState({
        ...daemonState,
        running: true,
        pid: process.pid,
        loopCount: daemonState.loopCount + 1,
        lastLoopStartedAt: loopStartedAt,
        lastLoopStatus: "ticking",
        lastError: null
      });

      try {
        const snapshot = await store.readSnapshot();
        const usePlanner = snapshot.goal.missionPhase === "base-expansion";
        const result = await engine.tick(usePlanner);
        const loopCompletedAt = new Date().toISOString();
        await writeHeartbeat(store, {
          running: true,
          loopCount: daemonState.loopCount + 1,
          lastLoopStartedAt: loopStartedAt,
          lastLoopCompletedAt: loopCompletedAt,
          lastLoopStatus: "sleeping",
          lastSummary: result.summary,
          lastError: null
        });
        await store.appendAutonomyDaemonLog(
          `tick mode=${result.mode} skill=${result.skill ?? "none"} summary=${JSON.stringify(result.summary)}`
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const loopCompletedAt = new Date().toISOString();
        await writeHeartbeat(store, {
          running: true,
          loopCount: daemonState.loopCount + 1,
          lastLoopStartedAt: loopStartedAt,
          lastLoopCompletedAt: loopCompletedAt,
          lastLoopStatus: "error",
          lastError: message
        });
        await store.appendAutonomyDaemonLog(`tick error: ${message}`);
      }

      if (stopping) {
        break;
      }

      await sleep(LOOP_SLEEP_MS);
      await writeHeartbeat(store, { running: true, lastLoopStatus: "idle" });
    }
  } finally {
    await shutdown(store, stopping ? "stop requested" : "loop exited");
  }
}

await main().catch(async (error) => {
  const store = new RuntimeStore();
  await store.init();
  const message = error instanceof Error ? error.message : String(error);
  await store.appendAutonomyDaemonLog(`fatal: ${message}`);
  await store.writeAutonomyDaemonState({
    ...(await store.readAutonomyDaemonState()),
    running: false,
    pid: null,
    stoppedAt: new Date().toISOString(),
    lastLoopStatus: "error",
    lastError: message
  });
  await store.removeAutonomyDaemonPid();
  console.error(JSON.stringify({ ok: false, error: message }, null, 2));
  process.exitCode = 1;
});
