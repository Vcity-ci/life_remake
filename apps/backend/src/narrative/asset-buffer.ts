import type { NarrativeAssetMoment, NarrativeAssetUpdates, NarrativeRunState } from "@reroll/shared";
import type { InternalRunState } from "../engine.js";
import { applyNarrativeAssetUpdates, commitNarrativeAssets } from "../narrative-assets.js";
import { registerNarrativeParticipants } from "../narrative-characters.js";
import type { NarrativeParticipant } from "../narrative-characters.js";
import type { NarrativeRoundHandoff } from "./handoff.js";
import { retireNarrativeAssets } from "./asset-scope.js";
import { usesPresetEventAssets } from "./event-assets.js";
import { narrativeExperienceContent, formatNarrativeDialogue } from "../narrative-memory.js";

export const NARRATIVE_ASSET_SYNC_ROUNDS = 3;
type Buffer = NonNullable<NarrativeRunState["assetBuffer"]>;

/** Keep the original asset interfaces as a materialized view of saved + staged objects.
 * The buffer owns unsynchronized revisions and their source prose, not a second identity pool.
 * The caller's existing run transaction publishes the view and journal together.
 */
export function stageNarrativeAssetRound(
  run: InternalRunState,
  round: Buffer["rounds"][number],
  changes: { assetUpdates?: NarrativeAssetUpdates; participants?: NarrativeParticipant[]; handoff?: NarrativeRoundHandoff; pendingChoice?: boolean; assetActivity?: import("@reroll/shared").NarrativeAssetActivity },
  when: NarrativeAssetMoment
): NarrativeAssetUpdates | undefined {
  if (run.narrative.version === 25) {
    const buffer = run.narrative.assetBuffer ??= { locations: [], abilities: [], characters: [], rounds: [] };
    if (!changes.pendingChoice && !buffer.rounds.some(entry => entry.sourceEventId === round.sourceEventId)) buffer.rounds.push({ ...round, relatedIds: [] });
    return undefined;
  }
  if (usesPresetEventAssets(run)) {
    const buffer = run.narrative.assetBuffer ??= { locations: [], abilities: [], characters: [], rounds: [] };
    if (!changes.pendingChoice && !buffer.rounds.some((entry) => entry.sourceEventId === round.sourceEventId)) buffer.rounds.push({
      ...round, flowId: !round.actId || run.narrative.eventFlow?.actId === round.actId ? run.narrative.eventFlow?.flowId : undefined
    });
    if (changes.handoff) changes.handoff.participantsRegistered = true;
    return undefined;
  }
  retireNarrativeAssets(run);
  const buffer = run.narrative.assetBuffer ??= { locations: [], abilities: [], characters: [], rounds: [] };
  const application = applyNarrativeAssetUpdates(run.narrative.assets, changes.assetUpdates, when, true);
  // IDs are allocated here once. All later links refer to these exact records.
  commitNarrativeAssets(run.narrative, application, when, {}, round.sourceEventId);
  const characters = registerNarrativeParticipants({ ...run, age: when.age }, changes.participants, round.sourceEventId, [], changes.handoff?.characters);
  if (changes.handoff) changes.handoff.participantsRegistered = true;
  const upsert = <T extends { id: string }>(previous: T[], next: T[]) =>
    [...new Map([...previous, ...next].map((entry) => [entry.id, structuredClone(entry)])).values()];
  buffer.locations = upsert(buffer.locations, application.assets.locations.filter((entry) => application.locationIds.includes(entry.id)));
  buffer.abilities = upsert(buffer.abilities, application.assets.abilities.filter((entry) => application.abilityIds.includes(entry.id)));
  buffer.characters = upsert(buffer.characters, characters.map(({ character }) => character));
  if (!changes.pendingChoice && !buffer.rounds.some((entry) => entry.sourceEventId === round.sourceEventId)) buffer.rounds.push({ ...round, relatedIds: Array.from(new Set([
    ...(round.relatedIds ?? []), ...application.locationIds, ...application.abilityIds,
    ...characters.map(({ character }) => character.id), ...(changes.assetActivity?.locationIds ?? []),
    ...(changes.assetActivity?.abilityIds ?? []), ...(changes.assetActivity?.currentLocationId ? [changes.assetActivity.currentLocationId] : [])
  ])) });
  const currentLocationId = changes.assetUpdates?.locations.some((entry) => entry.current === true)
    ? application.assets.currentLocationId : undefined;
  // Later commit paths link the source experience, without replaying stale profile
  // fields over a newer revision or allocating a second identity.
  return changes.assetUpdates ? {
    locations: application.locationIds.map((ref) => ({ ref, ...(ref === currentLocationId ? { current: true } : {}) })),
    abilities: application.abilityIds.map((ref) => ({ ref }))
  } : undefined;
}

