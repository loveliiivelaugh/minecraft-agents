import type { HarnessAction, HarnessObservation } from "../types.ts";
import type { MinecraftHarness } from "./harness.ts";
import { LiveMinecraftHarness } from "./liveHarness.ts";
import { MockMinecraftHarness } from "./mockHarness.ts";

export class HybridMinecraftHarness implements MinecraftHarness {
  readonly name = "hybrid";

  constructor(
    private readonly live: LiveMinecraftHarness,
    private readonly mock: MockMinecraftHarness
  ) {}

  async observe(): Promise<HarnessObservation> {
    if (await this.live.isAvailable()) {
      try {
        return await this.live.observe();
      } catch {
        return this.mock.observe();
      }
    }
    return this.mock.observe();
  }

  async perform(action: HarnessAction): Promise<HarnessObservation> {
    if (await this.live.isAvailable()) {
      return this.live.perform(action);
    }
    return this.mock.perform(action);
  }
}
