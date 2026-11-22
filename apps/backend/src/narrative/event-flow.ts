import { z } from "zod";
import seedrandom from "seedrandom";
import type { NarrativeActOutline, NarrativeEventFlowDefinition, NarrativeEventFlowGroup, NarrativeEventNode,
  NarrativeEventResult, NarrativeStoryPackDefinition, Stats } from "@reroll/shared";
import type { InternalRunState } from "../engine.js";

const text = z.string().trim().min(1);
const positiveStats = z.object({ intelligence: z.number().int().positive().optional(),
  charisma: z.number().int().positive().optional(), family: z.number().int().positive().optional(),
  fortune: z.number().int().positive().optional(), physique: z.number().int().positive().optional() })
  .strict().refine(value => Object.keys(value).length > 0, "attribute_map_empty");
const lifeBeforeSchema = z.object({ minYears: z.number().int().nonnegative(),
  maxYears: z.number().int().nonnegative(), purpose: z.enum(["daily", "aftermath"]).optional(),
  aftermathFocuses: z.array(text).min(1).optional() }).strict()
  .refine((range) => range.maxYears >= range.minYears, "life_interval_range_invalid")
  .refine(({ aftermathFocuses, minYears, purpose }) => !aftermathFocuses ||
    purpose === "aftermath" && minYears >= aftermathFocuses.length && new Set(aftermathFocuses).size === aftermathFocuses.length,
  "life_interval_aftermath_focuses_invalid");
const worldCardRefs = z.array(text).optional();
const unitFields = { actions: text.optional(), situation: z.string().trim() };
const endingSchema = z.object({ polarity: z.enum(["good", "normal", "bad"]),
  lifeStatus: z.enum(["alive", "dead"]), deathCause: text.optional() }).strict()
  .refine(value => value.lifeStatus === "dead" ? Boolean(value.deathCause) : value.deathCause === undefined, "ending_death_cause_invalid");
const resultSchema = z.object({ result: text, grantItems: z.array(text).optional(),
  ending: endingSchema.optional(),
  observationScope: z.enum(["act", "run"]).optional(),
  attributeRewards: positiveStats.optional(),
  consumeItems: z.array(text).optional(), endsFlow: z.boolean().optional(),
  nextEventIds: z.array(text).optional(), nextFlowIds: z.array(text).optional() }).strict();
const eventSchema = z.union([
  z.object({ id: text, kind: z.enum(["life", "scene"]), entry: text.optional(), worldCardRefs, lifeBefore: lifeBeforeSchema.optional(), ...unitFields, outcome: resultSchema }).strict(),
  z.object({ id: text, kind: z.literal("choice"), entry: text.optional(), worldCardRefs, lifeBefore: lifeBeforeSchema.optional(), ...unitFields, question: text, stakes: text,
    check: z.object({ stat: z.enum(["intelligence", "charisma", "family", "fortune", "physique"]), difficulty: z.number().positive() }).strict(),
    options: z.array(z.object({ id: z.enum(["safe", "balanced", "risky"]), label: text, action: text,
      success: resultSchema, failure: resultSchema }).strict()).length(3) }).strict(),
  z.object({ id: text, kind: z.literal("decision"), entry: text.optional(), worldCardRefs, lifeBefore: lifeBeforeSchema.optional(), ...unitFields, question: text, stakes: text,
    options: z.array(z.object({ id: text, label: text, action: text, outcome: resultSchema,
      visibleWhen: z.object({ minStats: positiveStats }).strict().optional() }).strict()).min(2) }).strict(),
  z.object({ id: text, kind: z.literal("settlement"), entry: text.optional(), worldCardRefs, lifeBefore: lifeBeforeSchema.optional(), ...unitFields,
    rules: z.array(z.object({ id: text, condition: text, situation: z.string().trim().optional(), disposition: text, grantItems: z.array(text).optional(),
      ending: endingSchema.optional(),
      observationScope: z.enum(["act", "run"]).optional(),
      attributeRewards: positiveStats.optional(),
      consumeItems: z.array(text).optional(), endsFlow: z.boolean().optional(), nextEventIds: z.array(text).optional(), nextFlowIds: z.array(text).optional() }).strict()).min(1) }).strict()
]);
const flowSchema = z.object({ id: text, revision: text,
  protocolVersion: z.union([z.literal(2), z.literal(3)]).optional(),
  actEntries: z.record(z.array(text).min(1)).optional(),
  roles: z.array(z.object({ id: text, kind: z.enum(["character", "location", "item", "ability"]), identity: text, name: text.optional() }).strict()),
  originRoles: z.array(text).optional(),
  items: z.array(z.object({ id: text, roleId: text, description: text }).strict()),
  groups: z.array(z.object({ id: text, actIds: z.array(text).min(1), narrativeRole: text, label: text,
    entry: text, requiresItems: z.array(text).optional(), assetRoles: z.array(text).optional(),
    entryRequirements: z.object({ intelligence: z.number().nonnegative().optional(), charisma: z.number().nonnegative().optional(),
      family: z.number().nonnegative().optional(), fortune: z.number().nonnegative().optional(), physique: z.number().nonnegative().optional() }).strict().optional(),
    routing: z.literal("planned").optional(), events: z.array(eventSchema).min(1) }).strict()).min(1)
}).strict();

