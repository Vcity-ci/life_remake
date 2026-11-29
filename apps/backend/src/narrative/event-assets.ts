import { z } from "zod";
import type { InternalRunState } from "../engine.js";
import type { NarrativeRunState, NarrativeEventFlowDefinition } from "@reroll/shared";
import { applyCharacterDefaults, characterStateFields, isPresetCharacterEnabled } from "./character-state.js";

const value = z.string().trim().min(1);
const characterStates = ["健在", "负伤", "被俘", "死亡", "离场"] as const;
const locationStates = ["可用", "受威胁", "交战", "受损", "失守", "荒废"] as const;
const relationships = ["家人", "师长", "同伴", "部属", "上级", "盟友", "敌对", "疏远"] as const;
const masteryStates = ["未学", "入门", "熟练", "精通"] as const;
const itemStates = ["他人持有", "本人持有", "已交付", "损坏", "丢失", "已消耗"] as const;
export const eventAssetChangesSchema = z.object({ introductions: z.array(z.object({ roleId: value, name: value.optional() }).strict()), updates: z.array(z.object({
  roleId: value, condition: z.enum([...characterStates, ...locationStates]).optional(), relationship: z.enum(relationships).optional(),
  mastery: z.enum(masteryStates).optional(), itemState: z.enum(itemStates).optional(), current: z.boolean().optional(), retired: z.boolean().optional(),
  role: value.nullable().optional(), goal: value.nullable().optional(), forces: value.nullable().optional(), relationships: value.nullable().optional(), livelihood: value.nullable().optional(),
  locationRoleId: value.nullable().optional(), temporaryCondition: value.nullable().optional()
}).strict()) }).strict();
export type EventAssetChanges = z.infer<typeof eventAssetChangesSchema>;
type Batch = NonNullable<InternalRunState["narrative"]["assetBuffer"]>;

function assetRecord(state: NarrativeRunState, role: NarrativeEventFlowDefinition["roles"][number]) {
  const id = `event-asset:${role.id}`;
  return role.kind === "character" ? state.dynamicCharacters.find(entry => entry.id === id)
    : role.kind === "location" ? state.assets?.locations.find(entry => entry.id === id)
    : state.assets?.abilities.find(entry => entry.id === id);
}

function currentState(state: NarrativeRunState, role: NarrativeEventFlowDefinition["roles"][number]) {
  const record = assetRecord(state, role);
  if (!record) return undefined;
  if (role.kind === "character") {
    const person = record as import("@reroll/shared").NarrativeDynamicCharacter;
    return { role: person.role, goal: person.goal, forces: person.forces, relationships: person.relationships, livelihood: person.livelihood,
      locationRoleId: person.locationRoleId, temporaryCondition: person.temporaryCondition,
      condition: person.condition, status: person.status, relationship: person.relationship?.summary, retired: person.retired };
  }
  if (role.kind === "location") {
    const place = record as import("@reroll/shared").NarrativeLocation;
    return { condition: place.features?.find(entry => entry.id === "condition")?.state,
      temporaryCondition: place.temporaryCondition, current: state.assets?.currentLocationId === place.id, retired: place.retired };
  }
  return { [role.kind === "item" ? "itemState" : "mastery"]: (record as import("@reroll/shared").NarrativeAbility).mastery, retired: record.retired };
}

