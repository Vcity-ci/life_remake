import type { NarrativeStagedLifeStoryPackDefinition, NarrativeWorldDefinition } from "@reroll/shared";
import { z } from "zod";
import { validateNarrativeStoryPack } from "./story-packs.js";

export const LIFE_STORY_AUTHORING_SYSTEM = `你是一个人生重开模拟器的剧情导演。要求依据提供的世界背景、最终目标、人生设想与奇遇材料，依次组织以下字段。

goal：依据作者的人生设想和最终目标，确定三个阶段各自完成时，主角应当成立的唯一重要成果或地位。第三阶段不得脱离作者最终目标。

development：依据阶段的goal，写出三个阶段各自的故事梗概。正向要求：只交代主角从什么地域走进什么地域，从什么身份走向什么身份，着重与主角的成长和影响力的变化。负向要求：禁止添油加醋，禁止补充任何故事发展的具体信息。

label：概括本阶段人生的简短标题。

name、tagline、summary：分别填写路线名称、简短介绍与整体梗概。

style：作者未提供文风时，补齐整条人生的叙事文风，简洁表达语言、节奏与题材气质。已有文风沿用原文，可以省略或直接返回。

作者提供的奇遇是剧情发展的抓手，不得直接编排其用途。

作者明确要求保留的定稿内容沿用原文，对应到适合的字段当中。

调用指定工具，提交作品介绍、三段人生发展及需要补齐的文风。`;

export const LIFE_STORY_SETTINGS_SYSTEM = `依据世界背景、已经确定的三段人生发展和作者提供的奇遇素材，分配各阶段的特色事物，调用指定工具，按给定的三段顺序提交各段setting。

setting：用于填写对应阶段可能遇见的特色事物。

作者提供的奇遇材料保留原文，每项只分配到一个阶段。不得改写、扩写，或为其他阶段另写变化版本。

材料不足时，可以依据世界背景补充相容的特色事物。补充材料遵循以下要求：

正向要求：按世界观和剧情发展的适配性精选少量材料（包括技法、物品、人物、现象、地点等），写清名称与其公开情报。人物只写重要敌人，或具有非凡本领的潜在同伴。

负向要求：严禁为凑齐类别罗列材料，严禁把仅作普通背景或过渡用途的事物专列其中；禁止提前透露剧情发展和主角信息。`;

type Act = NarrativeStagedLifeStoryPackDefinition["acts"][number];
export type LifeStoryDraft = Partial<Pick<NarrativeStagedLifeStoryPackDefinition, "name" | "tagline" | "summary" | "style">> & {
  acts?: Array<Partial<Act>>;
};
export interface LifeStoryAuthoringInput {
  id: string;
  revision: string;
  encounters?: string;
  lifeIdea?: string;
  finalGoal?: string;
  draft?: LifeStoryDraft;
}

const text = z.string().refine(value => Boolean(value.trim()), "nonempty_text_required");
const developmentSchema = z.object({
  name: text, tagline: text, summary: text, style: text.optional(),
  acts: z.array(z.object({ label: text, development: text, goal: text }).strict()).length(3)
}).strict();
const settingsSchema = z.object({ acts: z.array(z.object({ setting: text }).strict()).length(3) }).strict();
const developmentTool = {
  type: "function" as const,
  function: {
    name: "plan_life_development",
    description: "提交作品介绍、三段人生发展及需要补齐的文风。",
    parameters: {
      type: "object", additionalProperties: false,
      required: ["name", "tagline", "summary", "style", "acts"],
      properties: {
        ...Object.fromEntries(["name", "tagline", "summary", "style"].map(key => [key, { type: "string", minLength: 1 }])),
        acts: { type: "array", minItems: 3, maxItems: 3, items: {
          type: "object", additionalProperties: false, required: ["label", "development", "goal"],
          properties: Object.fromEntries(["label", "development", "goal"].map(key => [key, { type: "string", minLength: 1 }]))
        } }
      }
    }
  }
};
const settingsTool = {
  type: "function" as const,
  function: {
    name: "create_life_settings", description: "按已经确定的三段顺序提交各段特色事物。",
    parameters: {
      type: "object", additionalProperties: false, required: ["acts"],
      properties: { acts: { type: "array", minItems: 3, maxItems: 3, items: {
        type: "object", additionalProperties: false, required: ["setting"],
        properties: { setting: { type: "string", minLength: 1 } }
      } } }
    }
  }
};

export interface LifeStoryAuthoringStep<T> {
  systemPrompt: string;
  userPrompt: string;
  tool: typeof developmentTool | typeof settingsTool;
  finish: (raw: unknown) => T;
}
type Development = z.infer<typeof developmentSchema>;

const rootKeys = ["name", "tagline", "summary", "style"] as const;
const actKeys = ["label", "setting", "development", "goal"] as const;
const developmentActKeys = ["label", "development", "goal"] as const;
const filled = (value: unknown): value is string => typeof value === "string" && Boolean(value.trim());

