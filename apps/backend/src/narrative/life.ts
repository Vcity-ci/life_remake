import seedrandom from "seedrandom";
import type { NarrativeRunState, NarrativeWorldProgression, StatKey } from "@reroll/shared";
import { committedNarrativeSequence } from "./history.js";

// Same order as the game's attribute fields; it also resolves equal deficits.
const statOrder: StatKey[] = ["intelligence", "charisma", "family", "fortune", "physique"];

/** One theme per passage; retries depend only on committed progress and its age span. */
export function resolveNarrativeLifeGrowthStat(
  run: { seed: number; narrative: NarrativeRunState },
  range: { fromAge: number; toAge: number },
  deficits: ReadonlyArray<{ stat: StatKey; value: number; target: number }> = []
): StatKey {
  let selected: StatKey | undefined;
  let largest = 0;
  for (const stat of statOrder) {
    const entry = deficits.find(entry => entry.stat === stat);
    const deficit = entry ? entry.target - entry.value : 0;
    if (deficit > largest) { selected = stat; largest = deficit; }
  }
  if (selected) return selected;
  const random = seedrandom(`${run.seed}:life-growth:${committedNarrativeSequence(run.narrative)}:${range.fromAge}:${range.toAge}`)();
  return statOrder[Math.floor(random * statOrder.length)];
}

/** Avoid the last committed daily action when alternatives exist; retries do not consume it. */
export function resolveNarrativeLifeGrowthAction(
  run: { seed: number; narrative: NarrativeRunState },
  range: { fromAge: number; toAge: number },
  stat: StatKey,
  actions: NarrativeWorldProgression["lifeGrowthActions"] | undefined
): string {
  const configured = actions?.[stat];
  if (!Array.isArray(configured) || !configured.length || configured.some(action => typeof action !== "string" || !action.trim())) {
    throw new Error("narrative_life_growth_actions_invalid:" + stat);
  }
  const candidates = [...new Set(configured.map(action => action.trim()))];
  const previous = run.narrative.lastDailyLifeAction?.action;
  const eligible = candidates.length > 1 ? candidates.filter(action => action !== previous) : candidates;
  const random = seedrandom(`${run.seed}:life-action:${committedNarrativeSequence(run.narrative)}:${range.fromAge}:${range.toAge}:${stat}`)();
  return eligible[Math.floor(random * eligible.length)];
}

export function normalizeLastDailyLifeAction(value: unknown): NarrativeRunState["lastDailyLifeAction"] {
  if (!value || typeof value !== "object") return undefined;
  const entry = value as NonNullable<NarrativeRunState["lastDailyLifeAction"]>;
  if (typeof entry.sourceEventId !== "string" || !entry.sourceEventId.trim()
    || !statOrder.includes(entry.stat) || typeof entry.action !== "string" || !entry.action.trim()) return undefined;
  return { sourceEventId: entry.sourceEventId.trim(), stat: entry.stat, action: entry.action.trim() };
}