export function validateNarrativeEventFlow(raw: unknown, pack: Pick<NarrativeStoryPackDefinition, "id" | "acts" | "eventFlowId">): NarrativeEventFlowDefinition {
  const flow = flowSchema.parse(raw);
  if (flow.protocolVersion && !flow.actEntries) throw new Error("event_flow_act_entry_missing");
  if (flow.id !== pack.eventFlowId || flow.id !== pack.id) throw new Error("event_flow_identity_invalid");
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  const actIds = new Set(pack.acts.map((act) => act.id));
  const roleIds = new Set(flow.roles.map((role) => role.id));
  const itemIds = new Set(flow.items.map((item) => item.id));
  if (!unique(flow.roles.map((role) => role.id)) || !unique(flow.items.map((item) => item.id)) ||
      !unique(flow.groups.map((group) => group.id)) || !unique(flow.groups.flatMap((group) => group.events.map((event) => event.id)))) throw new Error("event_flow_duplicate_identity");
  if (flow.items.some((item) => !roleIds.has(item.roleId))) throw new Error("event_flow_item_role_invalid");
  if (flow.originRoles?.some((id) => !roleIds.has(id))) throw new Error("event_flow_origin_role_invalid");
  for (const group of flow.groups) {
    if (group.actIds.some((id) => !actIds.has(id)) || group.requiresItems?.some((id) => !itemIds.has(id)) ||
      group.assetRoles?.some((id) => !roleIds.has(id))) throw new Error("event_flow_group_reference_invalid");
    let hasExit = false;
    for (const event of group.events) {
      if (event.lifeBefore?.aftermathFocuses?.some(focus => referencedEventRoles([focus]).some(id => !roleIds.has(id)))) {
        throw new Error("event_flow_aftermath_role_invalid");
      }
      const results = event.kind === "decision" ? event.options.map((option) => option.outcome)
        : event.kind === "choice" ? event.options.flatMap((option) => [option.success, option.failure])
        : event.kind === "settlement" ? event.rules : [event.outcome];
      if ((event.kind === "choice" || event.kind === "decision") && !unique(event.options.map((option) => option.id))) throw new Error("event_flow_options_invalid");
      if (event.kind === "decision" && event.options.filter(option => !option.visibleWhen).length < 2) throw new Error("event_flow_unconditional_options_missing");
      if (flow.protocolVersion !== 3 && (results.some(result => result.attributeRewards) ||
          event.kind === "decision" && event.options.some(option => option.visibleWhen))) throw new Error("event_flow_protocol_capability_invalid");
      if (event.kind === "settlement" && !unique(event.rules.map((rule) => rule.id))) throw new Error("event_flow_rules_invalid");
      if (group.routing === "planned" && !event.entry) throw new Error("event_flow_unit_entry_missing");
      hasExit ||= results.some((result) => result.endsFlow === true || result.ending);
      if (results.some((result) => [...(result.grantItems ?? []), ...(result.consumeItems ?? [])].some((id) => !itemIds.has(id)))) throw new Error("event_flow_result_item_invalid");
      for (const result of results) {
        if (result.observationScope) {
          if (result.ending || result.endsFlow !== true || result.nextEventIds !== undefined || result.nextFlowIds?.length) {
            throw new Error("event_flow_observation_exit_invalid");
          }
          if (group.actIds.some(id => result.observationScope === "run"
            ? !pack.acts.find(act => act.id === id)?.endingDirections
            : pack.acts.at(-1)?.id === id)) throw new Error("event_flow_observation_scope_invalid");
        }
        if (result.ending) {
          if (result.nextEventIds !== undefined || result.nextFlowIds !== undefined) throw new Error("event_flow_ending_has_continuation");
          continue;
        }
        if (result.nextEventIds?.some((id) => !group.events.some((node) => node.id === id)) ||
            result.nextFlowIds?.some((id) => !flow.groups.some((candidate) => candidate.id === id && candidate.actIds.some((act) => group.actIds.includes(act))))) throw new Error("event_flow_continuation_invalid");
        if (flow.actEntries && (result.endsFlow ? result.nextEventIds !== undefined || result.nextFlowIds === undefined
          : result.nextEventIds === undefined || result.nextEventIds.length === 0 || result.nextFlowIds !== undefined)) throw new Error("event_flow_continuation_missing");
        if (result.endsFlow && result.nextFlowIds?.length === 0 && !result.observationScope) {
          throw new Error("event_flow_observation_scope_missing");
        }
      }
    }
    if (group.routing === "planned" && !hasExit) throw new Error("event_flow_exit_missing");
  }
  if (pack.acts.some((act) => !flow.groups.some((group) => group.actIds.includes(act.id)))) throw new Error("event_flow_act_empty");
  if (flow.actEntries && (Object.keys(flow.actEntries).some((id) => !actIds.has(id)) || pack.acts.some((act) =>
    !flow.actEntries![act.id]?.length || flow.actEntries![act.id].some((id) => !flow.groups.some((group) => group.id === id && group.actIds.includes(act.id)))))) throw new Error("event_flow_act_entry_invalid");
  // `eventFlowRoles` grants originRoles to the act that owns the first group.
  // Keep the authored order contract explicit: the first group is the opening act.
  if (!flow.groups[0].actIds.includes(pack.acts[0].id)) throw new Error("event_flow_first_group_act_invalid");
  return flow;
}

