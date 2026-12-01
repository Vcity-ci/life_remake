import type { NarrativeEpisodeRecord, NarrativeMemoryDigest } from "@reroll/shared";
import type { ChatConversationState } from "../conversation.js";
import type { InternalRunState } from "../engine.js";
import { formatNarrativeDialogue, narrativeExperienceContent } from "../narrative-memory.js";
import { buildNarrativeStoryHistory } from "./story-history.js";
import { narrativeActProse } from "./observation.js";
import { hasLifeActs, usesLatestLifeSummary } from "./life-version.js";

export interface NarrativeMemoryCurationWork {
  actId?: string;
  purpose?: "act_handoff";
  revision: number;
  throughEpisodeId: string;
  throughAge: number;
  episodeIds: string[];
  fromAge: number;
  episodes: Array<{ ageFrom?: number; age: number; narrative: string }>;
  previousSummary?: Pick<NarrativeMemoryDigest, "id" | "summary" | "coveredEpisodeIds" | "fromAge" | "originCovered">;
  latestHandoff?: boolean;
}

export interface NarrativeMemoryCurationResult { summary: string }

/** Compress complete committed experiences at act endings, or after ten story years. */
function compressionWindow(run: InternalRunState, uncovered: NarrativeEpisodeRecord[], previous?: NarrativeMemoryDigest): NarrativeEpisodeRecord[] {
  const episodes = run.narrative.episodes;
  if (run.ended) return uncovered;
  const coveredAge = previous?.throughAge
    ?? episodes.find((episode) => episode.id === previous?.throughEpisodeId)?.age
    ?? 0;
  if (uncovered.length && uncovered.at(-1)!.age - coveredAge >= 10) return uncovered;
  const fresh = new Set(uncovered.map((episode) => episode.id));
  const completions = new Set(run.narrative.actCanon.map((canon) => canon.sourceEventId));
  const completedEnd = episodes.reduce((last, episode, index) => fresh.has(episode.id) && completions.has(episode.sourceEventId) ? index : last, -1);
  return completedEnd < 0 ? [] : uncovered.filter((episode) => episodes.indexOf(episode) <= completedEnd);
}

export function prepareNarrativeMemoryCuration(run: InternalRunState, retryEpisodeIds?: string[]): NarrativeMemoryCurationWork | undefined {
  // Lightweight stages have one explicit handoff; no periodic or catch-up jobs.
  if (hasLifeActs(run.narrative)) return undefined;
  if (run.story.mainlineCompleted && !run.ended) return undefined;
  const digests = run.narrative.memoryDigests.filter((digest) => digest.scope === "run" && digest.format === "effective_facts");
  const previous = digests.at(-1);
  const covered = new Set(digests.flatMap((digest) => digest.coveredEpisodeIds));
  const uncovered = run.narrative.episodes.filter((episode) => !covered.has(episode.id));
  if (retryEpisodeIds && retryEpisodeIds.some(id => !uncovered.some(episode => episode.id === id))) return undefined;
  const window = retryEpisodeIds ? uncovered.filter((episode) => retryEpisodeIds.includes(episode.id)) : compressionWindow(run, uncovered, previous);
  const selected = window.map((episode) => ({ episode,
    narrative: formatNarrativeDialogue(narrativeExperienceContent(run.narrative, episode, run.turnRecords))
  }))
    .filter(({ narrative }) => narrative.trim());
  if (!selected.length) return undefined;
  return {
    revision: run.narrative.memoryRevision,
    throughEpisodeId: selected.at(-1)!.episode.id,
    throughAge: selected.at(-1)!.episode.age,
    episodeIds: selected.map(({ episode }) => episode.id),
    fromAge: selected[0].episode.ageFrom ?? selected[0].episode.age,
    episodes: selected.map(({ episode, narrative }) => ({ ageFrom: episode.ageFrom, age: episode.age, narrative }))
  };
}

/** Use immutable committed prose, including sources already covered by period digests. */
export function prepareLifeActCuration(run: InternalRunState, actId: string): NarrativeMemoryCurationWork {
  if (!hasLifeActs(run.narrative) || run.narrative.lifeActId !== actId) throw new Error("life_act_curation_invalid");
  const episodes = run.narrative.episodes.filter(episode => episode.actId === actId);
  const last = episodes.at(-1);
  if (!last) throw new Error("life_act_source_missing");
  const latestHandoff = usesLatestLifeSummary(run.narrative);
  const previous = latestHandoff ? previousLifeSummary(run) : undefined;
  return { actId, purpose: "act_handoff", revision: run.narrative.memoryRevision,
    throughEpisodeId: last.id, throughAge: last.age, fromAge: previous?.fromAge ?? episodes[0].ageFrom ?? episodes[0].age,
    episodeIds: episodes.map(episode => episode.id),
    ...(latestHandoff ? { latestHandoff: true } : {}),
    ...(previous ? { previousSummary: { id: previous.id, summary: previous.summary,
      coveredEpisodeIds: [...previous.coveredEpisodeIds], fromAge: previous.fromAge, originCovered: previous.originCovered } } : {}),
    episodes: [{ age: last.age, narrative: narrativeActProse(run, actId) }] };
}

