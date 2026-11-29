import type { NarrativeEventFlowDefinition, NarrativeWorldDefinition, WorldConfig } from "@reroll/shared";
import { observeNarrativeAct, planNextEventFlow, planNextEventUnit, type NarrativeContext } from "../ai.js";
import { confirmNarrativeEnding, finalizeNarrativeActEvent, type InternalRunState } from "../engine.js";
import { narrativeCommittedHistory, narrativeRoutingHistory, narrativeEventGroupProse, narrativeActProse } from "./observation.js";
import { isLifeRestart } from "./life-restart.js";
import { synchronizeNarrativeAssetBatch } from "./runtime.js";
import { currentEventFlowStep, eventFlowResult, applyEventFlowResultItems, availableNextEventFlows, availableNextEventUnits, bindEventFlowText } from "./event-flow.js";

/**
 * Opens the first event group only when the act is ready and no group is active.
 * The act card deliberately holds no flow selection.
 */
export async function ensureCurrentEventFlow(
  run: InternalRunState, world: WorldConfig, definition: NarrativeEventFlowDefinition | undefined,
  context: NarrativeContext, checkpoint: () => Promise<void>
): Promise<void> {
  if (run.narrative.version < 20 || !definition) return;
  const runtime = run.narrative.actRuntime;
  if (!runtime?.outline || runtime.admittedAtAge === undefined) return;
  const state = run.narrative.eventFlow ??= { actId: runtime.actId, eventIndex: 0, bindings: {}, completed: [], completedFlows: [] };
  if (state.actId !== runtime.actId) {
    state.actId = runtime.actId; state.flowId = undefined; state.eventIndex = 0; state.lifeInterval = undefined; state.preparedChoice = undefined;
  }
  if (state.flowId) return;
  if (run.narrative.version < 24) Object.assign(state.bindings, Object.fromEntries((runtime.outline.flowBindings ?? []).map((binding) => [binding.roleId, binding.name])));
  const candidates = availableNextEventFlows(run).map(({ id, label, narrativeRole, entry }) => ({
    id, label, narrativeRole, entry: bindEventFlowText(entry, state.bindings)
  }));
  if (!candidates.length) throw new Error("event_flow_candidates_empty");
  state.flowId = (definition.protocolVersion ?? 0) >= 2 && candidates.length === 1 ? candidates[0].id : await planNextEventFlow(run, world, {
    callId: `flow-open:${run.runId}:${runtime.actId}`,
    actId: runtime.actId, outline: runtime.outline,
    recentStory: narrativeCommittedHistory(run), candidates
  }, context);
  state.eventIndex = 0;
  await checkpoint();
}

/** Resume only the recorded event; this never generates prose or rolls again. */
export async function finishPendingNarrativeActEvent(
  run: InternalRunState, world: WorldConfig, definition: NarrativeWorldDefinition,
  context: NarrativeContext, checkpoint: () => Promise<void>
): Promise<void> {
  const pending = run.pendingActFinalization;
  if (!pending || run.survivalCrisis || run.nextMilestoneChoice || run.choiceExecution) return;
  if (run.ended) { run.pendingActFinalization = undefined; return; }
  const runtime = run.narrative.actRuntime;
  const memory = run.narrative.memoryEntries.find((entry) => entry.id === "memory:" + pending.sourceEventId);
  if (runtime?.actId !== pending.actId || (!runtime.outline && !isLifeRestart(run)) || !memory) throw new Error("act_finalization_source_missing");
  if (pending.eventFlow) {
    await finishPendingEventFlow(run, world, definition, context, checkpoint);
    return;
  }
  if (!pending.observation) {
    const rescue = run.history.at(-1);
    const narrative = memory.text + (rescue?.tags.includes("survival_recovered") ? "\n" + rescue.summary : "");
    pending.observation = await observeNarrativeAct(run, world, {
      callId: "finalize:" + pending.sourceEventId, actId: pending.actId, sourceEventId: pending.sourceEventId,
      outline: runtime.outline,
      currentSituation: isLifeRestart(run) ? narrativeActProse(run, pending.actId) : narrative
    }, context);
    await checkpoint();
  }
  if (pending.observation.decision !== "ongoing") {
    await synchronizeNarrativeAssetBatch(run, world, context, "act-end:" + pending.sourceEventId, definition.socialForces, true);
  }
  finalizeNarrativeActEvent(run, definition, pending.observation);
  await checkpoint();
}

