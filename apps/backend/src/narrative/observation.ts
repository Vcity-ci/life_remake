import type { PublicMilestoneChoice } from "@reroll/shared";
import type { InternalRunState } from "../engine.js";
import { formatNarrativeDialogue, formatNarrativeExperience, narrativeExperienceContent } from "../narrative-memory.js";
import { buildNarrativeStoryHistory } from "./story-history.js";

/** All actually submitted passages in this act, including choices and rescues. */
export function narrativeActProse(run: InternalRunState, actId: string): string {
  const passages: string[] = [], seen = new Set<string>(), proseSeen = new Set<string>();
  const append = (when: { age: number; ageFrom?: number }, value?: string) => {
    if (!value?.trim()) return;
    const key = `${when.age}:${value.trim()}`;
    if (!proseSeen.has(key)) { proseSeen.add(key); passages.push(formatNarrativeExperience(when, value.trim())); }
  };
  for (const episode of run.narrative.episodes.filter(entry => entry.actId === actId)) {
    if (seen.has(episode.sourceEventId)) continue;
    seen.add(episode.sourceEventId);
    const content = narrativeExperienceContent(run.narrative, episode, run.turnRecords);
    append(episode, content.choiceBackground);
    append(episode, content.narrative);
    if (content.selectedAction) append(episode, "玩家已选行动：" + content.selectedAction);
    if (content.decisionResult) append(episode, "本次行动检定：" + (content.decisionResult === "success" ? "成功" : "失败"));
    const index = run.history.findIndex(entry => entry.age === episode.age && entry.summary.trim() === content.narrative.trim());
    if (index >= 0) for (let cursor = index + 1; run.history[cursor]?.tags.includes("survival_recovered"); cursor++) {
      const key = "survival:" + cursor;
      if (!seen.has(key)) { seen.add(key); append(run.history[cursor], run.history[cursor].summary); }
    }
  }
  if (!passages.length) throw new Error("act_observation_source_missing");
  return passages.join("\n\n");
}

/** Actual prose from the current group's completed units, independent of history compression. */
export function narrativeEventGroupProse(run: InternalRunState, group: { actId: string; flowId: string }): string {
  const completed = run.narrative.eventFlow?.completed.filter(entry => entry.actId === group.actId && entry.flowId === group.flowId) ?? [];
  const seen = new Set<string>();
  const passages: string[] = [];
  const append = (id: string, text: string | undefined, age: number, ageFrom?: number) => {
    if (!text?.trim() || seen.has(id)) return;
    seen.add(id);
    passages.push(formatNarrativeExperience({ age, ageFrom }, text.trim()));
  };
  let historyCursor = 0;
  for (const source of completed) {
    if (seen.has(source.sourceEventId)) continue;
    const episode = run.narrative.episodes.find(entry => entry.sourceEventId === source.sourceEventId);
    const memory = run.narrative.memoryEntries.find(entry => entry.id === "memory:" + source.sourceEventId);
    const record = episode?.turnId ? run.turnRecords.find(entry => entry.turnId === episode.turnId) : undefined;
    const narrative = record?.narrative.trim() || memory?.text.trim();
    if (!narrative) throw new Error("event_flow_observation_source_missing:" + source.sourceEventId);
    const choice = record?.choice;
    if (choice?.background?.trim() && choice.background.trim() !== narrative) {
      append(`choice:${choice.sceneId}:${choice.revision}`, choice.background, choice.age);
    }
    append(source.sourceEventId, narrative, source.age, episode?.ageFrom);
    // A rescue directly follows the event that caused it; ordinary intervals do not.
    const historyIndex = run.history.findIndex((entry, index) => index >= historyCursor && entry.age === source.age &&
      entry.summary.trim() === (memory?.text.trim() || narrative));
    if (historyIndex >= 0) {
      historyCursor = historyIndex + 1;
      while (run.history[historyCursor]?.tags.includes("survival_recovered")) {
        const rescue = run.history[historyCursor];
        append("survival:" + historyCursor, rescue.summary, rescue.age);
        historyCursor += 1;
      }
    }
  }
  if (!passages.length) throw new Error("event_flow_observation_group_empty");
  return passages.join("\n\n");
}

/** Routing keeps its own complete uncovered act history. */
export function narrativeRoutingHistory(
  run: InternalRunState,
  current: { actId: string; age: number; sourceEventId: string; narrative: string;
    decisionResult?: "success" | "failure";
    selection?: { choice: PublicMilestoneChoice; label: string; description: string } }
): string {
  const summary = buildNarrativeStoryHistory(run.narrative, run.turnRecords).summary;
  const covered = new Set(summary?.coveredEpisodeIds ?? []);
  const episodes = run.narrative.episodes.filter((episode) =>
    episode.actId === current.actId && !covered.has(episode.id) && episode.age <= current.age &&
    episode.sourceEventId !== current.sourceEventId
  );
  const seen = new Set<string>();
  let selectionApplied = false;
  const history = episodes.flatMap((episode) => {
    if (seen.has(episode.sourceEventId)) return [];
    seen.add(episode.sourceEventId);
    const content = narrativeExperienceContent(run.narrative, episode, run.turnRecords);
    const record = episode.turnId ? run.turnRecords?.find((entry) => entry.turnId === episode.turnId) : undefined;
    if (current.selection && record?.choice?.sceneId === current.selection.choice.sceneId &&
        record.choice.revision === current.selection.choice.revision) {
      content.selectedAction = `${current.selection.label}：${current.selection.description}`;
      selectionApplied = true;
    }
    const text = formatNarrativeDialogue(content);
    return text ? [formatNarrativeExperience(episode, text)] : [];
  });
  if (current.selection && !selectionApplied) {
    history.push(formatNarrativeExperience(current, formatNarrativeDialogue({ narrative: "",
      choiceBackground: current.selection.choice.background,
      selectedAction: `${current.selection.label}：${current.selection.description}`
    })));
  }
  return [summary?.text, ...history, formatNarrativeExperience(current, formatNarrativeDialogue({ narrative: current.narrative, decisionResult: current.decisionResult }))].filter(Boolean).join("\n\n");
}

/** Committed, uncovered experiences only; used when routing before a current passage exists. */
export function narrativeCommittedHistory(run: InternalRunState): string {
  const history = buildNarrativeStoryHistory(run.narrative, run.turnRecords);
  const episodes = history.episodes.flatMap((entry) => {
    const episode = run.narrative.episodes.find((candidate) => candidate.id === entry.id);
    if (!episode) return [];
    const text = formatNarrativeDialogue(narrativeExperienceContent(run.narrative, episode, run.turnRecords));
    return text ? [formatNarrativeExperience(episode, text)] : [];
  });
  return [history.summary?.text, ...episodes].filter(Boolean).join("\n\n");
}