/** Present state only: never expands descriptions, acquisition history or unintroduced bindings. */
export function presetAssetStateProjection(state: NarrativeRunState, definition: NarrativeEventFlowDefinition, characterRoleIds?: readonly string[]): string {
  const group = definition.groups.find(entry => entry.id === state.eventFlow?.flowId);
  const ids = new Set([...(definition.originRoles ?? []), ...(group?.assetRoles ?? [])]);
  if (state.assets?.currentLocationId) ids.add(state.assets.currentLocationId.replace(/^event-asset:/, ""));
  const relevantCharacters = characterRoleIds && new Set(characterRoleIds);
  const registered = definition.roles.filter(role => {
    const record = assetRecord(state, role);
    if (role.kind === "character") return record && (state.version >= 24 ? isPresetCharacterEnabled(state, role.id) && (!relevantCharacters || relevantCharacters.has(role.id))
      : ids.has(role.id) && !record.retired && (record as import("@reroll/shared").NarrativeDynamicCharacter).status !== "gone");
    return ids.has(role.id) && record && !record.retired;
  });
  const endpointIds = new Set<string>();
  for (const role of registered) {
    if (role.kind !== "character") continue;
    const person = assetRecord(state, role) as import("@reroll/shared").NarrativeDynamicCharacter;
    if (person.locationRoleId) endpointIds.add(person.locationRoleId);
  }
  const selected = definition.roles.filter(role => registered.includes(role) || role.kind === "location" && endpointIds.has(role.id) &&
    (assetRecord(state, role) || state.eventFlow?.bindings[role.id]));
  if (!selected.length) return "";
  const boundary = state.assetStateThrough;
  return [boundary ? `已整理资产状态（截至${boundary.age}岁，来源 ${boundary.sourceEventId}；此后变化见实际正文）：` : "已登记资产状态：",
    ...selected.map(role => {
      const record = assetRecord(state, role);
      const person = role.kind === "character" ? record as import("@reroll/shared").NarrativeDynamicCharacter : undefined;
      const terminal = person && (person.retired || person.status === "gone" || person.condition === "死亡" || person.condition === "离场");
      return JSON.stringify({ roleId: role.id, kind: role.kind, name: record?.name ?? state.eventFlow?.bindings[role.id],
        ...(terminal ? { retired: person.retired, status: person.status, condition: person.condition }
          : registered.includes(role) ? currentState(state, role) : {}) });
    })].join("\n");
}

export function usesPresetEventAssets(run: InternalRunState): boolean {
  return run.narrative.version >= 20 && Boolean(run.storyPackSnapshot?.eventFlow);
}

export function eventAssetCandidates(run: InternalRunState, batch: Batch) {
  const definition = run.storyPackSnapshot!.eventFlow!;
  const roleIds = new Set(definition.originRoles ?? []);
  for (const round of batch.rounds) {
    const group = definition.groups.find((entry) => entry.id === round.flowId);
    for (const id of group?.assetRoles ?? []) roleIds.add(id);
  }
  return definition.roles.filter((role) => roleIds.has(role.id)).map((role) => {
    const id = `event-asset:${role.id}`;
    const record = role.kind === "character" ? run.narrative.dynamicCharacters.find((entry) => entry.id === id)
      : role.kind === "location" ? run.narrative.assets?.locations.find((entry) => entry.id === id)
      : run.narrative.assets?.abilities.find((entry) => entry.id === id);
    return { ...role, registered: Boolean(record), name: record?.name ?? run.narrative.eventFlow?.bindings[role.id] ?? role.name,
      ...(role.kind === "character" ? { enabled: isPresetCharacterEnabled(run.narrative, role.id),
        ...(!record ? { initialState: run.narrative.eventFlow?.characterProfiles?.[role.id]?.initialState } : {}) } : {}),
      writableFields: role.kind === "character" ? ["condition", "relationship", ...characterStateFields, "retired"]
        : role.kind === "location" ? ["condition", "temporaryCondition", "current", "retired"] : role.kind === "item" ? ["itemState", "retired"] : ["mastery", "retired"],
      currentState: currentState(run.narrative, role) };
  });
}

/** Reference endpoints have a different scope from objects writable in this batch. */
export function eventAssetLocationReferences(run: InternalRunState, batch: Batch) {
  const candidates = new Set(eventAssetCandidates(run, batch).map(candidate => candidate.id));
  return run.storyPackSnapshot!.eventFlow!.roles.filter(role => role.kind === "location" &&
    (assetRecord(run.narrative, role) || candidates.has(role.id))).map(role => ({
      roleId: role.id, name: assetRecord(run.narrative, role)?.name ?? run.narrative.eventFlow?.bindings[role.id] ?? role.name,
      registered: Boolean(assetRecord(run.narrative, role))
    }));
}

