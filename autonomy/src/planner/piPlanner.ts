import type { PlannerHarness } from "./planner.ts";
import type { PlannerDecision, RuntimeSnapshot } from "../types.ts";

export class PiPlannerHarness implements PlannerHarness {
  readonly name = "pi";

  async plan(snapshot: RuntimeSnapshot): Promise<PlannerDecision | null> {
    const prompt = [
      "You are planning the next high-level task for a Minecraft teammate.",
      "Return strict JSON with keys: recommendedMode, nextSkill, reasoning, subgoals.",
      "Only choose from this mode list: escort, gather, explore, build, plan, defend, return, deposit, recover, idle-safe.",
      "Only choose from this skill list: follow_player, find_main_player, escort_player_to_cover, avoid_hostiles, patrol_local_area, goto_position, stop_action, scan_nearby, report_status, eat_food, recover_safely, deposit_items, pickup_items, return_to_base, mark_base, choose_build_site, build_basic_shelter, gather_wood, gather_food, gather_stone, gather_wool, craft_basic_tools, prepare_bed, prepare_starter_utilities, discover_inspiration, translate_build_brief, select_expansion_project, choose_expansion_site, reserve_project_materials, mark_supply_route, build_supply_corridor, stage_reserved_materials, load_reserved_materials, expand_storage, restock_town_services, refill_civic_supplies, prepare_foundation, build_from_brief_phase.",
      "Do not skip first-night safety prerequisites when missionPhase is first-night.",
      "During base-expansion, prefer curated architectural inspiration and noncritical auto-build projects before freeform wandering.",
      "",
      JSON.stringify(snapshot, null, 2)
    ].join("\n");

    const proc = Bun.spawn(["pi", "-p", prompt, "--mode", "json"], {
      stdout: "pipe",
      stderr: "pipe"
    });

    const exited = await proc.exited.catch(() => 1);
    if (exited !== 0) {
      return null;
    }

    const raw = await new Response(proc.stdout).text();
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) {
      return null;
    }

    try {
      return JSON.parse(match[0]) as PlannerDecision;
    } catch {
      return null;
    }
  }
}
