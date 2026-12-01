import type { NarrativeActCanon, NarrativeEpisodeRecord, StatKey } from "@reroll/shared";
import type { InternalRunState } from "../engine.js";
import { committedNarrativeSequence, retainNarrativeHistory } from "./history.js";
import { hasLifeActs } from "./life-version.js";

export interface NarrativeCommitDraft {
  turnId?: string;
  callId: string;
  sourceEventId: string;
  turnKind: NarrativeEpisodeRecord["turnKind"];
  ageFrom?: number;
  age: number;
  actId?: string;
  beat?: NarrativeEpisodeRecord["beat"];
  routeId?: string;
  factionId?: string;
  factIds?: string[];
  characterIds?: string[];
  locationIds?: string[];
  abilityIds?: string[];
  lifeGrowth?: { stat: StatKey; action: string };
}

function unique(values: Array<string | undefined>): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}

/** Record the settled story source; display maintenance can complete or retry afterwards. */
export function commitNarrativeEpisode(run: InternalRunState, draft: NarrativeCommitDraft): NarrativeEpisodeRecord {
  const memoryId = `memory:${draft.sourceEventId}`;
  const memory = run.narrative.memoryEntries.find((entry) => entry.id === memoryId);
  const record: NarrativeEpisodeRecord = {
    id: `episode:${draft.sourceEventId}`,
    callId: draft.callId,
    sourceEventId: draft.sourceEventId,
    turnId: draft.turnId,
    turnKind: draft.turnKind,
    ageFrom: draft.ageFrom,
    age: draft.age,
    actId: draft.actId ?? (hasLifeActs(run.narrative) ? run.narrative.lifeActId : undefined),
    beat: draft.beat,
    routeId: draft.routeId,
    factionId: draft.factionId,
    memoryIds: memory ? [memory.id] : [],
    factIds: unique([...(draft.factIds ?? []), ...(memory?.factIds ?? [])]),
    characterIds: unique([...(draft.characterIds ?? []), ...(memory?.characterIds ?? [])]),
    locationIds: unique([...(draft.locationIds ?? []), ...(memory?.locationIds ?? [])]),
    abilityIds: unique([...(draft.abilityIds ?? []), ...(memory?.abilityIds ?? [])]),
    createdAt: Date.now()
  };
  const exists = run.narrative.episodes.some((entry) => entry.id === record.id);
  run.narrative.committedEpisodeSequence = committedNarrativeSequence(run.narrative) + (exists ? 0 : 1);
  run.narrative.episodes = retainNarrativeHistory(run.narrative,
    [...run.narrative.episodes.filter((entry) => entry.id !== record.id), record], entry => entry.sourceEventId);
  if (!exists && draft.turnKind === "background" && draft.lifeGrowth) {
    run.narrative.lastDailyLifeAction = { sourceEventId: draft.sourceEventId, ...draft.lifeGrowth };
  }
  return record;
}

export function commitNarrativeActCanon(
  run: InternalRunState,
  input: { actId: string; sourceEventId: string; resolvedAge: number; routeId?: string }
): NarrativeActCanon {
  const canon: NarrativeActCanon = {
    actId: input.actId,
    sourceEventId: input.sourceEventId,
    resolvedAge: input.resolvedAge,
    routeId: input.routeId
  };
  run.narrative.actCanon = [...run.narrative.actCanon.filter((entry) => entry.actId !== canon.actId), canon].slice(-12);
  return canon;
}

/** Executes one generated turn against a clone and publishes it only on success. */
export async function runNarrativeTurnTransaction<T>(
  run: InternalRunState,
  execute: (working: InternalRunState) => Promise<T>
): Promise<{ result: T; committed: InternalRunState }> {
  const working = structuredClone(run);
  const result = await execute(working);
  Object.assign(run, working);
  return { result, committed: run };
}
