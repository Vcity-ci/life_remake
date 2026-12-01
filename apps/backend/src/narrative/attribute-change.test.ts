import assert from "node:assert/strict";
import test from "node:test";
import OpenAI from "openai";
import { createDefaultGameplayTuning, statMeanings, type BackgroundCard, type NarrativeAttributeEffect, type Stats } from "@reroll/shared";
import { createRun, dynamicBackgroundAttributePolicy, dynamicSceneAttributePolicy, advanceWithDynamicNarrativeScene, settleNarrativeInterval } from "../engine.js";
import { generateDynamicNarrativeScene, settleDynamicNarrativeScene, renderDirectedDecisionNarrative, type DynamicNarrativeSceneInput, type NarrativeContext } from "../ai.js";
import { loadNarrativeWorldDefinition } from "../content.js";
import { loadNarrativeStoryPack } from "./legacy-story-fixture.js";
import { resolveNarrativeExperience } from "../narrative-experience.js";
import { ensureNarrativeActRuntime, buildNarrativePromptPlan } from "../narrative.js";
import { attributeChangePolicy, validAttributeChange, type NarrativeAttributeChange } from "./attribute-change.js";

const world = { id: "ancient", name: "古代", intro: "西洲", milestoneAges: [], endAgeRange: { min: 100, max: 100 }, yearlyEventHints: [] };
const difficulty = { id: "test", name: "测试", description: "测试", yearlyVolatility: 0, growthBias: 0, riskRewardMultiplier: 1, failurePenaltyMultiplier: 1 };
async function fixture() {
  const base = (await loadNarrativeWorldDefinition("ancient"))!, pack = (await loadNarrativeStoryPack(base, "ancient.sovereign-rise"))!;
  const definition = resolveNarrativeExperience(base, pack), tuning = createDefaultGameplayTuning(); tuning.bootstrap.selectedCardMin = 0;
  const card = { id: "qualities", name: "相处有方", description: "你待人温和，乐于与人相处。", modifiers: {}, tags: [], rarity: "common",
    narrative: { bias: "行事必先记账", affinities: ["逐人点名"], riskTone: "每次收益都有代价" } } as BackgroundCard;
  const run = createRun({ world, difficulty, cards: [card], tuning, narrativeEnabled: true, storyPack: pack }, {
    clientId: "attribute-intent", worldId: world.id, difficultyId: difficulty.id, storyPackId: pack.id, personaPrompt: "愿意改变乱世的人",
    talentPointTotal: 25, stats: { intelligence: 5, charisma: 5, family: 5, fortune: 5, physique: 5 }, selectedCardIds: [card.id]
  });
  run.age = 20; run.narrative.version = 24; run.narrative = ensureNarrativeActRuntime(run.narrative, definition, run.age);
  const input: DynamicNarrativeSceneInput = { act: definition.mainlineActs![0], presentation: "scene", allowedTurnKinds: ["scene"],
    sceneAge: run.age, backgroundAgeRange: { fromAge: 20, toAge: 20 }, socialForces: [], knownCharacters: [],
    attributePolicy: dynamicSceneAttributePolicy(), backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run),
    flowEvent: { flowId: "base-established", eventIndex: 1, kind: "scene", situation: "渡船漏水，乡民在岸边等待。", actions: "主角同船户修船并照应过渡者。", result: "渡口开始经营。" } };
  return { run, definition, input };
}

const response = (path: string, name: string, args: unknown) => path === "/responses"
  ? { output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: "intent" }] }
  : { choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "intent", type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] };