/** Runtime capability is authored by the protocol, never selected by a route ID. */
export function eventFlowRuntimeVersion(definition?: NarrativeEventFlowDefinition): 18 | 24 {
  return definition ? 24 : 18;
}

/** A newly published protocol makes its old saves read-only, without migrating them. */
export function canAdvanceEventFlowVersion(version: number, published?: NarrativeEventFlowDefinition): boolean {
  return version === eventFlowRuntimeVersion(published);
}

export function eventFlowRoles(definition: NarrativeEventFlowDefinition, actId: string) {
  const authored = JSON.stringify(definition.groups.filter((group) => group.actIds.includes(actId)));
  const explicit = definition.groups.filter((group) => group.actIds.includes(actId)).flatMap((group) => group.assetRoles ?? []);
  if (definition.groups[0]?.actIds.includes(actId)) explicit.push(...(definition.originRoles ?? []));
  return definition.roles.filter((role) => explicit.includes(role.id) || authored.includes("{{" + role.id + "}}") ||
    definition.items.some((item) => item.roleId === role.id && authored.includes('"' + item.id + '"')));
}

export function eventFlowCatalog(definition: NarrativeEventFlowDefinition, actId: string) {
  return definition.groups.filter((group) => group.actIds.includes(actId)).map((group) => ({
    id: group.id, label: group.label, narrativeRole: group.narrativeRole, entry: group.entry,
    requiresItems: group.requiresItems ?? []
  }));
}

