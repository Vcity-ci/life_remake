import type { NarrativeTask } from "../narrative-prompts.js";
import type { NarrativeObservationScope } from "@reroll/shared";

export type NarrativeTaskIdentity = "planner" | "adjudicator" | "writer" | "extractor" | "curator";
export type NarrativeInteractionState = "none" | "choice_pending" | "choice_resolved" | "ending_pending" | "ending_locked";
export interface NarrativeTaskContract {
  task: NarrativeTask;
  identity: NarrativeTaskIdentity;
  usesNarratorVoice: boolean;
  producesPlayerProse: boolean;
  memoryAccess: "read" | "read_delta" | "summarize";
  systemInstruction: string;
}

const identities: Record<NarrativeTask, NarrativeTaskIdentity> = {
  origin: "writer", background: "writer", planning: "planner", observation: "adjudicator",
  curation: "curator", horizon: "planner", settlement: "adjudicator", continuity: "extractor",
  rendering: "writer", dynamic: "writer", decision: "writer",
  closure: "adjudicator", ending: "writer"
};

const host = "你是人生叙事游戏的主持人。依据本幕局势、当前人物和实际历史继续故事，推演主角行动、各方主动行动及其后果。需要玩家决定一件完整事件的关键取舍时，调用 render_choice_prose 并等待回答。";
const duties: Partial<Record<NarrativeTask, string>> = {
  origin: "以主角为中心，用约200—300字的一段简短文字写出出生时的身世。依据初始属性的强弱，表现主角的先天资质、身体状况、亲近他人的反应、家庭条件与出生际遇，结合玩家人设和天赋组织叙述。停在出生时，不预写后来经历或终身固定的处事方式。",
  background: "在当前处境下，写主角一段富有变化的日常生活经历。",
  rendering: host,
  dynamic: host,
  decision: "依据已选行动和确定的事件结果，裁定并结束这次事件。",
  ending: "用一段简短的文字总结并评价本局人生。",
  continuity: "对照本批实际对话，判断相关对象是否仍有持续作用，并维护其现状。只提交真正改变的字段、条目或关系；合并同一身份，撤下没有持续作用的登记。未变或无依据的内容省略，不转写经过。",
  curation: "将这一时期的正文压缩成简短的大事记，供后续续写。用两三句话概括重要转折与已经落定的结果，省略日常动作、对话和办理过程。不补充原文没有的事实。",
  settlement: "根据本轮最终正文与属性规则提取实际变化。"
};

export function narrativeTaskContract(task: NarrativeTask, planningPurpose?: "initial" | "execute" | "continuation", eventFlow = false, presetAssets = false, lifeProse = false, lifePurpose: "daily" | "aftermath" = "daily", observationScope: NarrativeObservationScope = "act"): NarrativeTaskContract {
  const identity = identities[task];
  let duty = task === "planning"
    ? planningPurpose === "initial"
      ? "将 IF 的主要矛盾与本幕方向组织成整幕可用的主持背景，确定行动方的目的、力量和关系、关键地点、持续压力与利益。实际历史用于承接已发生的事实。"
      : "从目录选择与当前局势相关的对象和知识引用。没有相关材料可以为空，无需安排剧情。"
    : duties[task] ?? "依据本次实际材料与规则提交判断。";
  if (eventFlow && task === "planning" && planningPurpose === "initial") duty = "依据 IF 的主要矛盾、当前幕目标与本幕待展开的事件场景，筹备社会背景、各方力量、地域空间与宏观压力，并为预设身份命名、定义人物初值。事件入口是场景适用条件，条目中的行动尚未发生。背景说明各方的资源基础与相互利害，不提炼主角通用的处事方法。首幕出生正文用于复用名称与登记实际出现的出生对象。";
  if (task === "planning" && planningPurpose === "continuation") duty = "依据已提交结果与当前处境，从候选素材选择接续的事件单元或事件组，只提交事件组或单元 ID。不改写局势、不解释新结果、不裁定奖惩、不重新判断收束。";
  if (eventFlow && (task === "rendering" || task === "dynamic")) duty = "你是人生叙事游戏的主持人。依据本幕局势、当前人物和实际历史，讲述本段事件中主角与各方的行动。已给定的本段结果由这次正文落实；开放抉择时停在玩家作答前。";
  if (lifeProse && (task === "rendering" || task === "dynamic")) duty = duties.background!;
  if (task === "background") duty = lifePurpose === "aftermath"
    ? "写出本段新变化怎样进入主角的生活。"
    : "用一两句话简述主角在当前处境下进行的本段生活行动。";
  if (task === "observation") duty = observationScope === "run"
    ? "仅依据实际正文与本幕 IF 结局标准判断人生结果，不推测剧情发展。尚未符合标准返回 ongoing；人生已符合标准时返回 run_ended，并确认结局等级与主角生死。"
    : "仅依据实际正文与收束标准判断整幕结果，不推测剧情发展。尚未收束返回 ongoing；本幕结果已成立时返回 act_closed。";
  if (presetAssets && task === "continuity") duty = "根据本组已经发生的正文，更新预设资产的当前状态。只提交变化后的值；已失效的值清除，未变或不明的字段省略。";
  return { task, identity, usesNarratorVoice: identity === "writer",
    producesPlayerProse: identity === "writer",
    memoryAccess: identity === "extractor" ? "read_delta" : identity === "curator" ? "summarize" : "read",
    systemInstruction: identity === "writer" ? `${duty}以第二人称“你”叙述玩家人物。` : duty! };
}
