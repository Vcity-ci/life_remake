import assert from "node:assert/strict";
import test from "node:test";
import OpenAI from "openai";
import { createDefaultGameplayTuning, statMeanings, type BackgroundCard } from "@reroll/shared";
import { createRun, appendPublicTurnRecord } from "../engine.js";
import { loadNarrativeWorldDefinition } from "../content.js";
import { loadNarrativeStoryPack } from "./legacy-story-fixture.js";
import { resolveNarrativeExperience } from "../narrative-experience.js";
import { buildNarrativePromptPlan, ensureNarrativeActRuntime, ensureNarrativeRunState } from "../narrative.js";
import { generateNarrativeOrigin, generateNarrativeActWorldCard, type NarrativeContext } from "../ai.js";
import { eventActPreparationScope, prepareActRequest, applyActPreparationResult } from "./act-preparation.js";
import { parseEventActPreparation } from "./act-outline.js";
import { eventHostingFixture } from "./hosting-fixture.js";
import { stageNarrativeAssetRound } from "./asset-buffer.js";
import { commitNarrativeMemory } from "../narrative-memory.js";
import { commitNarrativeEpisode } from "./commit.js";
import { prepareNarrativeOutcomeRequest } from "../ai.js";

const world = { id: "ancient", name: "古代", intro: "地方", milestoneAges: [], endAgeRange: { min: 90, max: 90 }, yearlyEventHints: [] };
const difficulty = { id: "test", name: "测试", description: "测试", yearlyVolatility: 0, growthBias: 0, riskRewardMultiplier: 1, failurePenaltyMultiplier: 1 };
const birth = "你出生在白沙村，父亲陆昭与母亲照看着你。你哭声洪亮，攥住父亲的手指便不松开，陌生人俯身时也会朝他笑。";
async function fixture(route = "ancient.sovereign-rise") {
  const base = (await loadNarrativeWorldDefinition("ancient"))!, pack = (await loadNarrativeStoryPack(base, route))!;
  const definition = resolveNarrativeExperience(base, pack);
  const card = { id: "birth-talent", name: "从容", description: "对陌生声音反应平静", modifiers: { fortune: 2 }, rarity: "common", tags: [],
    narrative: { bias: "出生也先核对账册", affinities: ["固定点名"], riskTone: "必须偿还人情" } } as BackgroundCard;
  const run = createRun({ world, difficulty, cards: [card], tuning: createDefaultGameplayTuning(), narrativeEnabled: true, storyPack: pack }, {
    clientId: "birth", worldId: "ancient", storyPackId: route, difficultyId: "test", personaPrompt: "珍惜同伴的直率孩子",
    talentPointTotal: 25, stats: { intelligence: 4, charisma: 4, family: 3, fortune: 4, physique: 10 }, selectedCardIds: [card.id]
  });
  run.narrative.version = 24;
  run.narrative = ensureNarrativeActRuntime(run.narrative, definition, 0);
  const act = definition.mainlineActs![0];
  return { run, definition, act, pack };
}
function commitBirth(run: Awaited<ReturnType<typeof fixture>>["run"]) {
  run.narrative.opening = { status: "ready" };
  stageNarrativeAssetRound(run, { sourceEventId: "origin", source: "origin", age: 0, subject: "身世", narrative: birth }, {}, { age: 0 });
  commitNarrativeMemory(run.narrative, { id: "memory:origin", age: 0, factionIds: [], characterIds: [], factIds: [], text: birth });
  const episode = commitNarrativeEpisode(run, { callId: "birth", sourceEventId: "origin", turnKind: "origin", age: 0 });
  const record = appendPublicTurnRecord(run, { entryId: "origin", kind: "origin", age: 0, ageStage: { label: "幼年" }, narrative: birth, statChanges: {} });
  episode.turnId = record.turnId;
}
function preparation(run: Awaited<ReturnType<typeof fixture>>["run"]) {
  const scope = eventActPreparationScope(run, run.narrative.actRuntime!.actId);
  const names: Record<string, string> = { home: "白沙村", father: "陆昭", mother: "母亲" };
  const raw = { ...eventHostingFixture(scope.roles),
    flowBindings: scope.namingRoleIds.map(roleId => ({ roleId, name: names[roleId] ?? "预设" + roleId })),
    characterInitialStates: scope.initialCharacterIds.map(roleId => ({ roleId, ...(roleId === "father" ? { role: "父亲", locationRoleId: "home" } : {}) })),
    introductions: ["home", "father", "mother"].map(roleId => ({ roleId })) };
  return { raw, result: parseEventActPreparation(raw, run.narrative.actRuntime!.actId, { objective: "本幕目标", closureMeaning: "阶段成立" }) };
}