/** The act card owns run-local role names only; flow selection is a routing concern. */
export function validateEventFlowBindings(run: InternalRunState, card: NarrativeActOutline,
  suppliedBindings?: Array<{ roleId: string; name: string }>): void {
  const definition = run.narrative.version >= 19 ? run.storyPackSnapshot?.eventFlow : undefined;
  if (!definition) return;
  const roles = eventFlowRoles(definition, card.actId);
  const bindings = suppliedBindings ?? (run.narrative.version >= 24
    ? roles.flatMap(role => run.narrative.eventFlow?.bindings[role.id] ? [{ roleId: role.id, name: run.narrative.eventFlow.bindings[role.id] }] : [])
    : card.flowBindings ?? []);
  if (new Set(bindings.map((binding) => binding.roleId)).size !== bindings.length ||
      bindings.some((binding) => !roles.some((role) => role.id === binding.roleId) || !binding.name.trim())) throw new Error("event_flow_bindings_invalid");
  const missing = roles.filter(role => !bindings.some(binding => binding.roleId === role.id)).map(role => role.id);
  if (missing.length) throw new Error("event_flow_bindings_invalid:missing:" + missing.join(","));
  for (const binding of bindings) {
    const previous = run.narrative.eventFlow?.bindings[binding.roleId];
    if (previous && previous !== binding.name) throw new Error("event_flow_binding_changed");
  }
}

export function bindEventFlowText(text: string, bindings: Record<string, string>): string {
  let bound = text;
  for (const [role, name] of Object.entries(bindings)) bound = bound.replaceAll("{{" + role + "}}", name);
  if (bound.includes("{{")) throw new Error("event_flow_unbound_role");
  return bound;
}

function itemInstanceId(run: InternalRunState, itemId: string): string { return run.storyPackSnapshot!.id + ":item:" + itemId; }
export function hasEventFlowItem(run: InternalRunState, itemId: string): boolean {
  return run.items.some((item) => item.id === itemInstanceId(run, itemId));
}

export interface EventFlowStep {
  flow: NarrativeEventFlowGroup;
  event: NarrativeEventNode;
  eventIndex: number;
}

/** One group remains active until its complete result has been observed. */
export function currentEventFlowStep(run: InternalRunState): EventFlowStep | undefined {
  const definition = run.narrative.version >= 19 ? run.storyPackSnapshot?.eventFlow : undefined;
  const runtime = run.narrative.actRuntime;
  if (!definition || !runtime?.outline || runtime.admittedAtAge === undefined) return;
  validateEventFlowBindings(run, runtime.outline);
  const state = run.narrative.eventFlow ??= { actId: runtime.actId, eventIndex: 0, bindings: {}, completed: [], completedFlows: [] };
  if (run.narrative.version < 24) Object.assign(state.bindings, Object.fromEntries((runtime.outline.flowBindings ?? []).map((binding) => [binding.roleId, binding.name])));
  if (state.actId !== runtime.actId) {
    state.actId = runtime.actId; state.flowId = undefined; state.eventIndex = 0; state.lifeInterval = undefined;
  }
  // A group is opened only by the in-act router. No act card pre-selects it.
  if (!state.flowId) return undefined;
  const flow = definition.groups.find((group) => group.id === state.flowId && group.actIds.includes(runtime.actId));
  if (!flow ||
      state.completedFlows.some((entry) => entry.flowId === flow.id) ||
      (!state.completed.some((entry) => entry.flowId === flow.id) &&
        flow.requiresItems?.some((id) => !hasEventFlowItem(run, id)))) throw new Error("event_flow_active_group_invalid");
  const event = flow.events[state.eventIndex];
  if (!event) throw new Error("event_flow_event_missing");
  return { flow, event, eventIndex: state.eventIndex };
}

