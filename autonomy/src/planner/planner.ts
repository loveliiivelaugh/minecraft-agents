import type { PlannerDecision, RuntimeSnapshot } from "../types.ts";

export interface PlannerHarness {
  readonly name: string;
  plan(snapshot: RuntimeSnapshot): Promise<PlannerDecision | null>;
}