/** Validation and publication are atomic, including bindings and current location. */
export function applyEventAssetChanges(run: InternalRunState, batch: Batch, raw: unknown): boolean {
  const { introductions, updates } = eventAssetChangesSchema.parse(raw);
  const candidates = eventAssetCandidates(run, batch);
  const locationReferences = eventAssetLocationReferences(run, batch);
  if (updates.filter((update) => update.current === true).length > 1) throw new Error("event_asset_current_location_ambiguous");
  const introduced = new Set(introductions.map((entry) => entry.roleId));
  if (introduced.size !== introductions.length || new Set(updates.map((entry) => entry.roleId)).size !== updates.length) throw new Error("event_asset_duplicate_operation");
  const unregistered = updates.filter(update => {
    const candidate = candidates.find(entry => entry.id === update.roleId);
    return candidate && (!candidate.registered || run.narrative.version >= 24 && candidate.kind === "character" && !candidate.enabled) && !introduced.has(update.roleId);
  }).map(update => update.roleId);
  if (unregistered.length) throw new Error("event_asset_not_registered: use introductions for " + unregistered.join(","));
  for (const update of [...introductions, ...updates]) {
    const candidate = candidates.find((entry) => entry.id === update.roleId);
    if (!candidate) throw new Error("event_asset_scope_invalid");
    // Bound names come from the immutable card; prose may use a shortened form.
    // The role ID carries identity, so an alternate supplied name cannot rename it.
    if (!candidate.name && !("name" in update && update.name)) throw new Error("event_asset_name_missing: " + update.roleId);
    const permitted = candidate.writableFields;
    if (Object.keys(update).some((key) => !["roleId", "name", "retired", ...permitted].includes(key))) throw new Error("event_asset_field_invalid");
    if ("condition" in update && update.condition && !(candidate.kind === "character" ? characterStates : locationStates).some((state) => state === update.condition)) throw new Error("event_asset_state_invalid");
    if ("locationRoleId" in update && update.locationRoleId && !locationReferences.some(location => location.roleId === update.locationRoleId && (location.registered || introduced.has(location.roleId)))) throw new Error("event_asset_location_reference_invalid");
  }
  const draft = structuredClone(run.narrative);
  const before = JSON.stringify(draft);
  const age = batch.rounds.at(-1)!.age;
  draft.assets ??= { locations: [], abilities: [] };
  const newCurrent = updates.find((update) => update.current === true);
  const finalCurrentId = newCurrent ? `event-asset:${newCurrent.roleId}`
    : updates.some((update) => update.current === false && `event-asset:${update.roleId}` === draft.assets!.currentLocationId) ? undefined : draft.assets.currentLocationId;
  for (const update of [...introductions, ...updates] as Array<EventAssetChanges["updates"][number] & { name?: string }>) {
    const candidate = candidates.find((entry) => entry.id === update.roleId)!;
    const id = `event-asset:${update.roleId}`, name = candidate.name ?? update.name!;
    const assign = (target: object, key: string, next: unknown) => {
      if (next === null) delete (target as Record<string, unknown>)[key];
      else if (next !== undefined && JSON.stringify((target as Record<string, unknown>)[key]) !== JSON.stringify(next)) Object.assign(target, { [key]: next });
    };
    // Existing names are immutable. New ones become the same binding used by future cards.
    draft.eventFlow ??= { actId: draft.actRuntime?.actId ?? "", eventIndex: 0, bindings: {}, completed: [], completedFlows: [] };
    draft.eventFlow.bindings[update.roleId] = name;
    if (candidate.kind === "character") {
      let record = draft.dynamicCharacters.find((entry) => entry.id === id);
      if (!record) { record = { id, name, description: candidate.identity, relatedFactIds: [], relatedRouteIds: [],
        importance: "recurring", status: "active", introducedAge: age, lastSeenAge: age };
        applyCharacterDefaults(record, draft.eventFlow.characterProfiles?.[update.roleId]?.initialState);
        draft.dynamicCharacters.push(record); }
      const profiles = draft.eventFlow.characterProfiles ??= {};
      (profiles[update.roleId] ??= { enabled: false }).enabled = true;
      const previous = JSON.stringify(record);
      assign(record, "condition", update.condition);
      for (const field of characterStateFields) assign(record, field, update[field]);
      if (update.condition !== undefined) record.status = update.condition === "死亡" || update.condition === "离场" ? "gone" : "active";
      if (update.relationship !== undefined && record.relationship?.summary !== update.relationship) record.relationship = {
        summary: update.relationship, relatedFactIds: [], lastChangedAge: age };
      assign(record, "retired", update.retired);
      if (previous !== JSON.stringify(record)) record.lastSeenAge = age;
    } else if (candidate.kind === "location") {
      let record = draft.assets.locations.find((entry) => entry.id === id);
      if (!record) { record = { id, name, description: candidate.identity, introduced: { age }, lastSeen: { age } }; draft.assets.locations.push(record); }
      const previous = JSON.stringify(record);
      if (update.condition !== undefined) record.features = [{ id: "condition", name: "现状", state: update.condition }];
      assign(record, "temporaryCondition", update.temporaryCondition);
      assign(record, "retired", id === finalCurrentId ? false : update.retired);
      if (update.current === true) draft.assets.currentLocationId = id;
      if (update.current === false && draft.assets.currentLocationId === id) draft.assets.currentLocationId = undefined;
      if (previous !== JSON.stringify(record)) record.lastSeen = { age };
    } else {
      let record = draft.assets.abilities.find((entry) => entry.id === id);
      if (!record) { record = { id, name, description: candidate.identity, introduced: { age }, updated: { age } }; draft.assets.abilities.push(record); }
      const previous = JSON.stringify(record);
      assign(record, "mastery", candidate.kind === "item" ? update.itemState : update.mastery); assign(record, "retired", update.retired);
      if (previous !== JSON.stringify(record)) record.updated = { age };
    }
  }
  const changed = before !== JSON.stringify(draft);
  run.narrative = draft;
  return changed;
}

