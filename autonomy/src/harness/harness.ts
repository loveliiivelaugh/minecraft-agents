import type { HarnessAction, HarnessObservation } from "../types.ts";

export interface MinecraftHarness {
  readonly name: string;
  observe(): Promise<HarnessObservation>;
  perform(action: HarnessAction): Promise<HarnessObservation>;
}