function previousLifeSummary(run: InternalRunState): NarrativeMemoryDigest | undefined {
  const ids = run.narrative.actCanon.filter(act => act.actId !== run.narrative.lifeActId).map(act => act.actId);
  return ids.flatMap(id => run.narrative.memoryDigests.filter(digest => digest.scope === "act" && digest.scopeId === id &&
    digest.format === "effective_facts" && digest.summary.trim())).at(-1);
}

export function applyNarrativeMemoryCuration(run: InternalRunState, work: NarrativeMemoryCurationWork, result: NarrativeMemoryCurationResult): boolean {
  if (hasLifeActs(run.narrative) && work.purpose !== "act_handoff") return false;
  if (!result.summary.trim()) return false;
  if (work.actId && (run.narrative.lifeActId !== work.actId || run.narrative.memoryDigests.some(digest => digest.scope === "act" && digest.scopeId === work.actId))) return false;
  if (work.purpose !== "act_handoff" && run.narrative.memoryRevision !== work.revision) return false;
  if (work.purpose === "act_handoff" && run.narrative.episodes.filter(episode => episode.actId === work.actId).at(-1)?.id !== work.throughEpisodeId) return false;
  if (usesLatestLifeSummary(run.narrative)) {
    const previous = previousLifeSummary(run);
    if (!work.latestHandoff || run.narrative.memoryRevision !== work.revision ||
        previous?.id !== work.previousSummary?.id || previous?.summary !== work.previousSummary?.summary ||
        JSON.stringify(previous?.coveredEpisodeIds) !== JSON.stringify(work.previousSummary?.coveredEpisodeIds)) return false;
  }
  if (work.episodeIds.some((id) => !run.narrative.episodes.some((episode) => episode.id === id))) return false;
  const coveredEpisodeIds = [...new Set([...(work.previousSummary?.coveredEpisodeIds ?? []), ...work.episodeIds])];
  const digest: NarrativeMemoryDigest = {
    id: (work.purpose === "act_handoff" ? "act:" : "period:") + work.throughEpisodeId,
    scope: work.purpose === "act_handoff" ? "act" : "run", scopeId: work.actId,
    format: "effective_facts", revision: run.narrative.memoryRevision + 1,
    throughEpisodeId: work.throughEpisodeId, fromAge: work.fromAge, throughAge: work.throughAge, coveredEpisodeIds,
    originCovered: work.previousSummary?.originCovered || coveredEpisodeIds.some((id) => run.narrative.episodes.some((entry) => entry.id === id && entry.turnKind === "origin")) || undefined,
    summary: result.summary.trim(), activeFactIds: [], historicalFactIds: [], characterIds: [], updatedAt: Date.now()
  };
  run.narrative.memoryDigests.push(digest);
  run.narrative.memoryRevision += 1;
  projectRunDigestToConversations(run);
  return true;
}

function projectConversationDigest(
  conversation: ChatConversationState | undefined,
  summary: string,
  coveredMemoryIds: Set<string>
): void {
  if (!conversation) return;
  conversation.headMemory = summary;
  conversation.archive = conversation.archive.filter((round) => !round.id || !coveredMemoryIds.has(round.id));
  conversation.summaryRevision = (conversation.summaryRevision ?? 0) + 1;
  conversation.summaryThroughMemoryId = Array.from(coveredMemoryIds).at(-1) ?? conversation.summaryThroughMemoryId;
  conversation.summarizedMemoryIds = Array.from(new Set([
    ...(conversation.summarizedMemoryIds ?? []),
    ...coveredMemoryIds
  ]));
}

function projectRunDigestToConversations(run: InternalRunState): void {
  const summary = buildNarrativeStoryHistory(run.narrative, run.turnRecords).summary;
  if (!summary) return;
  const coveredEpisodeIds = new Set(summary.coveredEpisodeIds);
  const coveredMemoryIds = new Set(run.narrative.episodes
    .filter((episode) => coveredEpisodeIds.has(episode.id))
    .flatMap((episode) => episode.memoryIds));
  projectConversationDigest(run.aiConversation?.year, summary.text, coveredMemoryIds);
  projectConversationDigest(run.aiConversation?.milestone, summary.text, coveredMemoryIds);
  projectConversationDigest(run.aiConversation?.ending, summary.text, coveredMemoryIds);
}