for (const apiPath of ["/chat/completions", "/responses"] as const) test("身世纯正文与幕初登记实际交接：" + apiPath, async t => {
  for (const route of ["ancient.sovereign-rise", "ancient.frontier-commander"]) await t.test(route, async t => {
    const { run, definition, act } = await fixture(route);
    let calls = 0;
    const respond = async (payload: any) => {
      calls++;
      const tool = payload.tools[0].function ?? payload.tools[0];
      const text = [payload.instructions ?? "", JSON.stringify(payload.messages ?? payload.input)].join("\n");
      assert.equal(text.split("从容：对陌生声音反应平静").length - 1, 1);
      assert.match(text, /天赋资质/);
      assert.doesNotMatch(text, /出生也先核对账册|固定点名|必须偿还人情|你的天赋与行事特点/);
      for (const meaning of Object.values(statMeanings)) assert.equal(text.split(meaning).length - 1, 1);
      let args: unknown;
      if (tool.name === "render_origin") {
        assert.deepEqual(Object.keys(tool.parameters.properties), ["narrative"]);
        assert.deepEqual(tool.parameters.required, ["narrative"]);
        assert.equal(text.split(run.personaPrompt).length - 1, 1);
        assert.match(text, /以主角为中心/);
        assert.match(text, /智力=4；魅力=4；家境=3；气运=6；体魄=10/);
        assert.match(text, /出生资质与条件/);
        assert.doesNotMatch(text, /originBindings|身世预设身份|可用阵营|力量结构：|给出一件相关实物|用于把握人物来处与生活条件/);
        args = { narrative: birth };
      } else {
        assert.equal(tool.name, "plan_act_world_card");
        assert.match(text, /出生登记候选/);
        assert.ok(text.includes(birth));
        args = preparation(run).raw;
      }
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "birth" }] }
        : { choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "birth", type: "function", function: { name: tool.name, arguments: JSON.stringify(args) } }] } }] };
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    const ctx: NarrativeContext = { apiKey: "mock-only", promptPack: {}, providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid", model: "birth", apiPath, temperature: .7, maxTokens: 2000, timeoutMs: 1000 },
      narrativePlan: buildNarrativePromptPlan(run, definition, null, "origin")! };
    assert.deepEqual(await generateNarrativeOrigin(run, world, ctx), { narrative: birth });
    commitBirth(run);
    assert.equal(run.narrative.dynamicCharacters.length, 0);
    const requestId = prepareActRequest(run)!;
    const result = await generateNarrativeActWorldCard(run, world, { callId: "card", source: "scene", worldId: "ancient", currentAge: 0,
      backgroundAgeRange: { fromAge: 1, toAge: 1 }, act, capabilities: ["scene"], clock: run.narrative.sceneClock },
    { ...ctx, narrativePlan: buildNarrativePromptPlan(run, definition, null, "planning")! });
    run.age = 2; run.stats.physique++;
    assert.equal(applyActPreparationResult(run, act.id, requestId, result), true);
    assert.equal(run.age, 2); assert.equal(run.stats.physique, 11);
    assert.equal(run.narrative.eventFlow!.bindings.father, "陆昭");
    assert.equal(run.narrative.dynamicCharacters.length, 2);
    assert.ok(run.narrative.dynamicCharacters.every(person => person.introducedAge === 0 && person.lastSeenAge === 0));
    assert.equal(run.narrative.assets!.locations[0].introduced.age, 0);
    assert.equal(run.narrative.assets!.abilities.length, 0);
    assert.equal(run.narrative.eventFlow!.characterProfiles!.father.enabled, true);
    assert.ok(Object.entries(run.narrative.eventFlow!.characterProfiles!).filter(([id]) => !["father", "mother"].includes(id)).every(([, profile]) => !profile.enabled));
    const saved = structuredClone(run.narrative);
    assert.equal(applyActPreparationResult(run, act.id, requestId, result), false);
    run.narrative = ensureNarrativeRunState(JSON.parse(JSON.stringify(saved)), true, 2);
    assert.deepEqual(run.narrative.eventFlow!.characterProfiles, saved.eventFlow!.characterProfiles);
    assert.equal(calls, 2);
  });
});

