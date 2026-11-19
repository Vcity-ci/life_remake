import type { NarrativeRunState } from "@reroll/shared";

export const NARRATIVE_HISTORY_LIMIT = 240;

/** Keep active group sources available until its one closing observation succeeds. */
export function retainNarrativeHistory<T>(
  state: Pick<NarrativeRunState, "eventFlow">, entries: T[], sourceId: (entry: T) => string
): T[] {
  const flow = state.eventFlow;
  const active = flow?.flowId && !flow.completedFlows.some(entry => entry.actId === flow.actId && entry.flowId === flow.flowId)
    ? new Set(flow.completed.filter(entry => entry.actId === flow.actId && entry.flowId === flow.flowId).map(entry => entry.sourceEventId))
    : new Set<string>();
  const windowStart = entries.length - NARRATIVE_HISTORY_LIMIT;
  return entries.filter((entry, index) => index >= windowStart || active.has(sourceId(entry)));
}

/** Retention is a window; committed progress must keep advancing beyond it. */
export function committedNarrativeSequence(state: NarrativeRunState): number {
  return Math.max(state.episodes.length, Math.trunc(state.committedEpisodeSequence ?? 0));
}