/** Ordinary years are counted by committed age, never by generation attempts. */
export function prepareEventFlowLifeInterval(run: InternalRunState, backgroundMaxYears = 3, deferFocused = false) {
  if (run.narrative.version < 20) return undefined;
  const step = currentEventFlowStep(run);
  if (!step?.event.lifeBefore) return undefined;
  const state = run.narrative.eventFlow!;
  const { minYears, maxYears, purpose = "daily", aftermathFocuses } = step.event.lifeBefore;
  if (aftermathFocuses && deferFocused) return undefined;
  let interval = state.lifeInterval;
  if (!interval || interval.actId !== state.actId || interval.flowId !== step.flow.id || interval.nodeId !== step.event.id) {
    const random = seedrandom(`${run.seed}:event-life:${state.actId}:${step.flow.id}:${step.event.id}`)();
    const max = aftermathFocuses ? Math.min(maxYears, aftermathFocuses.length * backgroundMaxYears) : maxYears;
    if (max < minYears) throw new Error("event_flow_aftermath_span_invalid");
    const years = minYears + Math.floor(random * (max - minYears + 1));
    interval = state.lifeInterval = { actId: state.actId, flowId: step.flow.id, nodeId: step.event.id,
      fromAge: run.age, throughAge: run.age + years };
  }
  const remainingYears = Math.max(0, interval.throughAge - run.age);
  if (!remainingYears) return undefined;
  const focus = aftermathFocuses && currentAftermathFocus(interval, aftermathFocuses, run.age);
  return { ...interval, remainingYears, purpose, focus };
}

function currentAftermathFocus(interval: { fromAge: number; throughAge: number }, focuses: string[], age: number) {
  const years = interval.throughAge - interval.fromAge;
  const base = Math.floor(years / focuses.length);
  const extra = years % focuses.length;
  let end = interval.fromAge;
  for (const [index, text] of focuses.entries()) {
    const start = end;
    end += base + Number(index < extra);
    if (age < end) return { text, throughAge: end, continuing: age > start };
  }
}

export function referencedEventRoles(texts: ReadonlyArray<string | undefined>): string[] {
  return [...new Set(texts.flatMap(text => [...(text ?? "").matchAll(/\{\{([^{}]+)\}\}/g)].map(match => match[1])))];
}

export function eventWritingRoleIds(run: InternalRunState, step: EventFlowStep, selected?: { optionId: string; result: string }): string[] {
  const { event } = step;
  const texts = [event.situation, event.actions];
  if (event.kind === "life" || event.kind === "scene") texts.push(event.outcome.result);
  if (event.kind === "settlement") {
    for (const rule of event.rules) texts.push(rule.condition, rule.situation, rule.disposition);
  }
  if (event.kind === "choice" || event.kind === "decision") {
    if (selected) texts.push(event.options.find(option => option.id === selected.optionId)?.action, selected.result);
    else {
      texts.push(event.question, event.stakes);
      const visibleIds = event.kind === "decision" ? new Set(visibleEventDecisionOptions(run, step).map(option => option.id)) : undefined;
      for (const option of event.options) if (!visibleIds || visibleIds.has(option.id)) texts.push(option.action, option.label);
    }
  }
  return referencedEventRoles(texts);
}

/** Admission is latched at group entry, independently of the once-per-act admission. */
export function prepareEventFlowEntry(run: InternalRunState) {
  if (run.narrative.version < 20) return undefined;
  const step = currentEventFlowStep(run);
  if (!step) return undefined;
  const state = run.narrative.eventFlow!;
  const admitted = state.admittedFlows ??= [];
  if (admitted.includes(step.flow.id)) return undefined;
  const deficits = Object.entries(step.flow.entryRequirements ?? {}).flatMap(([stat, target]) => {
    const key = stat as keyof typeof run.stats;
    return run.stats[key] < target! ? [{ stat: key, value: run.stats[key], target: target! }] : [];
  });
  if (!deficits.length) { admitted.push(step.flow.id); return undefined; }
  return { flowId: step.flow.id, deficits };
}

export interface EventFlowRenderInput {
  flowId: string;
  eventIndex: number;
  kind: NarrativeEventNode["kind"];
  situation: string;
  actions?: string;
  worldCardRefs?: string[];
  result?: string;
  attributeRewards?: Partial<Stats>;
  ruleStats?: Stats;
  question?: string;
  stakes?: string;
  options?: Array<{ id: string; label: string; action: string }>;
  rules?: Array<{ id: string; condition: string; situation?: string; disposition: string }>;
}

