import { appendFile, readFile, rm, writeFile } from "node:fs/promises";
import { defaultConfig, defaultSnapshot } from "../defaults.ts";
import {
  getAutonomyConfigPath,
  getAutonomyDaemonLogPath,
  getAutonomyDaemonPidPath,
  getAutonomyDaemonStatePath,
  getAutonomyRuntimeDir,
  getAutonomyStatePath,
  getEventsDir,
  getEventsPath,
  getGoalsDir,
  getPlayerDir,
  getSnapshotPath,
  getStateDir,
  getWorldDir
} from "../lib/runtimePaths.ts";
import { ensureDir, readJsonFile, writeJsonFile } from "../lib/json.ts";
import type { AutonomyConfig, EventEntry, RuntimeSnapshot } from "../types.ts";

export type AutonomyRuntimeState = {
  running: boolean;
  lastDecisionAt: string | null;
  lastPlannerAt: string | null;
  lastSummary: string | null;
  lastHeartbeatAt?: string | null;
  daemonPid?: number | null;
};

export type AutonomyDaemonState = {
  running: boolean;
  pid: number | null;
  startedAt: string | null;
  stoppedAt: string | null;
  lastHeartbeatAt: string | null;
  loopCount: number;
  lastLoopStartedAt: string | null;
  lastLoopCompletedAt: string | null;
  lastLoopStatus: "idle" | "ticking" | "sleeping" | "stopping" | "stopped" | "error";
  lastError: string | null;
  lastSummary: string | null;
};

const defaultAutonomyState: AutonomyRuntimeState = {
  running: false,
  lastDecisionAt: null,
  lastPlannerAt: null,
  lastSummary: null,
  lastHeartbeatAt: null,
  daemonPid: null
};

const defaultDaemonState: AutonomyDaemonState = {
  running: false,
  pid: null,
  startedAt: null,
  stoppedAt: null,
  lastHeartbeatAt: null,
  loopCount: 0,
  lastLoopStartedAt: null,
  lastLoopCompletedAt: null,
  lastLoopStatus: "stopped",
  lastError: null,
  lastSummary: null
};

export class RuntimeStore {
  constructor(readonly env: NodeJS.ProcessEnv = process.env) {}

  async init(): Promise<void> {
    await Promise.all([
      ensureDir(getAutonomyRuntimeDir(this.env)),
      ensureDir(getStateDir(this.env)),
      ensureDir(getWorldDir(this.env)),
      ensureDir(getPlayerDir(this.env)),
      ensureDir(getGoalsDir(this.env)),
      ensureDir(getEventsDir(this.env))
    ]);

    const snapshot = await this.readSnapshot();
    await this.writeSnapshot(snapshot);

    const config = await this.readConfig();
    await this.writeConfig(config);

    const autonomy = await this.readAutonomyState();
    await this.writeAutonomyState(autonomy);

    const daemon = await this.readAutonomyDaemonState();
    await this.writeAutonomyDaemonState(daemon);
  }

  async readSnapshot(): Promise<RuntimeSnapshot> {
    const snapshot = await readJsonFile(getSnapshotPath(this.env), structuredClone(defaultSnapshot));
    return {
      ...structuredClone(defaultSnapshot),
      ...snapshot,
      bot: {
        ...structuredClone(defaultSnapshot.bot),
        ...snapshot.bot
      },
      world: {
        ...structuredClone(defaultSnapshot.world),
        ...snapshot.world,
        base: {
          ...structuredClone(defaultSnapshot.world.base),
          ...snapshot.world?.base,
          logistics: {
            ...structuredClone(defaultSnapshot.world.base.logistics),
            ...snapshot.world?.base?.logistics
          },
          townZones: snapshot.world?.base?.townZones ?? structuredClone(defaultSnapshot.world.base.townZones)
        }
      },
      goal: {
        ...structuredClone(defaultSnapshot.goal),
        ...snapshot.goal
      },
      inspiration: {
        ...structuredClone(defaultSnapshot.inspiration),
        ...snapshot.inspiration
      }
    };
  }

  async writeSnapshot(snapshot: RuntimeSnapshot): Promise<void> {
    await writeJsonFile(getSnapshotPath(this.env), snapshot);
  }

  async readConfig(): Promise<AutonomyConfig> {
    return readJsonFile(getAutonomyConfigPath(this.env), structuredClone(defaultConfig));
  }

  async writeConfig(config: AutonomyConfig): Promise<void> {
    await writeJsonFile(getAutonomyConfigPath(this.env), config);
  }

  async readAutonomyState(): Promise<AutonomyRuntimeState> {
    return readJsonFile(getAutonomyStatePath(this.env), structuredClone(defaultAutonomyState));
  }

  async writeAutonomyState(state: AutonomyRuntimeState): Promise<void> {
    await writeJsonFile(getAutonomyStatePath(this.env), state);
  }

  async appendEvent(event: EventEntry): Promise<void> {
    await ensureDir(getEventsDir(this.env));
    await appendFile(getEventsPath(this.env), `${JSON.stringify(event)}\n`, "utf8");
  }

  async readAutonomyDaemonState(): Promise<AutonomyDaemonState> {
    return readJsonFile(getAutonomyDaemonStatePath(this.env), structuredClone(defaultDaemonState));
  }

  async writeAutonomyDaemonState(state: AutonomyDaemonState): Promise<void> {
    await writeJsonFile(getAutonomyDaemonStatePath(this.env), state);
  }

  async readAutonomyDaemonPid(): Promise<number | null> {
    try {
      const raw = await readFile(getAutonomyDaemonPidPath(this.env), "utf8");
      const pid = Number.parseInt(raw.trim(), 10);
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  async writeAutonomyDaemonPid(pid: number): Promise<void> {
    await ensureDir(getAutonomyRuntimeDir(this.env));
    await writeFile(getAutonomyDaemonPidPath(this.env), `${pid}\n`, "utf8");
  }

  async removeAutonomyDaemonPid(): Promise<void> {
    await rm(getAutonomyDaemonPidPath(this.env), { force: true });
  }

  async appendAutonomyDaemonLog(message: string): Promise<void> {
    await ensureDir(getAutonomyRuntimeDir(this.env));
    await appendFile(getAutonomyDaemonLogPath(this.env), `${new Date().toISOString()} ${message}\n`, "utf8");
  }

  async readEvents(limit?: number): Promise<EventEntry[]> {
    const file = Bun.file(getEventsPath(this.env));
    if (!(await file.exists())) {
      return [];
    }

    const raw = await file.text();
    const lines = raw.trim().split("\n").filter(Boolean);
    const sliced = typeof limit === "number" ? lines.slice(-limit) : lines;
    return sliced.map((line) => JSON.parse(line) as EventEntry);
  }

  async readRecentEvents(limit = 20): Promise<EventEntry[]> {
    return this.readEvents(limit);
  }
}
