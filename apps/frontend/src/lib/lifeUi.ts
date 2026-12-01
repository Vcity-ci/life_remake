import type { PublicRunState, PublicStoryPackOption, PublicWorldOption } from "@reroll/shared";

export const statIcons = { intelligence: "🧠", charisma: "✨", family: "🏠", fortune: "🍀", physique: "💪" } as const;
export const readOnlyMessage = "此存档仅供查看，请开始新局体验当前规则。";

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