export function eventFlowRenderInput(run: InternalRunState, step: EventFlowStep): EventFlowRenderInput {
  const bind = (text: string) => bindEventFlowText(text, run.narrative.eventFlow!.bindings);
  const event = step.event;
  return { flowId: step.flow.id,
    eventIndex: step.eventIndex, kind: event.kind, situation: bind(event.situation),
    ...(event.actions ? { actions: bind(event.actions) } : {}),
    ...(event.worldCardRefs ? { worldCardRefs: [...event.worldCardRefs] } : {}),
    ...(run.storyPackSnapshot?.eventFlow?.protocolVersion === 3 ? { ruleStats: { ...run.stats } } : {}),
    ...(event.kind === "choice" || event.kind === "decision" ? { question: bind(event.question), stakes: bind(event.stakes),
      options: event.kind === "decision" ? visibleEventDecisionOptions(run, step).map(({ highlighted: _highlighted, ...option }) => option)
        : event.options.map((option) => ({ id: option.id, label: bind(option.label), action: bind(option.action) })) }
      : event.kind === "settlement" ? { rules: event.rules.map((rule) => ({ id: rule.id,
        condition: bind(rule.condition), ...(rule.situation ? { situation: bind(rule.situation) } : {}), disposition: bind(rule.disposition) })) }
      : { result: bind(event.outcome.result), attributeRewards: event.outcome.attributeRewards ? effectiveAttributeRewards(run.stats, event.outcome.attributeRewards) : undefined }) };
}

export function visibleEventDecisionOptions(run: InternalRunState, step: EventFlowStep) {
  if (step.event.kind !== "decision") throw new Error("event_flow_not_direct_choice");
  const state = run.narrative.eventFlow!;
  const saved = state.preparedChoice;
  if (saved?.flowId === step.flow.id && saved.nodeId === step.event.id && saved.eventIndex === step.eventIndex) return saved.options;
  const options = step.event.options.filter(option => !option.visibleWhen ||
    Object.entries(option.visibleWhen.minStats).every(([stat, minimum]) => run.stats[stat as keyof Stats] >= minimum!))
    .map(option => ({ id: option.id, label: bindEventFlowText(option.label, state.bindings),
      action: bindEventFlowText(option.action, state.bindings), ...(option.visibleWhen ? { highlighted: true } : {}) }));
  state.preparedChoice = { flowId: step.flow.id, nodeId: step.event.id, eventIndex: step.eventIndex, options };
  return options;
}

/** Only the authored result owns numeric rewards; a model cannot supply them. */
export function eventFlowAttributeRewards(run: InternalRunState, source?: import("@reroll/shared").NarrativeEventFlowSource) {
  if (!source || source.outcome === "pending" || run.storyPackSnapshot?.eventFlow?.protocolVersion !== 3) return undefined;
  const step = currentEventFlowStep(run);
  if (!step || step.flow.id !== source.flowId || step.event.id !== source.nodeId || step.eventIndex !== source.eventIndex) throw new Error("event_flow_reward_source_invalid");
  return eventFlowResult(run, source.outcome).attributeRewards;
}

/** A committed authored terminal takes precedence over an annual survival roll. */
export function eventFlowEnding(run: InternalRunState, source?: import("@reroll/shared").NarrativeEventFlowSource) {
  if (!source || source.outcome === "pending") return undefined;
  const step = currentEventFlowStep(run);
  if (!step || step.flow.id !== source.flowId || step.event.id !== source.nodeId || step.eventIndex !== source.eventIndex) throw new Error("event_flow_ending_source_invalid");
  return eventFlowResult(run, source.outcome).ending;
}

/** Scene generation may open a choice, but only completed scenes own a result. */
export function validateEventFlowSceneSource(
  run: InternalRunState, source: import("@reroll/shared").NarrativeEventFlowSource | undefined, createsDecision: boolean
): void {
  if (!source) return;
  const step = currentEventFlowStep(run);
  if (!step || step.flow.id !== source.flowId || step.event.id !== source.nodeId || step.eventIndex !== source.eventIndex) {
    throw new Error("event_flow_scene_source_invalid");
  }
  const pending = step.event.kind === "choice" || step.event.kind === "decision";
  if (createsDecision !== pending || (source.outcome === "pending") !== pending) throw new Error("event_flow_scene_phase_invalid");
  if (!pending) eventFlowResult(run, source.outcome);
}

