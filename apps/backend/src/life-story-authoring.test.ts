import assert from "node:assert/strict";
import test from "node:test";
import OpenAI from "openai";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { completeLifeStoryPack, type NarrativeContext } from "./ai.js";
import { loadNarrativeWorldDefinition } from "./content.js";
import { loadNarrativeStoryPack, loadNarrativeStoryPacksForWorld } from "./story-packs.js";
import { LIFE_STORY_AUTHORING_SYSTEM, prepareLifeStoryAuthoring } from "./life-story-authoring.js";

async function fixture() {
  const world = (await loadNarrativeWorldDefinition("ancient", { lifeRestart: true }))!;
  const pack = (await loadNarrativeStoryPack(world, "ancient.frontier-commander", { lifeRestart: true }))!;
  const content = { name: pack.name, tagline: pack.tagline, summary: pack.summary, style: pack.style!,
    acts: pack.acts.map(({ label, setting, development, goal }) => ({ label, setting, development, goal })) };
  return { world, pack, content };
}
const ctx = (apiPath: string): NarrativeContext => ({ apiKey: "mock-only", promptPack: {},
  providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid", model: "test", apiPath, temperature: .9, maxTokens: 3000, timeoutMs: 1000 } });

test("边境发布为三幕版本5，保留作者奇遇及目标，旧事件引用退出", async () => {
  const { world, pack } = await fixture();
  assert.equal(pack.version, 5); assert.match(pack.acts[1].setting, /汗血宝马/);
  assert.equal(pack.acts[1].goal, "主角已成为名震一方的边军将领。");
  assert.match(pack.acts[2].development, /封狼居胥/);
  assert.equal(pack.acts[2].goal, "主角击退北方诸部的合军入侵，获得朝廷封赏。");
  assert.ok(!("eventFlowId" in pack));
  assert.ok((await loadNarrativeStoryPacksForWorld(world, { lifeRestart: true })).some(item => item.id === pack.id));
});

test("完整IF不调用模型，包含可选文风缺省，作者原文与幕ID保留", async t => {
  const { world, pack } = await fixture();
  for (const prototype of [OpenAI.Chat.Completions.prototype, OpenAI.Responses.prototype]) {
    t.mock.method(prototype, "create", () => { throw new Error("must_not_call"); });
  }
  assert.deepEqual(await completeLifeStoryPack({ id: pack.id, revision: pack.revision, draft: pack }, world, { ...ctx("/chat/completions"), apiKey: "" }), pack);
  const noStyle = structuredClone(pack); delete noStyle.style;
  assert.deepEqual(await completeLifeStoryPack({ id: pack.id, revision: pack.revision, draft: noStyle }, world, ctx("/responses")), noStyle);
});

for (const api of ["/chat/completions", "/responses"]) test("独立补缺请求与作者字段合并：" + api, async t => {
  const { world, pack, content } = await fixture();
  const input = { id: pack.id, revision: pack.revision, encounters: "汗血宝马：认主后能够越沙远行。", finalGoal: pack.acts[2].goal,
    draft: { name: "作者原题  ", style: "作者文风", acts: [{ id: pack.acts[0].id, setting: "作者奇遇原文", goal: "作者阶段成果" }] } };
  const before = structuredClone(input); const prepared = prepareLifeStoryAuthoring(input, world);
  const context = { ...ctx(api), conversation: { poison: "历史污染" }, narrativePlan: { poison: "档案污染" } } as unknown as NarrativeContext;
  let calls = 0;
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    calls++;
    const system = payload.instructions ?? payload.messages[0].content;
    const user = api === "/responses" ? payload.input[0].content : payload.messages[1].content;
    assert.equal(system, LIFE_STORY_AUTHORING_SYSTEM); assert.equal(user, prepared.userPrompt);
    assert.equal(user.split(pack.acts[2].goal).length - 1, 1);
    assert.doesNotMatch(JSON.stringify(payload), /历史污染|档案污染|worldCore|eventFlow|worldCardRefs|characterInitialStates/);
    assert.equal(payload.parallel_tool_calls, false);
    if (api !== "/responses") assert.deepEqual(payload.thinking, { type: "disabled" });
    const tool = payload.tools[0].function ?? payload.tools[0];
    assert.equal(tool.name, "complete_life_story_pack"); assert.equal(tool.parameters.properties.acts.maxItems, 3);
    const raw = { ...content, name: "模型改写名称" };
    return api === "/responses" ? { output: [{ type: "function_call", name: tool.name, call_id: "authoring", arguments: JSON.stringify(raw) }] }
      : { choices: [{ finish_reason: "tool_calls", message: { tool_calls: [{ id: "authoring", type: "function", function: { name: tool.name, arguments: JSON.stringify(raw) } }] } }] };
  });
  const result = await completeLifeStoryPack(input, world, context);
  assert.equal(calls, 1); assert.deepEqual(input, before);
  assert.equal(result.name, input.draft.name); assert.equal(result.style, input.draft.style);
  assert.equal(result.acts[0].id, pack.acts[0].id); assert.equal(result.acts[0].setting, "作者奇遇原文");
  assert.equal(result.acts[0].goal, "作者阶段成果"); assert.equal(result.acts[2].goal, input.finalGoal);
  assert.equal(result.acts[1].development, content.acts[1].development);
});

