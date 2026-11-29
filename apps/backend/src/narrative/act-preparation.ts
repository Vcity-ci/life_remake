import { randomUUID } from "node:crypto";
import type { NarrativeActOutline, NarrativeActPreparationResult } from "@reroll/shared";
import type { InternalRunState } from "../engine.js";
import { eventFlowRoles, validateEventFlowBindings } from "./event-flow.js";
import { initializePresetCharacter } from "./character-state.js";
import { applyEventAssetChanges } from "./event-assets.js";

export const ACT_TRANSITION_LIMIT = 2;

/** The same scope controls what the model receives, may return and can commit. */
export function eventActPreparationScope(run: InternalRunState, actId: string) {
  const definition = run.storyPackSnapshot!.eventFlow!;
  const roles = eventFlowRoles(definition, actId);
  const existingBindings = Object.fromEntries(roles.flatMap(role => {
    const name = run.narrative.eventFlow?.bindings[role.id] ?? role.name;
    return name ? [[role.id, name]] : [];
  }));
  const initialCharacterIds = roles.filter(role => role.kind === "character" &&
    !run.narrative.eventFlow?.characterProfiles?.[role.id]?.initialState).map(role => role.id);
  const firstAct = run.storyPackSnapshot!.acts![0].id === actId;
  const origin = firstAct ? run.turnRecords.find(record => record.kind === "origin") : undefined;
  return {
    eventGroups: definition.groups.filter(group => group.actIds.includes(actId)).map(group => ({
      id: group.id, label: group.label, entry: group.entry,
      events: group.events.map(event => ({ id: event.id, kind: event.kind, entry: event.entry,
        situation: event.situation, ...(event.actions !== undefined ? { actions: event.actions } : {}) }))
    })),
    ...(origin ? { originNarrative: origin.narrative } : {}),
    roles: roles.map(({ id, kind, identity }) => ({ id, kind, identity })), existingBindings,
    namingRoleIds: roles.filter(role => !existingBindings[role.id]).map(role => role.id), initialCharacterIds,
    originRoleIds: firstAct ? definition.originRoles ?? [] : [],
    locationReferences: initialCharacterIds.length ? definition.roles.filter(role => role.kind === "location")
      .map(role => ({ roleId: role.id, name: run.narrative.eventFlow?.bindings[role.id] ?? role.name, identity: role.identity })) : []
  };
}

/** Called only by a committed mutation, never by state queries. */
export function prepareActRequest(run: InternalRunState, retry = false): string | undefined {
  if (run.narrative.version >= 25) return;
  const runtime = run.narrative.actRuntime;
  if (!runtime || runtime.outline || run.ended || run.story.mainlineCompleted || run.narrative.opening?.status !== "ready") return;
  if (runtime.preparation?.status === "failed" && !retry) return;
  const requestId = runtime.preparation?.status === "pending" ? runtime.preparation.requestId : randomUUID();
  runtime.preparation = { requestId, status: "pending", bufferedTurns: runtime.preparation?.bufferedTurns ?? 0 };
  return requestId;
}

export function actPreparationMode(run: InternalRunState): "ready" | "transition" | "waiting" | "failed" {
  if (run.narrative.version >= 25) return "ready";
  const runtime = run.narrative.actRuntime;
  if (!runtime || runtime.outline) return "ready";
  if (runtime.preparation?.status === "failed") return "failed";
  return (runtime.preparation?.bufferedTurns ?? 0) < ACT_TRANSITION_LIMIT ? "transition" : "waiting";
}

export function recordActTransition(run: InternalRunState, actId: string): void {
  const runtime = run.narrative.actRuntime;
  if (runtime?.actId === actId && !runtime.outline && runtime.preparation?.status === "pending") runtime.preparation.bufferedTurns += 1;
}

