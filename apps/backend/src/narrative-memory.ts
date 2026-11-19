import type { NarrativeEpisodeRecord, NarrativeMemoryEntry, NarrativeRunState, TurnRecord } from "@reroll/shared";
import { retainNarrativeHistory } from "./narrative/history.js";

export function narrativeExperienceText(
  state: Pick<NarrativeRunState, "memoryEntries">,
  episode: NarrativeEpisodeRecord
): string {
  const ids = new Set([...episode.memoryIds, `memory:${episode.sourceEventId}`]);
  const prose = state.memoryEntries.find((entry) => ids.has(entry.id))?.text;
  // Old saves may retain only the former delta; new turns read committed prose.
  return prose?.trim() || episode.storyDelta?.trim() || "";
}

export interface NarrativeExperienceContent {
  narrative: string;
  choiceBackground?: string;
  selectedAction?: string;
  decisionResult?: "success" | "failure";
}

/** Project an actual exchange from the existing public record, without its unchosen options. */
export function narrativeExperienceContent(
  state: Pick<NarrativeRunState, "memoryEntries">,
  episode: NarrativeEpisodeRecord,
  turnRecords: readonly TurnRecord[] = []
): NarrativeExperienceContent {
  const record = episode.turnId ? turnRecords.find((entry) => entry.turnId === episode.turnId) : undefined;
  const narrative = record?.narrative.trim() || narrativeExperienceText(state, episode);
  const background = record?.choice?.background?.trim();
  const selected = record?.choiceOutcome;
  return {
    narrative,
    ...(background && background !== narrative ? { choiceBackground: background } : {}),
    ...(selected ? { selectedAction: `${selected.label}：${selected.description}` } : {}),
    ...(record?.decisionResult?.roll ? { decisionResult: record.decisionResult.roll.success ? "success" as const : "failure" as const } : {})
  };
}

export function formatNarrativeDialogue(content: NarrativeExperienceContent): string {
  return [
    content.narrative,
    content.choiceBackground ? `当时的抉择情景：${content.choiceBackground}` : "",
    content.selectedAction ? `玩家已选行动：${content.selectedAction}` : "",
    content.decisionResult ? `本次行动检定：${content.decisionResult === "success" ? "成功" : "失败"}；具体后果见结果正文。` : ""
  ].filter(Boolean).join("\n");
}

export function formatNarrativeExperience(when: { age: number; ageFrom?: number }, narrative: string): string {
  const age = when.ageFrom !== undefined && when.ageFrom !== when.age ? `${when.ageFrom}—${when.age}` : `${when.age}`;
  return `${age}岁：\n${narrative}`;
}

export function narrativeTextOverlap(left: string, right: string): number {
  const tokens = (value: string) => {
    const normalized = value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, " ");
    const terms: string[] = normalized.match(/[a-z0-9]{2,}/g) ?? [];
    for (const part of normalized.match(/[\p{Script=Han}]+/gu) ?? []) {
      for (let i = 0; i < part.length - 1; i += 1) terms.push(part.slice(i, i + 2));
    }
    return new Set(terms);
  };
  const a = tokens(left), b = tokens(right);
  if (!a.size || !b.size) return 0;
  return [...a].filter((term) => b.has(term)).length / Math.sqrt(a.size * b.size);
}

/** One recall entry per committed narrative, shared by all state writers. */
export function commitNarrativeMemory(state: NarrativeRunState, entry: NarrativeMemoryEntry): void {
  const previous = state.memoryEntries.find((item) => item.id === entry.id);
  const merged = { ...previous, ...entry };
  for (const key of ["characterIds", "factionIds", "factIds", "locationIds", "abilityIds"] as const) {
    merged[key] = Array.from(new Set([...(previous?.[key] ?? []), ...(entry[key] ?? [])]));
  }
  state.memoryEntries = retainNarrativeHistory(state,
    [...state.memoryEntries.filter((item) => item.id !== entry.id), merged], item => item.id.replace(/^memory:/, ""));
}