export function narrativeAssetBatchReady(state: NarrativeRunState, flush = false): boolean {
  const count = state.assetBuffer?.rounds.length ?? 0;
  return count >= NARRATIVE_ASSET_SYNC_ROUNDS || (flush && count > 0);
}

export function acknowledgeNarrativeAssetBatch(state: NarrativeRunState, sourceIds: string[]): void {
  const buffer = state.assetBuffer;
  if (!buffer) return;
  // A response acknowledges only the batch that was actually submitted.
  if (buffer.rounds.every((entry) => sourceIds.includes(entry.sourceEventId))) state.assetBuffer = undefined;
}

/** Fill any earlier acknowledged/windowed units from their actual public records.
 * Existing unsynchronized origin/life/failed groups keep their submission order.
 */
export function preparePresetGroupAssetBatch(run: InternalRunState): void {
  const pending = run.pendingActFinalization!;
  const source = pending.eventFlow!;
  const completed = run.narrative.eventFlow!.completed.filter(entry => entry.actId === pending.actId && entry.flowId === source.flowId);
  const buffer = run.narrative.assetBuffer ??= { locations: [], abilities: [], characters: [], rounds: [] };
  for (let index = 0; index < completed.length; index++) {
    const entry = completed[index];
    let round = buffer.rounds.find(round => round.sourceEventId === entry.sourceEventId);
    const episode = run.narrative.episodes.find(episode => episode.sourceEventId === entry.sourceEventId);
    const memory = run.narrative.memoryEntries.find(memory => memory.id === "memory:" + entry.sourceEventId);
    if (!round) {
      const narrative = episode ? formatNarrativeDialogue(narrativeExperienceContent(run.narrative, episode, run.turnRecords)) : memory?.text;
      if (!narrative?.trim()) throw new Error("event_asset_group_source_missing:" + entry.sourceEventId);
      round = { sourceEventId: entry.sourceEventId, source: episode?.turnKind === "decision" ? "decision" : "scene",
        actId: entry.actId, flowId: entry.flowId, age: entry.age, ageFrom: episode?.ageFrom,
        subject: source.flowId, narrative };
      const following = new Set(completed.slice(index + 1).map(entry => entry.sourceEventId));
      const nextIndex = buffer.rounds.findIndex(round => following.has(round.sourceEventId));
      buffer.rounds.splice(nextIndex < 0 ? buffer.rounds.length : nextIndex, 0, round);
    }
    // Survival resolves this same event; it is not another maintenance opportunity.
    const prose = memory?.text.trim() || episode && narrativeExperienceContent(run.narrative, episode, run.turnRecords).narrative.trim();
    const historyIndex = run.history.findIndex(event => event.age === entry.age && event.summary.trim() === prose);
    if (historyIndex >= 0) for (let next = historyIndex + 1; run.history[next]?.tags.includes("survival_recovered"); next++) {
      const rescue = run.history[next].summary;
      if (!round.narrative.includes(rescue)) round.narrative += "\n" + rescue;
    }
  }
}