for (const apiPath of ["/chat/completions", "/responses"] as const) test("正文选择、独立结算、正式入账：" + apiPath, async t => {
  for (const scenario of ["story-up", "story-down", "group-life", "daily-flat", "daily-down", "aftermath", "unfocused-life"] as const) await t.test(scenario, async t => {
    const { run, definition, input } = await fixture();
    const story = scenario.startsWith("story") || scenario === "group-life" || scenario === "aftermath";
    if (!scenario.startsWith("story") && scenario !== "group-life") {
      input.presentation = "summary"; input.allowedTurnKinds = ["background"]; input.flowEvent = undefined;
      input.lifeGrowthStat = "family"; input.lifeGrowthAction = "种植作物";
      if (scenario === "aftermath" || scenario === "unfocused-life") input.preparation = { mode: "life_interval", lifePurpose: "aftermath", deficits: [],
        ...(scenario === "aftermath" ? { aftermathFocus: { text: "初到新防区，走访驻地。", throughAge: 22, continuing: false } } : {}) };
    }
    if (scenario === "group-life") input.flowEvent!.kind = "life";
    const change: NarrativeAttributeChange | null = scenario === "daily-flat" || scenario === "unfocused-life" ? null :
      { stat: "family", direction: scenario.endsWith("down") ? "down" : "up" };
    const effects: NarrativeAttributeEffect[] = change ? [{ ...change, band: "light" }] : [];
    const captures: any[] = [], before = structuredClone(run.stats);
    const respond = async (payload: any) => {
      captures.push(structuredClone(payload)); const tool = payload.tools[0].function ?? payload.tools[0];
      const text = JSON.stringify(payload.messages ?? payload.input);
      assert.doesNotMatch(text, /行事必先记账|逐人点名|每次收益都有代价|你的天赋与行事特点/);
      if (tool.name.startsWith("render_")) {
        assert.equal(text.split("相处有方：你待人温和，乐于与人相处。").length - 1, 1);
        for (const meaning of Object.values(statMeanings)) assert.equal(text.split(meaning).length - 1, 1);
      } else {
        assert.doesNotMatch(text, /相处有方|你待人温和，乐于与人相处/);
        assert.equal(text.split(statMeanings.family).length - 1, 1);
      }
      return response(apiPath, tool.name, tool.name.startsWith("render_")
        ? { attributeChange: change, narrative: change?.direction === "down" ? "你用自己的积蓄买木料修船，家中余钱因此少了。" : change ? "你同船户把船修好，省下了原本要付的修船钱。" : "你在田里照常除草，平淡地过了这一年。", nextClock: "hold" }
        : { effects });
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    const ctx: NarrativeContext = { apiKey: "mock-only", promptPack: {}, providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid",
      model: "intent-test", apiPath, temperature: .7, maxTokens: 2000, timeoutMs: 1000 },
      narrativePlan: buildNarrativePromptPlan(run, definition, null, input.presentation === "summary" ? "background" : "rendering") };
    const prose = await generateDynamicNarrativeScene(run, world, input, ctx);
    assert.deepEqual(prose.attributeChange, change); assert.deepEqual(run.stats, before);
    assert.equal(prose.attributeEffects, undefined); assert.equal(prose.backgroundAttributeEffects, undefined);
    const settled = await settleDynamicNarrativeScene(run, world, input, JSON.parse(JSON.stringify(prose)), ctx);
    assert.equal(captures.length, 2); assert.deepEqual(run.stats, before);
    const writer = captures[0], extractor = captures[1];
    const system = writer.instructions ?? writer.messages[0].content;
    assert.equal(system.includes("把这项变化作为组织故事的依据"), story);
    assert.doesNotMatch(JSON.stringify(writer), /正向成长由引擎按幅度换算|提交[0-9]-[0-9]项|属性工具规则/);
    const schema = (writer.tools[0].function ?? writer.tools[0]).parameters;
    assert.ok(schema.required.includes("attributeChange"));
    assert.ok(!schema.properties.effects);
    assert.ok(!JSON.stringify(schema.properties.attributeChange).includes("band"));
    const body = JSON.stringify(extractor.input ?? extractor.messages);
    assert.ok(body.includes(settled.narrative)); assert.ok(body.includes("本次正文确定的属性变化"));
    assert.deepEqual(input.presentation === "summary" ? settled.backgroundAttributeEffects : settled.attributeEffects, effects);
    if (input.presentation !== "summary") {
      advanceWithDynamicNarrativeScene(run, world, definition, { ...settled, sceneAge: run.age, attributeOutcome: { effects }, attributePolicy: dynamicSceneAttributePolicy() });
      assert.equal(run.stats.family, before.family + (change!.direction === "up" ? 1 : -1));
    }
  });
});

