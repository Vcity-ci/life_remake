import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { createDefaultGameplayTuning, statMeanings, type BackgroundCard, type StatKey } from "@reroll/shared";
import { mergeBuiltinCardCatalog, loadNarrativeWorldDefinition } from "../content.js";
import { loadNarrativeStoryPack } from "./legacy-story-fixture.js";
import { createRun, approveNarrativeAttributeOutcome } from "../engine.js";
import { resolveNarrativeExperience } from "../narrative-experience.js";
import { buildNarrativePromptPlan } from "../narrative.js";
import { prepareNarrativeOutcomeRequest } from "../ai.js";
import type { NarrativeTask } from "../narrative-prompts.js";

const cards: BackgroundCard[] = JSON.parse(await fs.readFile(new URL("../../../../data/cards.json", import.meta.url), "utf8"));
const world = { id: "ancient", name: "古代", intro: "西洲", milestoneAges: [], endAgeRange: { min: 90, max: 90 }, yearlyEventHints: [] };
const difficulty = { id: "test", name: "测试", description: "测试", yearlyVolatility: 0, growthBias: 0, riskRewardMultiplier: 1, failurePenaltyMultiplier: 1 };
function makeRun(card: BackgroundCard) {
  return createRun({ world, difficulty, cards: [card], tuning: createDefaultGameplayTuning(), narrativeEnabled: true }, {
    clientId: "semantics", worldId: world.id, storyPackId: "test.story-pack", difficultyId: difficulty.id, personaPrompt: "愿意改变乱世的人",
    talentPointTotal: 25, stats: { intelligence: 5, charisma: 5, family: 5, fortune: 5, physique: 5 }, selectedCardIds: [card.id]
  });
}

test("16张卡使用作者定稿的语义，数值与默认减损保持现状", () => {
  const expected: Array<[string, string, Partial<Record<StatKey, number>>, StatKey]> = [
    ["c_street_sense", "你对人的情绪和周围局势的变化较为敏锐。", { charisma: 1, fortune: 1 }, "charisma"],
    ["c_hard_study", "在阅读与学习时，更容易全神贯注。", { intelligence: 2 }, "intelligence"],
    ["c_family_trade", "获得家中的一门传承的秘法。", { family: 2 }, "family"],
    ["c_tough_bones", "你先天筋骨结实，体力和耐力优于常人。", { physique: 2 }, "physique"],
    ["r_public_speaker", "你拥有极强的感染力。", { charisma: 2, intelligence: 1 }, "charisma"],
    ["r_lucky_break", "在面临困难时，会获得帮助。", { fortune: 2 }, "fortune"],
    ["r_patron_network", "大人物对你的观感很好。", { family: 1, charisma: 1, fortune: 1 }, "charisma"],
    ["r_warm_heart", "你更容易获得亲朋好友的帮助。", { physique: 1, charisma: 1, family: 1 }, "charisma"],
    ["r_medic_memory", "你对身体变化非常敏感，身体素质增强。", { physique: 2, intelligence: 1 }, "physique"],
    ["r_oathbound", "朋友不容易拒绝你。", { charisma: 1, family: 1, physique: 1 }, "charisma"],
    ["e_strategist", "你善于联系零散信息，理解局势与选择的长远影响。", { intelligence: 2, fortune: 1 }, "intelligence"],
    ["e_noble_lineage", "你出身于优渥，可以获得更多成长资源。", { family: 3 }, "family"],
    ["e_unbroken_will", "对失败的抵抗能力提升。", { physique: 2, fortune: 1 }, "physique"],
    ["e_burden_bearer", "你处理困难事务时更有耐力。", { physique: 1, intelligence: 1, charisma: 1 }, "intelligence"],
    ["l_destiny_weaver", "你对偶然的机会较为敏感，也较容易遇到有利的际遇。", { fortune: 3, intelligence: 1 }, "fortune"],
    ["l_crown_aura", "你具有凝聚人心的感染力。", { charisma: 3, family: 1 }, "charisma"]
  ];
  assert.equal(cards.length, expected.length);
  for (const [id, description, modifiers, bufferedStat] of expected) {
    const card = cards.find(card => card.id === id)!;
    assert.equal(card.description, description);
    assert.deepEqual(card.modifiers, modifiers);
    assert.equal(Object.hasOwn(card, "narrative"), false);
    assert.equal(card.effects, undefined);
    const run = makeRun(card);
    assert.equal(approveNarrativeAttributeOutcome(run, world, { effects: [{ stat: bufferedStat, direction: "down", band: "light" }] }, "decision")?.[bufferedStat], 0);
    assert.deepEqual(run.narrative.assets?.abilities ?? [], [], "语义更新不自动授予或登记本领");
  }
});

