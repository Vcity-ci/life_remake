import type {
  AdminConfigPayload,
  LocalIfPreview,
  LocalIfDetail,
  LocalIfWork,
  LocalIfAuthoringRequest,
  CreateSaveResponse,
  CurrentGameRunResponse,
  GameEnvConfigResponse,
  ModelUsageSummary,
  PublicBackgroundCard,
  PublicDifficultyOption,
  PublicRunState,
  PublicStoryPackOption,
  PublicTimelineEntry,
  TurnRecord,
  PublicWorldOption,
  ProviderConfig,
  ProviderLimits,
  SaveSlotSummary,
  StepAction,
  StartAllocationConfig,
  StartRunResponse,
  StepRunResponse,
  Stats,
  SurvivalChoice
} from "@reroll/shared";

const API_BASE = import.meta.env?.VITE_API_BASE_URL || "";

function gameFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API_BASE}${path}`, { ...init, credentials: "include" });
}

export function createStepRequestId(): string {
  const crypto = globalThis.crypto;
  if (crypto?.randomUUID) return `step:${crypto.randomUUID()}`;
  if (!crypto?.getRandomValues) throw new Error("当前浏览器无法创建安全请求编号，请更新浏览器后重试。");
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  return `step:${id}`;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export interface BootstrapPayload {
  deployMode: "local" | "cloud";
  worlds: PublicWorldOption[];
  storyPacks: PublicStoryPackOption[];
  difficulties: PublicDifficultyOption[];
  cardPool: PublicBackgroundCard[];
  talentPointTotal: number;
  startAllocation: StartAllocationConfig;
  runtime: AdminConfigPayload["runtime"];
  limits: ProviderLimits;
}

export type GameStreamEvent =
  | {
      type: "meta";
      data: {
        branch: "start" | "step";
        runId: string;
        rawChunkCount: number;
        fromAge: number;
        toAge: number;
        tuning: StartAllocationConfig;
      };
    }
  | {
      type: "progress";
      data: {
        stage: "settling" | "rendering" | "syncing" | "committing";
        requestId?: string;
      };
    }
  | {
      type: "started";
      data: { run: PublicRunState };
    }
  | {
      type: "turn";
      data: {
        index: number;
        total: number;
        record: TurnRecord;
      };
    }
  | {
      type: "done";
      data: { run: PublicRunState; timelineChunk: PublicTimelineEntry[]; turns?: TurnRecord[] };
    }
  | { type: "error"; data: { message: string } };

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.text();
    let parsed: { error?: string; message?: string } | null = null;
    try {
      parsed = JSON.parse(body) as { error?: string; message?: string };
    } catch {
      parsed = null;
    }
    if (parsed) {
      const message = parsed.message?.trim() || parsed.error?.trim() || `HTTP ${res.status}`;
      throw new ApiError(message, res.status, parsed.error);
    }
    const fallback = body || `HTTP ${res.status}`;
    if (fallback.includes("\"error\":\"server_busy\"") || fallback.includes("服务器繁忙")) {
      throw new ApiError("服务器繁忙，请稍后重试", res.status, "server_busy");
    }
    throw new ApiError(fallback, res.status);
  }
  return (await res.json()) as T;
}

export async function fetchBootstrap(): Promise<BootstrapPayload> {
  const res = await fetch(`${API_BASE}/api/meta/bootstrap`);
  return parseJson<BootstrapPayload>(res);
}

export async function saveGameEnvironment(payload: {
  clientId: string;
  localApiKey?: string;
  localProviderConfig?: ProviderConfig;
}): Promise<GameEnvConfigResponse> {
  const res = await gameFetch("/api/game/env", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return parseJson<GameEnvConfigResponse>(res);
}

export async function fetchModelUsage(): Promise<ModelUsageSummary> {
  const res = await gameFetch("/api/game/usage");
  return parseJson<ModelUsageSummary>(res);
}

export async function fetchLocalIfs(): Promise<{ works: PublicStoryPackOption[] }> {
  return parseJson(await gameFetch("/api/game/local-if"));
}
export async function fetchLocalIf(id: string): Promise<LocalIfDetail> {
  return parseJson(await gameFetch(`/api/game/local-if/${encodeURIComponent(id)}`));
}
export async function generateLocalIf(input: LocalIfAuthoringRequest): Promise<LocalIfPreview> {
  return parseJson(await gameFetch("/api/game/local-if/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }));
}
export async function saveLocalIf(input: LocalIfPreview): Promise<LocalIfWork> {
  return parseJson(await gameFetch("/api/game/local-if", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }));
}
export async function deleteLocalIf(id: string): Promise<void> {
  const response = await gameFetch(`/api/game/local-if/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!response.ok) await parseJson(response);
}