export function effectiveAttributeRewards(stats: Stats, rewards: Partial<Stats>): Partial<Stats> {
  return Object.fromEntries(Object.entries(rewards).map(([stat, amount]) => [stat, Math.min(amount!, Math.max(0, 100 - stats[stat as keyof Stats]))]));
}

export function eventFlowResult(run: InternalRunState, outcome: string): NarrativeEventResult {
  const step = currentEventFlowStep(run);
  if (!step) throw new Error("event_flow_step_missing");
  return nodeResult(step.event, outcome);
}

function nodeResult(event: NarrativeEventNode, outcome: string): NarrativeEventResult {
  if (event.kind === "settlement") {
    const rule = event.rules.find((entry) => outcome === "settlement:" + entry.id);
    if (!rule) throw new Error("event_flow_resolution_invalid");
    return { ...rule, result: rule.disposition };
  }
  if (event.kind === "decision") {
    const option = event.options.find((option) => outcome === "decision:" + option.id);
    if (!option) throw new Error("event_flow_decision_invalid");
    return option.outcome;
  }
  if (event.kind !== "choice") {
    if (outcome !== "experience") throw new Error("event_flow_result_invalid");
    return event.outcome;
  }
  const [optionId, result] = outcome.split(":");
  const option = event.options.find((option) => option.id === optionId);
  if (!option || (result !== "success" && result !== "failure")) throw new Error("event_flow_result_invalid");
  return option[result];
}

/** The planner sees applicability and selects an identity; it cannot rewrite outcomes. */
export function availableNextEventUnits(run: InternalRunState, step: EventFlowStep) {
  const completed = new Set(run.narrative.eventFlow!.completed.filter((entry) => entry.flowId === step.flow.id).map((entry) => entry.nodeId));
  const source = run.narrative.eventFlow!.completed.filter((entry) => entry.flowId === step.flow.id).at(-1);
  const allowed = source ? nodeResult(step.flow.events.find(event => event.id === source.nodeId)!, source.outcome).nextEventIds : undefined;
  return step.flow.events.filter((event) => !completed.has(event.id) && (!allowed || allowed.includes(event.id))).map((event) => ({
    id: event.id, kind: event.kind, entry: bindEventFlowText(event.entry!, run.narrative.eventFlow!.bindings),
    situation: bindEventFlowText(event.situation, run.narrative.eventFlow!.bindings)
  }));
}

export function availableNextEventFlows(run: InternalRunState) {
  const definition = run.storyPackSnapshot!.eventFlow!;
  const state = run.narrative.eventFlow!;
  const completed = new Set(state.completedFlows.map((entry) => entry.flowId));
  const source = state.completed.filter(entry => entry.flowId === state.flowId).at(-1);
  const previous = source && definition.groups.find(group => group.id === source.flowId)?.events.find(event => event.id === source.nodeId);
  const allowed = !state.flowId ? definition.actEntries?.[run.narrative.actRuntime!.actId]
    : previous && source ? nodeResult(previous, source.outcome).nextFlowIds : undefined;
  return eventFlowCatalog(definition, run.narrative.actRuntime!.actId).filter((group) =>
    group.id !== state.flowId && !completed.has(group.id) && (!allowed || allowed.includes(group.id)) && group.requiresItems.every((id) => hasEventFlowItem(run, id)));
}

/** Numeric inventory is never supplied by, or writable through, continuity maintenance. */
export function applyEventFlowResultItems(run: InternalRunState, result: NarrativeEventResult): void {
  const definition = run.storyPackSnapshot!.eventFlow!;
  for (const itemId of result.consumeItems ?? []) {
    if (!hasEventFlowItem(run, itemId)) throw new Error("event_flow_delivery_item_missing");
    run.items = run.items.filter((item) => item.id !== itemInstanceId(run, itemId));
  }
  for (const itemId of result.grantItems ?? []) {
    if (hasEventFlowItem(run, itemId)) continue;
    const item = definition.items.find((item) => item.id === itemId)!;
    run.items.push({ id: itemInstanceId(run, itemId), name: run.narrative.eventFlow!.bindings[item.roleId]!,
      rarity: "rare", description: item.description, obtainedAge: run.age, effects: [] });
  }
}