for (const apiPath of ["/chat/completions", "/responses"] as const) test("待选、结果和固定收益不承担属性叙事：" + apiPath, async t => {
  const { run, definition, input } = await fixture(), captures: any[] = [];
  const respond = async (payload: any) => {
    captures.push(structuredClone(payload));
    const text = JSON.stringify(payload.messages ?? payload.input);
    assert.equal(text.split("相处有方：你待人温和，乐于与人相处。").length - 1, 1);
    assert.doesNotMatch(text, /行事必先记账|逐人点名|每次收益都有代价|你的天赋与行事特点/);
    for (const meaning of Object.values(statMeanings)) assert.equal(text.split(meaning).length - 1, 1);
    const tool = payload.tools[0].function ?? payload.tools[0];
    assert.equal(tool.parameters.properties.attributeChange, undefined);
    assert.doesNotMatch(payload.instructions ?? payload.messages[0].content, /把这项变化作为组织故事的依据|选择一项将增加/);
    return response(apiPath, tool.name, { narrative: "你听完眼前的条件，准备作出决定。", nextClock: "hold" });
  };
  if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
  else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
  const ctx: NarrativeContext = { apiKey: "mock-only", promptPack: {}, providerConfig: { provider: "openai-compatible",
    baseUrl: "https://example.invalid", model: "test", apiPath, temperature: .7, maxTokens: 2000, timeoutMs: 1000 },
    narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering") };
  for (const kind of ["choice", "decision"] as const) {
    input.flowEvent = { ...input.flowEvent!, kind, question: "怎样渡河？", stakes: "队伍能否渡河。",
      options: [{ id: "safe", label: "稳妥渡河", action: "依次摆渡" }, { id: "risky", label: "抢渡", action: "乘夜过河" }] };
    const result = await generateDynamicNarrativeScene(run, world, input, ctx);
    assert.equal(result.attributeChange, undefined); assert.ok(result.createsDecision);
  }
  await renderDirectedDecisionNarrative(run, world, { decision: "safe", label: "稳妥渡河", description: "依次摆渡", eventResult: "队伍渡河成功。" }, ctx);
  input.flowEvent = { ...input.flowEvent!, kind: "life", attributeRewards: { intelligence: 20 } };
  const fixed = await generateDynamicNarrativeScene(run, world, input, ctx);
  assert.equal(fixed.attributeChange, undefined); assert.equal(captures.length, 4);
});

for (const apiPath of ["/chat/completions", "/responses"] as const) test("结算选错属性只纠正结算，不重写正文：" + apiPath, async t => {
  const { run, definition, input } = await fixture(); const captures: any[] = [];
  let extracts = 0;
  const respond = async (payload: any) => {
    captures.push(structuredClone(payload)); const tool = payload.tools[0].function ?? payload.tools[0];
    const args = tool.name.startsWith("render_")
      ? { attributeChange: { stat: "family", direction: "down" }, narrative: "你拿出积蓄修船，家中余钱少了。", nextClock: "hold" }
      : { effects: [{ stat: ++extracts === 1 ? "intelligence" : "family", direction: "down", band: "light" }] };
    assert.equal(run.stats.family, 5); assert.equal(run.history.length, 0);
    return response(apiPath, tool.name, args);
  };
  if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
  else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
  const ctx: NarrativeContext = { apiKey: "mock-only", promptPack: {}, providerConfig: { provider: "openai-compatible",
    baseUrl: "https://example.invalid", model: "test", apiPath, temperature: .7, maxTokens: 2000, timeoutMs: 1000 },
    narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering") };
  const prose = await generateDynamicNarrativeScene(run, world, input, ctx);
  const settled = await settleDynamicNarrativeScene(run, world, input, prose, ctx);
  assert.equal(captures.length, 3); assert.equal(settled.narrative, prose.narrative);
  assert.deepEqual(settled.attributeEffects, [{ stat: "family", direction: "down", band: "light" }]);
  assert.match(JSON.stringify(captures[2]), /stat_not_allowed/);
  assert.deepEqual(captures[1].tools, captures[2].tools);
});

test("变化意向没有幅度；结算不得改变属性或方向", () => {
  assert.equal(validAttributeChange(null, false), true); assert.equal(validAttributeChange(null, true), false);
  assert.equal(validAttributeChange({ stat: "family", direction: "up", band: "light" }, true), false);
  assert.equal(validAttributeChange({ stat: "family", direction: "down" }, true, "physique"), false);
  const policy = attributeChangePolicy(dynamicSceneAttributePolicy(), { stat: "physique", direction: "down" });
  assert.deepEqual(policy.allowedStats, ["physique"]); assert.deepEqual(policy.allowedDirections, ["down"]);
  assert.equal(policy.maxEffects, 1); assert.equal(policy.minEffects, 1);
});

test("多年日常逐年累计，后日谈同一经历只入账一次并显示实际上下限", async () => {
  for (const purpose of ["daily", "aftermath"] as const) {
    const { run } = await fixture(); const years = [21, 22, 23]; run.age = 23; run.stats.family = 10;
    run.history = years.map(age => ({ age, title: "生活", summary: "", statChanges: {}, tags: [] }));
    assert.ok(settleNarrativeInterval(run, world, years, [{ stat: "family", direction: "down", band: "light" }], purpose));
    assert.equal(run.stats.family, purpose === "daily" ? 7 : 9);
    assert.deepEqual(run.history.map(event => event.statChanges.family ?? 0), purpose === "daily" ? [-1,-1,-1] : [0,0,-1]);
  }
  for (const [stat, value, direction] of [["family", -30, "down"], ["intelligence", 100, "up"]] as const) {
    const { run } = await fixture(); run.stats[stat] = value; run.history = [{ age: 20, title: "生活", summary: "", statChanges: {}, tags: [] }];
    assert.ok(settleNarrativeInterval(run, world, [20], [{ stat, direction, band: "light" }], "daily"));
    assert.equal(run.stats[stat], value); assert.equal(run.history[0].statChanges[stat], 0);
  }
});