/** Merge the card only. Everything committed while the model was running survives. */
export function applyActPreparationResult(run: InternalRunState, actId: string, requestId: string, result?: NarrativeActOutline | NarrativeActPreparationResult): boolean {
  const runtime = run.narrative.actRuntime;
  if (run.ended || run.story.mainlineCompleted || runtime?.actId !== actId || runtime.outline || runtime.preparation?.requestId !== requestId || runtime.preparation.status !== "pending") return false;
  if (result) {
    const outline = "outline" in result ? result.outline : result;
    if (outline.actId !== actId) return false;
    if (run.narrative.version >= 24) {
      if (!("outline" in result) || outline.format !== "event_background") throw new Error("event_act_preparation_required");
      validateEventActPreparation(run, result);
      const draft = structuredClone(run.narrative);
      const flow = draft.eventFlow ??= { actId, eventIndex: 0, bindings: {}, completed: [], completedFlows: [] };
      Object.assign(flow.bindings, eventActPreparationScope(run, actId).existingBindings);
      for (const binding of result.flowBindings) flow.bindings[binding.roleId] = binding.name;
      flow.characterProfiles ??= {};
      for (const role of eventFlowRoles(run.storyPackSnapshot!.eventFlow!, actId).filter(role => role.kind === "character")) {
        flow.characterProfiles[role.id] ??= { enabled: false };
      }
      for (const { roleId, ...initial } of result.characterInitialStates) initializePresetCharacter(draft, roleId, initial);
      draft.actRuntime!.outline = structuredClone(outline);
      const preparedRun = { ...run, narrative: draft };
      if (result.introductions.length) {
        const origin = run.turnRecords.find(record => record.kind === "origin")!;
        applyEventAssetChanges(preparedRun, { locations: [], abilities: [], characters: [], rounds: [{
          sourceEventId: "origin", source: "origin", age: 0, subject: "身世", narrative: origin.narrative
        }] }, { introductions: result.introductions, updates: [] });
      }
      run.narrative = preparedRun.narrative;
    } else runtime.outline = structuredClone(outline);
  } else runtime.preparation.status = "failed";
  return true;
}

export function validateEventActPreparation(run: InternalRunState, result: NarrativeActPreparationResult): void {
  const scope = eventActPreparationScope(run, result.outline.actId);
  const introducedIds = result.introductions.map(entry => entry.roleId);
  if (new Set(introducedIds).size !== introducedIds.length || introducedIds.some(id => !scope.originRoleIds.includes(id)) ||
      introducedIds.length && !run.turnRecords.some(record => record.kind === "origin")) {
    throw new Error("event_origin_introductions_invalid");
  }
  const bindings = result.flowBindings;
  if (bindings.length !== scope.namingRoleIds.length || new Set(bindings.map(binding => binding.roleId)).size !== bindings.length ||
      bindings.some(binding => !scope.namingRoleIds.includes(binding.roleId) || !binding.name.trim())) {
    throw new Error("event_flow_bindings_invalid:new_names_only");
  }
  validateEventFlowBindings(run, result.outline, [
    ...Object.entries(scope.existingBindings).map(([roleId, name]) => ({ roleId, name })), ...bindings
  ]);
  const ids = result.characterInitialStates.map(profile => profile.roleId);
  if (new Set(ids).size !== ids.length || ids.length !== scope.initialCharacterIds.length ||
      ids.some(id => !scope.initialCharacterIds.includes(id))) {
    throw new Error("event_character_initial_states_invalid");
  }
  for (const profile of result.characterInitialStates) {
    if (profile.locationRoleId && !scope.locationReferences.some(role => role.roleId === profile.locationRoleId)) {
      throw new Error("event_character_initial_location_invalid");
    }
  }
}

/** Owns process-local requests; persisted pending state is resumed explicitly after restart. */
export class ActPreparationJobs {
  private readonly jobs = new Map<string, Promise<void>>();

  start<T>(key: string, capture: () => Promise<T | undefined>, generate: (snapshot: T) => Promise<NarrativeActOutline | NarrativeActPreparationResult>, commit: (outline?: NarrativeActOutline | NarrativeActPreparationResult) => Promise<unknown>, onError: (error: unknown) => void = () => {}): Promise<void> {
    const existing = this.jobs.get(key);
    if (existing) return existing;
    const job = Promise.resolve().then(capture).then(async (snapshot) => {
      if (!snapshot) return;
      let outline: NarrativeActOutline | NarrativeActPreparationResult;
      try { outline = await generate(snapshot); }
      catch (error) { onError(error); await commit(); return; }
      await commit(outline);
    }).catch(async (error) => {
      onError(error);
      try { await commit(); } catch (failure) { onError(failure); }
    }).finally(() => { if (this.jobs.get(key) === job) this.jobs.delete(key); });
    this.jobs.set(key, job);
    return job;
  }
}