test("出生登记空集合、非法范围、失败恢复与过期提交", async () => {
  const { run, pack } = await fixture(); commitBirth(run);
  const { result } = preparation(run), actId = run.narrative.actRuntime!.actId, requestId = prepareActRequest(run)!;
  for (const introductions of [[{ roleId: "missing" }], [{ roleId: "father" }, { roleId: "father" }]]) {
    const before = structuredClone(run.narrative);
    assert.throws(() => applyActPreparationResult(run, actId, requestId, { ...result, introductions }), /event_origin_introductions_invalid/);
    assert.deepEqual(run.narrative, before);
  }
  applyActPreparationResult(run, actId, requestId);
  assert.equal(run.narrative.dynamicCharacters.length, 0);
  assert.equal(run.narrative.eventFlow, undefined);
  run.narrative = ensureNarrativeRunState(JSON.parse(JSON.stringify(run.narrative)), true, 0);
  const retryId = prepareActRequest(run, true)!;
  assert.notEqual(retryId, requestId);
  assert.equal(applyActPreparationResult(run, actId, requestId, result), false);
  assert.equal(applyActPreparationResult(run, actId, retryId, { ...result, introductions: [] }), true);
  assert.equal(run.narrative.dynamicCharacters.length, 0);
  assert.equal(run.turnRecords.filter(record => record.kind === "origin").length, 1);
  run.narrative.actRuntime = { ...run.narrative.actRuntime!, actId: pack.acts[1].id, outline: undefined,
    preparation: { requestId: "next-act", status: "pending", bufferedTurns: 0 } };
  assert.deepEqual(eventActPreparationScope(run, pack.acts[1].id).originRoleIds, []);
  const next = preparation(run).result;
  assert.throws(() => applyActPreparationResult(run, pack.acts[1].id, "next-act", next), /event_origin_introductions_invalid/);
});