async function finishPendingEventFlow(
  run: InternalRunState, world: WorldConfig, definition: NarrativeWorldDefinition,
  context: NarrativeContext, checkpoint: () => Promise<void>
): Promise<void> {
  const pending = run.pendingActFinalization!;
  const source = pending.eventFlow!;
  const step = currentEventFlowStep(run);
  if (!step || step.flow.id !== source.flowId || step.eventIndex !== source.eventIndex || step.event.id !== source.nodeId) throw new Error("event_flow_finalization_identity_invalid");
  const result = eventFlowResult(run, source.outcome);
  let state = run.narrative.eventFlow!;
  if (!state.completed.some((entry) => entry.sourceEventId === pending.sourceEventId)) {
    // The result prose and its numeric settlement are already saved. Apply its
    // inventory exactly once before choosing groups that can use those items.
    const draft = structuredClone(run);
    applyEventFlowResultItems(draft, result);
    draft.narrative.eventFlow!.completed.push({ ...source, sourceEventId: pending.sourceEventId,
      actId: pending.actId, age: run.age });
    run.items = draft.items;
    state.completed = draft.narrative.eventFlow!.completed;
    const episode = run.narrative.episodes.find((entry) => entry.sourceEventId === pending.sourceEventId);
    const record = run.turnRecords.find((entry) => entry.turnId === episode?.turnId);
    if (record) record.itemsSnapshot = structuredClone(run.items);
    await checkpoint();
  }
  const complete = Boolean(result.ending) || result.endsFlow === true || (step.flow.routing !== "planned" && step.eventIndex === step.flow.events.length - 1);
  if (complete && !pending.assetsAttempted) {
    await synchronizeNarrativeAssetBatch(run, world, context, "group-end:" + pending.sourceEventId,
      definition.socialForces, true, pending.sourceEventId);
    state = run.narrative.eventFlow!;
    pending.assetsAttempted = true;
    await checkpoint();
  }
  if (result.ending) {
    if (!state.completedFlows.some(entry => entry.flowId === step.flow.id)) state.completedFlows.push({
      flowId: step.flow.id, sourceEventId: pending.sourceEventId, actId: pending.actId
    });
    confirmNarrativeEnding(run, definition, { ...result.ending,
      ...(result.ending.deathCause ? { deathCause: bindEventFlowText(result.ending.deathCause, state.bindings) } : {}),
      actId: pending.actId, sourceEventId: pending.sourceEventId, evidence: bindEventFlowText(result.result, state.bindings) });
    run.narrative.sceneClock = { ...run.narrative.sceneClock, mode: pending.nextClock, sameAgeTurnCount: 0 };
    run.pendingActFinalization = undefined;
    await checkpoint();
    return;
  }
  const groupResult = { id: step.flow.id, label: step.flow.label, narrativeRole: step.flow.narrativeRole,
    result: bindEventFlowText(result.result, state.bindings) };
  const history = () => {
    const memory = run.narrative.memoryEntries.find((entry) => entry.id === "memory:" + pending.sourceEventId)!;
    const rescue = run.history.at(-1);
    const narrative = memory.text + (rescue?.tags.includes("survival_recovered") ? "\n" + rescue.summary : "");
    const episode = run.narrative.episodes.find((entry) => entry.sourceEventId === pending.sourceEventId);
    const record = run.turnRecords.find((entry) => entry.turnId === episode?.turnId);
    return narrativeRoutingHistory(run, { actId: pending.actId, age: memory.age,
      sourceEventId: pending.sourceEventId, narrative,
      decisionResult: record?.decisionResult?.roll ? record.decisionResult.roll.success ? "success" : "failure" : undefined });
  };
  if (complete && !pending.observation) {
    if (result.nextFlowIds?.length === 0 && !result.observationScope) throw new Error("event_flow_observation_scope_missing");
    pending.observation = await observeNarrativeAct(run, world, {
      callId: "flow:" + pending.sourceEventId, actId: pending.actId, sourceEventId: pending.sourceEventId,
      actContinuationPending: (run.storyPackSnapshot?.eventFlow?.protocolVersion ?? 0) >= 2 && availableNextEventFlows(run).length > 0,
      outline: run.narrative.actRuntime!.outline!,
      currentSituation: narrativeEventGroupProse(run, { actId: pending.actId, flowId: source.flowId }),
      eventFlowMode: true, observationScope: result.observationScope
    }, context);
    await checkpoint();
  }
  const observation = pending.observation;
  if (complete && !observation) throw new Error("event_flow_observation_missing");
  if (!complete && observation && observation.decision !== "ongoing" && observation.decision !== "run_ended") throw new Error("event_flow_unfinished_group");
  if (!complete && step.flow.routing === "planned" && observation?.decision !== "run_ended") {
    const candidates = availableNextEventUnits(run, step);
    if (!pending.nextEventId) {
      if (!candidates.length) throw new Error("event_unit_candidates_empty");
      pending.nextEventId = (run.storyPackSnapshot?.eventFlow?.protocolVersion ?? 0) >= 2 && candidates.length === 1 ? candidates[0].id : await planNextEventUnit(run, world, { callId: "unit:" + pending.sourceEventId,
        actId: pending.actId, outline: run.narrative.actRuntime!.outline!, recentStory: history(),
        group: { id: step.flow.id, label: step.flow.label, narrativeRole: step.flow.narrativeRole }, candidates }, context);
      await checkpoint();
    }
    if (!candidates.some((event) => event.id === pending.nextEventId)) throw new Error("event_unit_destination_invalid");
  }
  if (complete && observation?.decision === "ongoing") {
    const candidates = availableNextEventFlows(run);
    if (!pending.nextFlowId) {
      if (!candidates.length) throw new Error("event_flow_candidates_empty");
      pending.nextFlowId = (run.storyPackSnapshot?.eventFlow?.protocolVersion ?? 0) >= 2 && candidates.length === 1 ? candidates[0].id : await planNextEventFlow(run, world, {
        callId: "flow:" + pending.sourceEventId, actId: pending.actId,
        outline: run.narrative.actRuntime!.outline!, recentStory: history(), previous: groupResult,
        candidates: candidates.map(({ id, label, narrativeRole, entry }) => ({ id, label, narrativeRole,
          entry: bindEventFlowText(entry, state.bindings) }))
      }, context);
      await checkpoint();
    }
    if (!candidates.some((group) => group.id === pending.nextFlowId)) throw new Error("event_flow_destination_invalid");
  }
  if (complete || observation?.decision === "run_ended") {
    if (!state.completedFlows.some((entry) => entry.flowId === step.flow.id)) state.completedFlows.push({
      flowId: step.flow.id, sourceEventId: pending.sourceEventId, actId: pending.actId
    });
  }
  if (observation?.decision === "act_closed" || observation?.decision === "run_ended") {
    finalizeNarrativeActEvent(run, definition, observation);
  } else {
    if (observation) run.narrative.lastActObservation = observation;
    state.preparedChoice = undefined;
    if (complete) { state.flowId = pending.nextFlowId; state.eventIndex = 0; }
    else if (step.flow.routing === "planned") state.eventIndex = step.flow.events.findIndex((event) => event.id === pending.nextEventId);
    else state.eventIndex += 1;
    run.narrative.sceneClock = { ...run.narrative.sceneClock, mode: pending.nextClock, sameAgeTurnCount: 0 };
    run.pendingActFinalization = undefined;
  }
  await checkpoint();
}