export function prepareLifeStoryAuthoring(input: LifeStoryAuthoringInput, world: NarrativeWorldDefinition) {
  if (!filled(input.id) || !/^[a-z0-9.-]+$/.test(input.id) || !filled(input.revision) || !filled(world.storyBible)) {
    throw new Error("life_story_authoring_input_invalid");
  }
  const draft = structuredClone(input.draft ?? {});
  const authorStyle = filled(draft.style) ? draft.style : undefined;
  const tool = structuredClone(developmentTool);
  if (authorStyle !== undefined) {
    tool.function.parameters.required = tool.function.parameters.required.filter(key => key !== "style");
  }
  if (draft.acts && (draft.acts.length > 3 || draft.acts.some(act => !act || typeof act !== "object"))) {
    throw new Error("life_story_authoring_acts_invalid");
  }
  const existingGoal = draft.acts?.[2]?.goal;
  if (filled(input.finalGoal) && filled(existingGoal) && input.finalGoal !== existingGoal) {
    throw new Error("life_story_authoring_goal_conflict");
  }
  const finalGoal = filled(input.finalGoal) ? input.finalGoal : existingGoal;
  if (!filled(finalGoal)) throw new Error("life_story_authoring_goal_required");
  const acts: Array<Partial<Act>> = Array.from({ length: 3 }, (_, i) => ({ ...draft.acts?.[i], ...(i === 2 ? { goal: finalGoal } : {}) }));
  const base = {
    version: 5 as const, id: input.id, revision: input.revision, worldId: world.worldId,
    ...Object.fromEntries(rootKeys.filter(key => filled(draft[key])).map(key => [key, draft[key]])),
    acts: acts.map((act, i) => ({ ...Object.fromEntries(actKeys.filter(key => filled(act[key])).map(key => [key, act[key]])),
      id: filled(act.id) ? act.id : `${input.id}.act-${i + 1}` }))
  };
  const missing = rootKeys.filter(key => !filled(draft[key])).map(String);
  acts.forEach((act, i) => actKeys.forEach(key => { if (!filled(act[key])) missing.push(`acts[${i}].${key}`); }));
  // style is optional in a complete version5 IF. No model call is needed merely to add it.
  const existing = missing.every(key => key === "style")
    ? validateNarrativeStoryPack(base as NarrativeStagedLifeStoryPackDefinition, world, { lifeRestart: true }) : undefined;
  const authorText = {
    ...Object.fromEntries(rootKeys.filter(key => filled(draft[key])).map(key => [key, draft[key]])),
    acts: acts.map((act, i) => Object.fromEntries(actKeys.filter(key => filled(act[key]) && !(key === "goal" && i === 2)).map(key => [key, act[key]])))
  };
  const hasAuthorText = Object.keys(authorText).length > 1 || authorText.acts.some(act => Object.keys(act).length > 0);
  const developmentMissing = missing.filter(key => !key.endsWith(".setting"));
  const userPrompt = [
    `【世界背景】\n${world.storyBible}`,
    `【作者最终目标】\n${finalGoal}`,
    `【人生设想】\n${filled(input.lifeIdea) ? input.lifeIdea : "无"}`,
    `【作者提供的奇遇】\n${filled(input.encounters) ? input.encounters : "无"}`,
    `【已经填写的IF内容】\n${hasAuthorText ? JSON.stringify(authorText, null, 2) : "无"}`,
    `【待补字段】\n${existing ? "无" : developmentMissing.join("\n")}`
  ].join("\n\n");
  const development: LifeStoryAuthoringStep<Development> | undefined = !existing && developmentMissing.length ? {
    systemPrompt: LIFE_STORY_AUTHORING_SYSTEM, userPrompt, tool,
    finish(raw) {
      const generated = developmentSchema.parse(authorStyle !== undefined && raw && typeof raw === "object" && !Array.isArray(raw)
        ? { ...raw, style: authorStyle } : raw);
      if (!filled(generated.style)) throw new Error("life_story_authoring_style_required");
      return {
        ...Object.fromEntries(rootKeys.map(key => [key, filled(draft[key]) ? draft[key] : generated[key]])),
        acts: generated.acts.map((act, i) => ({ ...act,
          ...Object.fromEntries(developmentActKeys.filter(key => filled(acts[i][key]))
            .map(key => [key, acts[i][key]])) }))
      } as Development;
    }
  } : undefined;
  return { existing, development,
    prepareSettings(resolved?: Development): { existing: NarrativeStagedLifeStoryPackDefinition } | LifeStoryAuthoringStep<NarrativeStagedLifeStoryPackDefinition> {
      if (existing) return { existing: structuredClone(existing) };
      if (development && !resolved) throw new Error("life_story_authoring_development_required");
      const developed = { ...base, ...resolved,
        acts: base.acts.map((act, i) => ({ ...resolved?.acts[i], ...act })) } as NarrativeStagedLifeStoryPackDefinition;
      if (acts.every(act => filled(act.setting))) {
        return { existing: validateNarrativeStoryPack(developed, world, { lifeRestart: true }) };
      }
      return {
        systemPrompt: LIFE_STORY_SETTINGS_SYSTEM, tool: structuredClone(settingsTool),
        userPrompt: [
          `【世界背景】\n${world.storyBible}`,
          `【已经确定的三段人生发展】\n${developed.acts.map((act, i) => `第${i + 1}阶段：\n标题：${act.label}\n目标：${act.goal}\n故事梗概：${act.development}`).join("\n\n")}`,
          `【作者提供的奇遇原文】\n${filled(input.encounters) ? input.encounters : "无"}`,
          `【已经填写的setting】\n${JSON.stringify(acts.map(act => act.setting ?? null))}`,
          `【待补字段】\n${missing.filter(key => key.endsWith(".setting")).join("\n")}`
        ].join("\n\n"),
        finish(raw) {
          const generated = settingsSchema.parse(raw);
          const result = { ...developed, acts: developed.acts.map((act, i) => ({ ...act,
            setting: filled(acts[i].setting) ? acts[i].setting! : generated.acts[i].setting })) as NarrativeStagedLifeStoryPackDefinition["acts"] };
          return validateNarrativeStoryPack(result, world, { lifeRestart: true });
        }
      };
    }
  };
}
