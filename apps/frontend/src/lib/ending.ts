import type { PublicRunState } from "@reroll/shared";

const seenKey = "reroll_seen_endings";
const seen = new Set<string>();

export function endingSource(run: PublicRunState, lastTurnId?: string): string | undefined {
  if (run.ended) return run.endingSummary ? `${run.runId}:end:${lastTurnId ?? run.age}` : undefined;
  return run.goalCompletion?.summary && !run.goalCompletion.continued
    ? `${run.runId}:goal:${run.goalCompletion.sourceEventId}` : undefined;
}

export function hasSeenEnding(source: string): boolean {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(seenKey) ?? "[]");
    if (Array.isArray(stored)) for (const key of stored) if (typeof key === "string") seen.add(key);
  } catch { /* The in-memory record also works when browser storage is unavailable. */ }
  return seen.has(source);
}

export function rememberEnding(source: string): void {
  seen.add(source);
  try { localStorage.setItem(seenKey, JSON.stringify([...seen].slice(-200))); } catch { /* Keep the current session usable. */ }
}

export function fameTitle(fame: number): string {
  if (fame < 20) return "无名之辈";
  if (fame < 40) return "小有名气";
  if (fame < 60) return "声名鹊起";
  if (fame < 80) return "名动一方";
  return "举世传奇";
}
