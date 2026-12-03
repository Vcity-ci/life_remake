import type { PublicRunState, PublicStoryPackOption, PublicWorldOption } from "@reroll/shared";

export const statIcons = { intelligence: "🧠", charisma: "✨", family: "🏠", fortune: "🍀", physique: "💪" } as const;
export const readOnlyMessage = "此存档仅供查看，请开始新局体验当前规则。";

export function lifeRunProgress(run: PublicRunState | null, environmentReady: boolean, readOnlyReason?: string): { canAdvance: boolean; status: string } {
  if (!run) return { canAdvance: false, status: environmentReady ? "选择一条路线，开启新的人生。" : "开始前请在设置中连接模型服务。" };
  if (readOnlyReason) return { canAdvance: false, status: readOnlyReason };
  if (!environmentReady) return { canAdvance: false, status: "请在设置中连接模型服务。" };
  const phase = run.phase ?? (run.ended ? "ended" : "ready");
  if (run.ended || phase === "ended") return { canAdvance: false, status: "本局结束。" };
  if (run.goalCompletion && !run.goalCompletion.continued) return { canAdvance: false, status: "人生目标已达成，请选择继续或结束。" };
  if (run.pendingChoice) return { canAdvance: true, status: "上次抉择尚未完成，点击继续推进可恢复。" };
  if (run.opening?.status === "pending") return { canAdvance: false, status: "身世尚未写就，请继续生成。" };
  if (phase === "waiting_decision") return { canAdvance: false, status: run.survivalCrisis ? "命悬一线，请作出求生选择。" : run.nextMilestoneChoice ? "新的抉择出现。" : "当前抉择状态尚未恢复，请刷新读取已保存进度。" };
  return phase === "ready"
    ? { canAdvance: true, status: "已就绪，继续这段人生。" }
    : { canAdvance: false, status: "当前经历尚未完成，请恢复已保存进度。" };
}

export function defaultPlayableWorld(worlds: PublicWorldOption[], packs: PublicStoryPackOption[], preferred?: string): string {
  const playable = worlds.filter(world => world.playable !== false && packs.some(pack => pack.worldId === world.id));
  return playable.find(world => world.id === preferred)?.id ?? playable[0]?.id ?? worlds[0]?.id ?? "";
}

export function unpublishedRunReason(run: PublicRunState | null, packs: PublicStoryPackOption[]): string | undefined {
  if (!run) return undefined;
  if (run.storyPack?.source === "local") return undefined;
  return !run.storyPack || !packs.some(pack => pack.worldId === run.worldId && pack.id === run.storyPack!.id)
    ? "这条人生路线已退出新局目录，存档仍可查看和保存。" : undefined;
}

export function isReadOnlyError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: string; message?: string };
  return value.code === "run_version_read_only" || value.message === readOnlyMessage;
}

export function userErrorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : "";
  return message && /[\u3400-\u9fff]/.test(message) ? message : fallback;
}
