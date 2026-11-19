import seedrandom from "seedrandom";
import type { NarrativeRunState, StatKey } from "@reroll/shared";
import { committedNarrativeSequence } from "./history.js";

// Same order as the game's attribute fields; it also resolves equal deficits.
const statOrder: StatKey[] = ["intelligence", "charisma", "family", "fortune", "physique"];

export const narrativeLifeGrowthDirections: Record<StatKey, string> = {
  physique: "自我锻炼，精进体魄",
  charisma: "参与人际交往，精进魅力",
  intelligence: "思考前途、学习与增长见识",
  fortune: "回顾过往际遇，发现并把握机缘",
  family: "经营生计，改善家境"
};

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