test("最少输入补齐、失败保留输入、最终目标只有一个来源", async () => {
  const { world, pack, content } = await fixture();
  const input = { id: pack.id, revision: pack.revision, encounters: "作者奇遇", finalGoal: pack.acts[2].goal };
  const prepared = prepareLifeStoryAuthoring(input, world);
  assert.match(prepared.userPrompt, /【已经填写的IF内容】\n无/);
  assert.equal(prepared.finish({ ...content, acts: content.acts.map(act => ({ ...act, goal: "模型另写目标" })) }).acts[2].goal, input.finalGoal);
  assert.throws(() => prepared.finish({ ...content, acts: content.acts.slice(0, 2) }));
  assert.deepEqual(input, { id: pack.id, revision: pack.revision, encounters: "作者奇遇", finalGoal: pack.acts[2].goal });
  assert.throws(() => prepareLifeStoryAuthoring({ ...input, draft: pack, finalGoal: "冲突目标" }, world), /goal_conflict/);
  assert.throws(() => prepareLifeStoryAuthoring({ id: pack.id, revision: pack.revision }, world), /goal_required/);
  const custom = { ...world, storyBible: "作者自创世界" };
  const request = prepareLifeStoryAuthoring(input, custom);
  assert.match(request.userPrompt, /作者自创世界/); assert.ok(!request.userPrompt.includes(world.storyBible));
  assert.deepEqual(custom.progression, world.progression);
});

test("工具缺失不回退到旧规划或文本，不改作者稿", async t => {
  const { world, pack } = await fixture();
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async () => ({ choices: [{ message: { content: "普通文本" } }] }));
  await assert.rejects(completeLifeStoryPack({ id: pack.id, revision: pack.revision, finalGoal: pack.acts[2].goal }, world, ctx("/chat/completions")), /tool_missing/);
});

test("当前目录仅发布八条版本5路线，三世界均可选且不加载旧事件", async () => {
  const expected = {
    ancient: ["ancient.sovereign-rise", "ancient.frontier-commander", "ancient.jianghu-master", "ancient.court-minister"],
    fantasy: ["fantasy.sect-ascendant", "fantasy.wandering-cultivator", "fantasy.otherkin-bond"],
    modern: ["modern.second-start"]
  };
  for (const [worldId, ids] of Object.entries(expected)) {
    const world = (await loadNarrativeWorldDefinition(worldId, { lifeRestart: true }))!;
    assert.equal(world.version, 10);
    const packs = await loadNarrativeStoryPacksForWorld(world, { lifeRestart: true });
    assert.deepEqual(packs.map(pack => pack.id).sort(), [...ids].sort());
    for (const pack of packs) {
      assert.equal(pack.version, 5);
      assert.equal(pack.acts.length, 3);
      for (const key of ["centralConflict", "entryLens", "eventFlow", "eventFlowId", "worldCardRefs", "endingDirections", "setting", "development", "goal"]) {
        assert.ok(!(key in pack), pack.id + ":" + key);
      }
    }
  }
});

test("六份补缺输入与发布稿的名称、修订、作者目标和世界背景一致", async () => {
  for (const id of ["ancient.jianghu-master", "ancient.court-minister", "fantasy.sect-ascendant", "fantasy.wandering-cultivator", "fantasy.otherkin-bond", "modern.second-start"]) {
    const input = JSON.parse(await fs.readFile(new URL("../../../data/narratives/authoring-inputs/" + id + ".json", import.meta.url), "utf8"));
    const world = (await loadNarrativeWorldDefinition(input.worldId, { lifeRestart: true }))!;
    const pack = (await loadNarrativeStoryPack(world, id, { lifeRestart: true }))!;
    assert.equal(pack.name, input.draft.name); assert.equal(pack.revision, input.revision);
    assert.equal(pack.acts[2].goal, input.finalGoal);
    const prepared = prepareLifeStoryAuthoring(input, world);
    assert.equal(prepared.systemPrompt, LIFE_STORY_AUTHORING_SYSTEM);
    assert.equal(prepared.userPrompt.split(input.finalGoal).length - 1, 1);
    assert.ok(prepared.userPrompt.includes(world.storyBible));
    assert.doesNotMatch(prepared.userPrompt, /centralConflict|entryLens|worldCardRefs|payoffMeaning|eventFlowId/);
    if (input.worldBackground) assert.equal(world.storyBible, input.worldBackground);
  }
});

test("旧稿归档哈希完整，逐鹿与边境保持原稿，旧协议仅由冻结测试读取", async () => {
  const manifest = JSON.parse(await fs.readFile(new URL("../../../data/narratives/archives/if-catalog-20261201/manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.files.filter((file: { disposition: string }) => ["retain-unchanged", "regenerate", "retire"].includes(file.disposition)).length, 18);
  assert.equal(manifest.files.filter((file: { disposition: string }) => file.disposition === "retire").length, 10);
  const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  for (const file of manifest.files) {
    assert.equal(hash(await fs.readFile(new URL("../../../" + file.archive, import.meta.url))), file.sha256, file.archive);
    if (file.disposition === "retain-unchanged") {
      assert.equal(hash(await fs.readFile(new URL("../../../" + file.source, import.meta.url))), file.sha256, file.source);
    }
  }
  const legacy = await import("./narrative/legacy-story-fixture.js");
  for (const worldId of ["ancient", "fantasy", "modern"]) {
    const world = (await loadNarrativeWorldDefinition(worldId))!;
    const frozen = await legacy.loadNarrativeStoryPacksForWorld(world);
    assert.equal(frozen.length, 6);
    assert.ok(frozen.every(pack => pack.version === 2));
  }
});