export const eventAssetTool = () => ({ type: "function", function: {
  name: "sync_event_assets", description: "提交预设资产状态差量。",
  parameters: { type: "object", additionalProperties: false, required: ["introductions", "updates"], properties: {
    introductions: { type: "array", description: "本批实际出现且尚未登记的候选，或尚未启用的人物。人物在此登记后启用并承接初值。尚未登场的身份不提交。无新增填 []。", items: {
      type: "object", additionalProperties: false, required: ["roleId"], properties: {
        roleId: { type: "string" }, name: { type: "string", description: "仅候选没有名称时填写实际名称。" }
      }
    } },
    updates: { type: "array", description: "仅已登记且已启用或本批 introductions 中对象的变化字段；字段限对应候选的 writableFields。同一对象一次；无变化填 []；未变或不明字段省略，可清除文本字段用 null 删除原值。", items: { type: "object", additionalProperties: false, required: ["roleId"], properties: {
      roleId: { type: "string", description: "当前候选中的预设身份。" },
      condition: { type: "string", enum: [...characterStates, ...locationStates], description: "人物使用健在/负伤/被俘/死亡/离场；地点使用可用/受威胁/交战/受损/失守/荒废。" },
      relationship: { type: "string", enum: relationships, description: "人物与主角的当前关系。" },
      role: { type: ["string", "null"], description: "人物当前持续职责。正文须明确已任职、接受分工或形成持续承担，单次帮忙和临时动作留在正文。" },
      goal: { type: ["string", "null"], description: "正文明确成立、此后仍在追求的个人目标。" },
      forces: { type: ["string", "null"], description: "正文表明确已获得、失去或能持续调用的力量、资源与本领。一次表现或接下差事本身只说明当时的行动或分工。" },
      relationships: { type: ["string", "null"], description: "人物与其他人或组织的当前关系；与对主角的 relationship 分开。" },
      livelihood: { type: ["string", "null"], description: "正文写明人物靠什么维生，并且这种生活来源已经改变时更新。受托做事本身不说明收入来源发生变化。" },
      locationRoleId: { type: ["string", "null"], description: "人物所在地点的预设 roleId，须已登记或本批登记。" },
      temporaryCondition: { type: ["string", "null"], description: "人物或地点当前有效的临时条件。" },
      mastery: { type: "string", enum: masteryStates, description: "本领的当前掌握程度。" },
      itemState: { type: "string", enum: itemStates, description: "道具的当前状况。" },
      current: { type: "boolean", description: "地点是否为本批结束时的所在地。" },
      retired: { type: "boolean", description: "对象是否已无持续作用而退出展示。" }
    } } }
  } }
} });