for (const apiPath of ["/chat/completions", "/responses"] as const) test("本幕作者场景替代历史，首幕只保留出生：" + apiPath, async t => {
  for (const route of ["ancient.sovereign-rise", "ancient.frontier-commander", "ancient.jianghu-master"]) await t.test(route, async t => {
    const { run, definition, pack } = await fixture(route);
    commitBirth(run);
    const recent = "缓冲期间实际发生的幼年生活，只供幕内历史";
    commitNarrativeMemory(run.narrative, { id: "memory:buffer", age: 2, factionIds: [], characterIds: [], factIds: [], text: recent });
    const episode = commitNarrativeEpisode(run, { callId: "buffer", sourceEventId: "buffer", turnKind: "background", age: 2 });
    episode.turnId = appendPublicTurnRecord(run, { entryId: "buffer", kind: "passage", age: 2,
      ageStage: { label: "幼年" }, narrative: recent, statChanges: {} }).turnId;
    run.narrative.memoryDigests.push({ id: "old-summary", scope: "run", format: "effective_facts", summary: "前幕总结出的通用办事方法",
      revision: 1, throughEpisodeId: "memory:origin", coveredEpisodeIds: [], throughAge: 1,
      activeFactIds: [], historicalFactIds: [], characterIds: [], updatedAt: 1 });
    run.narrative.eventFlow = { actId: pack.acts[0].id, eventIndex: 0, bindings: { father: "陆昭", home: "白沙村" },
      completed: [], completedFlows: [], characterProfiles: { father: { enabled: true,
        initialState: { goal: "前幕人物旧目标", livelihood: "前幕人物旧生计" } } } };
    let calls = 0;
    const respond = async (payload: any) => {
      calls++;
      const scope = eventActPreparationScope(run, run.narrative.actRuntime!.actId);
      const serialized = JSON.stringify(payload);
      for (const excluded of [recent, "前幕总结出的通用办事方法", "前幕人物旧目标", "前幕人物旧生计"]) {
        assert.ok(!serialized.includes(excluded), excluded);
      }
      const first = run.narrative.actRuntime!.actId === pack.acts[0].id;
      assert.equal(serialized.split(birth).length - 1, first ? 1 : 0);
      for (const name of Object.values(scope.existingBindings)) assert.ok(serialized.includes(name), "保留已成立名称");
      assert.ok(serialized.includes(JSON.stringify(scope.eventGroups).replaceAll('"', '\\"')), "传输当前幕完整投影");
      const tool = payload.tools[0].function ?? payload.tools[0];
      const args = { ...eventHostingFixture(scope.roles),
        flowBindings: scope.namingRoleIds.map(roleId => ({ roleId, name: "实名" + roleId })),
        characterInitialStates: scope.initialCharacterIds.map(roleId => ({ roleId })), introductions: [] };
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "act" }] }
        : { choices: [{ finish_reason: "tool_calls", message: { content: null,
          tool_calls: [{ id: "act", type: "function", function: { name: tool.name, arguments: JSON.stringify(args) } }] } }] };
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    for (const act of definition.mainlineActs!) {
      run.narrative.actRuntime = { ...run.narrative.actRuntime!, actId: act.id, outline: undefined };
      const scope = eventActPreparationScope(run, act.id);
      const groups = pack.eventFlow!.groups.filter(group => group.actIds.includes(act.id));
      assert.deepEqual(scope.eventGroups, groups.map(group => ({ id: group.id, label: group.label, entry: group.entry,
        events: group.events.map(event => ({ id: event.id, kind: event.kind, entry: event.entry, situation: event.situation,
          ...(event.actions !== undefined ? { actions: event.actions } : {}) })) })));
      for (const group of scope.eventGroups) for (const event of group.events) {
        assert.ok(Object.keys(event).every(key => ["id", "kind", "entry", "situation", "actions"].includes(key)));
      }
      assert.ok(!scope.initialCharacterIds.includes("father"), "跨幕不重置已有初值");
      const plan = buildNarrativePromptPlan(run, definition, null, "planning")!;
      assert.equal(plan.storyHistory, undefined);
      const ctx: NarrativeContext = { apiKey: "mock-only", promptPack: {}, narrativePlan: plan,
        providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid", model: "act", apiPath,
          temperature: .7, maxTokens: 2000, timeoutMs: 1000 } };
      const result = await generateNarrativeActWorldCard(run, world, { callId: "card", source: "scene", worldId: "ancient",
        currentAge: 2, backgroundAgeRange: { fromAge: 3, toAge: 3 }, act, capabilities: ["scene"], clock: run.narrative.sceneClock }, ctx);
      run.narrative.actRuntime.outline = "outline" in result ? result.outline : result;
      for (const task of ["planning", "rendering", "decision", "background"] as const) {
        const downstream = prepareNarrativeOutcomeRequest(run, world, { ...ctx, narrativePlan: buildNarrativePromptPlan(run, definition, null, task)! },
          [{ type: "function", function: { name: "verify_material", parameters: { type: "object", properties: {} } } }],
          "本次任务", { task, ...(task === "planning" ? { planningPurpose: "continuation" as const } : {}) });
        const text = JSON.stringify(downstream.history);
        assert.ok(text.includes(recent), task + " 保留实际正文");
        assert.ok(text.includes("前幕总结出的通用办事方法"), task + " 保留唯一摘要入口");
      }
    }
    assert.equal(calls, pack.acts.length);
  });
});