export async function startRun(payload: {
  clientId: string;
  worldId: string;
  storyPackId: string;
  difficultyId: string;
  personaPrompt: string;
  talentPointTotal: number;
  stats: Stats;
  selectedCardIds: string[];
}): Promise<StartRunResponse> {
  const res = await gameFetch("/api/game/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return parseJson<StartRunResponse>(res);
}

export async function stepRun(payload: {
  runId: string;
  action?: StepAction;
  decision?: string;
  decisionAge?: number;
  sceneId?: string;
  sceneRevision?: number;
  survivalChoice?: SurvivalChoice;
  survivalCrisisId?: string;
  requestId?: string;
}): Promise<StepRunResponse> {
  const res = await gameFetch("/api/game/step", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return parseJson<StepRunResponse>(res);
}

async function readNdjsonStream(
  res: Response,
  onEvent: (event: GameStreamEvent) => void | Promise<void>
): Promise<void> {
  if (!res.ok) {
    const body = await res.text();
    let parsed: { error?: string; message?: string } | null = null;
    try {
      parsed = JSON.parse(body) as { error?: string; message?: string };
    } catch {
      parsed = null;
    }
    if (parsed) {
      const message = parsed.message?.trim() || parsed.error?.trim() || `HTTP ${res.status}`;
      throw new ApiError(message, res.status, parsed.error);
    }
    const fallback = body || `HTTP ${res.status}`;
    if (fallback.includes("\"error\":\"server_busy\"") || fallback.includes("服务器繁忙")) {
      throw new ApiError("服务器繁忙，请稍后重试", res.status, "server_busy");
    }
    throw new ApiError(fallback, res.status);
  }
  if (!res.body) {
    throw new Error("stream_body_missing");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let reachedEof = false;
  const dispatch = async (line: string): Promise<boolean> => {
    const event = JSON.parse(line) as GameStreamEvent;
    await onEvent(event);
    if (event.type === "error") throw new Error(event.data.message);
    return event.type === "done";
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        reachedEof = true;
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      while (true) {
        const newline = buffer.indexOf("\n");
        if (newline < 0) break;
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line && await dispatch(line)) return;
      }
    }
    const tail = buffer.trim();
    if (tail && await dispatch(tail)) return;
    throw new ApiError("连接提前中断，尚未确认本次操作完成。", 0, "stream_incomplete");
  } finally {
    // Transport cleanup must not keep an already completed operation busy.
    if (!reachedEof) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function startRunStream(
  payload: {
    clientId: string;
    worldId: string;
    storyPackId: string;
    difficultyId: string;
    personaPrompt: string;
    talentPointTotal: number;
    stats: Stats;
    selectedCardIds: string[];
  },
  onEvent: (event: GameStreamEvent) => void | Promise<void>
): Promise<void> {
  const res = await gameFetch("/api/game/start/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  await readNdjsonStream(res, onEvent);
}

export async function stepRunStream(
  payload: {
    runId: string;
    action?: StepAction;
    decision?: string;
    decisionAge?: number;
    sceneId?: string;
    sceneRevision?: number;
    survivalChoice?: SurvivalChoice;
    survivalCrisisId?: string;
    requestId?: string;
  },
  onEvent: (event: GameStreamEvent) => void | Promise<void>
): Promise<void> {
  const res = await gameFetch("/api/game/step/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  await readNdjsonStream(res, onEvent);
}

export async function fetchCurrentRun(): Promise<CurrentGameRunResponse> {
  const res = await gameFetch("/api/game/current");
  return parseJson<CurrentGameRunResponse>(res);
}

export async function fetchSaveSlots(): Promise<{ saves: SaveSlotSummary[] }> {
  const res = await gameFetch("/api/game/saves");
  return parseJson<{ saves: SaveSlotSummary[] }>(res);
}

export async function createSaveSlot(payload: { runId: string; title?: string }): Promise<CreateSaveResponse> {
  const res = await gameFetch("/api/game/saves", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return parseJson<CreateSaveResponse>(res);
}

export async function restoreSaveSlot(saveId: string): Promise<CurrentGameRunResponse> {
  const res = await gameFetch("/api/game/saves/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ saveId })
  });
  return parseJson<CurrentGameRunResponse>(res);
}

export async function recoverSaveSlot(recoveryCode: string): Promise<CurrentGameRunResponse> {
  const res = await gameFetch("/api/game/saves/recover", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recoveryCode })
  });
  return parseJson<CurrentGameRunResponse>(res);
}

export async function resetCurrentRun(): Promise<void> {
  const res = await gameFetch("/api/game/reset", { method: "POST" });
  if (!res.ok) {
    await parseJson<never>(res);
  }
}

export async function resetAnonymousGameData(): Promise<void> {
  const res = await gameFetch("/api/game/anonymous/reset", { method: "POST" });
  if (!res.ok) {
    await parseJson<never>(res);
  }
}

export async function deleteSaveSlot(saveId: string): Promise<void> {
  const res = await gameFetch(`/api/game/saves/${encodeURIComponent(saveId)}`, { method: "DELETE" });
  if (!res.ok) {
    await parseJson<never>(res);
  }
}