test("旧目录只更新已识别的内置说明，保留既有机制与自定义说明", () => {
  const legacy = { ...cards[1], description: "灯火熄了仍肯回到案前，慢功夫终会在岁月里留下痕迹。",
    modifiers: { intelligence: 4 }, effects: [{ type: "negative_reduce" as const, stat: "family" as const, amount: 2, description: "自定义减损" }],
    narrative: { bias: "必须承担家门责任", affinities: ["核账"], riskTone: "代价总会出现" } };
  const custom = { ...legacy, id: "custom", description: "管理员创作的资质说明" };
  const before = structuredClone(legacy), merged = mergeBuiltinCardCatalog([legacy, custom], cards);
  assert.deepEqual(legacy, before, "不改写输入对象或旧快照");
  const updated = merged.find(card => card.id === legacy.id)!;
  assert.equal(updated.description, cards[1].description);
  assert.deepEqual(updated.modifiers, legacy.modifiers);
  assert.deepEqual(updated.effects, legacy.effects);
  assert.ok(merged.every(card => !Object.hasOwn(card, "narrative")));
  assert.equal(merged.find(card => card.id === custom.id)!.description, custom.description);
  const edited = { ...cards[0], description: "管理员修改后的内置卡说明" };
  assert.equal(mergeBuiltinCardCatalog([edited], cards)[0].description, edited.description);
  assert.deepEqual(mergeBuiltinCardCatalog(merged, cards), merged);
});

test("古代只改家境档位文字，阈值及日常行动不变", async () => {
  const ancient = (await loadNarrativeWorldDefinition("ancient"))!;
  assert.deepEqual(ancient.progression!.statTierPresentation!.family, { low: "资用匮乏", developing: "薄有资用", steady: "资用充足", advanced: "资用丰厚", high: "资源雄厚" });
  assert.deepEqual(ancient.progression!.statTiers, { lowMax: 8, developingMax: 18, steadyMax: 32, highMin: 48,
    overrides: { physique: { lowMax: 4, developingMax: 18, steadyMax: 32, highMin: 48 } },
    survival: { lowMax: 8, highMin: 22, overrides: { physique: { lowMax: 4, highMin: 22 } } } });
  assert.deepEqual(ancient.progression!.lifeGrowthActions.fortune, ["观察路边一块石头的纹理", "观察一棵树新长的枝叶", "观察屋前日影移动", "观察当晚月亮的形状"]);
  assert.equal((await loadNarrativeWorldDefinition("fantasy"))!.progression!.statTierPresentation!.family!.high, "福缘深厚");
  assert.equal((await loadNarrativeWorldDefinition("modern"))!.progression!.statTierPresentation!.physique!.high, "身心康健");
});

test("按任务供应一份自然天赋描述和属性含义，观察及结算不增加天赋", async () => {
  const base = (await loadNarrativeWorldDefinition("ancient"))!;
  const pack = (await loadNarrativeStoryPack(base, "ancient.sovereign-rise"))!;
  const definition = resolveNarrativeExperience(base, pack), run = makeRun(cards[0]);
  for (const task of ["origin", "planning", "rendering", "background", "dynamic", "decision", "ending", "observation", "settlement", "continuity"] as NarrativeTask[]) {
    const plan = buildNarrativePromptPlan(run, definition, null, task);
    const tool = { type: "function", function: { name: "record_test", parameters: { type: "object", properties: {} } } };
    const request = prepareNarrativeOutcomeRequest(run, world, { apiKey: "mock-only", promptPack: {}, narrativePlan: plan,
      providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid", model: "semantics", apiPath: "/chat/completions", temperature: .7, maxTokens: 2000, timeoutMs: 1000 } }, tool, "当前任务", { task });
    const text = request.history.map(entry => entry.content).join("\n");
    const supplied = ["origin", "planning", "rendering", "background", "dynamic", "decision", "ending"].includes(task) ? 1 : 0;
    assert.equal(text.split(cards[0].name + "：" + cards[0].description).length - 1, supplied, task);
    for (const meaning of Object.values(statMeanings)) assert.equal(text.split(meaning).length - 1, supplied, task);
    assert.doesNotMatch(text, /你的天赋与行事特点|先探虚实|本局天赋/);
  }
});
