import React, { useEffect, useMemo, useRef, useState } from "react";
import { statNames } from "@reroll/shared";
import type { CurrentGameRunResponse, ProviderConfig, ProviderLimits, PublicBackgroundCard, PublicRunState, PublicStoryPackOption, RunPhase, SaveSlotSummary, StartAllocationConfig, StatKey, Stats, StepAction, SurvivalChoice, TurnRecord } from "@reroll/shared";
import { SettingsPanel } from "./components/SettingsPanel";
import { StartScreen } from "./components/StartScreen";
import { EndingModal } from "./components/EndingModal";
import { CreatorPanel } from "./components/CreatorPanel";
import { Dialog } from "./components/Dialog";
import { CharacterStats } from "./components/CharacterStats";
import { PlayerStatus } from "./components/PlayerStatus";
import { FateSidebar } from "./components/FateSidebar";
import { endingSource, hasSeenEnding, rememberEnding, fameTitle } from "./lib/ending";
import { TalentArchive, type DecisionHistoryGroup } from "./components/FateArchive";
import { NarrativeAssetChanges } from "./components/NarrativeAssets";
import {
  ApiError,
  createSaveSlot,
  deleteSaveSlot,
  fetchBootstrap,
  fetchLocalIfs,
  fetchCurrentRun,
  fetchSaveSlots,
  recoverSaveSlot,
  resetAnonymousGameData,
  resetCurrentRun,
  restoreSaveSlot,
  saveGameEnvironment,
  startRunStream,
  stepRunStream,
  type GameStreamEvent
} from "./lib/api";
import { getOrCreateClientId, readLocalProviderConfig, writeLocalProviderConfig } from "./lib/localConfig";
import { currentProviderConfig } from "./lib/connection";
import { defaultPlayableWorld, isReadOnlyError, readOnlyMessage, unpublishedRunReason, userErrorMessage } from "./lib/lifeUi";

interface BootstrapState {
  deployMode: "local" | "cloud";
  worlds: Array<{ id: string; name: string; intro: string; storyPackCount?: number; playable?: boolean }>;
  storyPacks: PublicStoryPackOption[];
  difficulties: Array<{ id: string; name: string; description: string }>;
  cardPool: PublicBackgroundCard[];
  talentPointTotal: number;
  startAllocation: StartAllocationConfig;
  runtime: {
    runtimeMode: "cloud" | "local";
    cloud: ProviderConfig;
  };
  limits: ProviderLimits;
}

type MilestoneChoice = NonNullable<PublicRunState["nextMilestoneChoice"]>;
type SurvivalCrisis = NonNullable<PublicRunState["survivalCrisis"]>;
type StartOverrides = {
  stats?: Stats;
  selectedCardIds?: string[];
};

const statLabels = statNames;

const defaultStats: Stats = {
  intelligence: 0,
  charisma: 0,
  family: 0,
  fortune: 0,
  physique: 0
};
const statKeys: StatKey[] = ["intelligence", "charisma", "family", "fortune", "physique"];

function rarityClass(rarity: PublicBackgroundCard["rarity"]): string { return `rarity-${rarity}`; }

function timelineKey(t: TurnRecord): string {
  return t.turnId;
}

function formatDeltaLabel(
  stat: StatKey,
  delta: number
): string {
  const name = statLabels[stat];
  const sign = delta > 0 ? "+" : "";
  return `${name}${sign}${delta}`;
}

function extractDeltaLabels(entry: Pick<TurnRecord, "statChanges">): string[] {
  const keys: StatKey[] = ["intelligence", "charisma", "physique", "family", "fortune"];
  const labels: string[] = [];
  for (const key of keys) {
    const delta = entry.statChanges[key] ?? 0;
    if (delta !== 0) {
      labels.push(formatDeltaLabel(key, delta));
    }
  }
  return labels;
}

function outcomeLabel(outcome: PublicRunState["outcome"]): string {
  if (outcome === "dead") return "死亡";
  if (outcome === "ascended") return "飞升";
  if (outcome === "completed") return "收束";
  return "终局";
}

function endingBadgeText(run: PublicRunState): string {
  if (run.outcome === "dead") return "命数已尽";
  if (run.outcome === "ascended") return run.ascension.title?.trim() || "超凡飞升";
  if (run.outcome === "completed") return "人生收束";
  return "尘世落幕";
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = (): void => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function formatSaveTime(updatedAt: number): string {
  return new Date(updatedAt).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function makeStepRequestId(runId: string, action: StepAction, nonce: number, decision?: string): string {
  const decisionPart = decision ?? "none";
  return `${runId}:${action}:${decisionPart}:${nonce}`;
}

export default function App(): React.JSX.Element {
  const [bootstrap, setBootstrap] = useState<BootstrapState | null>(null);
  const [worldId, setWorldId] = useState("ancient");
  const [storyPackId, setStoryPackId] = useState("");
  const [difficultyId, setDifficultyId] = useState("standard");
  const [personaPrompt, setPersonaPrompt] = useState("");
  const [selectedCards, setSelectedCards] = useState<string[]>([]);
  const [stats, setStats] = useState<Stats>(defaultStats);
  const [run, setRun] = useState<PublicRunState | null>(null);
  const [status, setStatus] = useState("初始化中...");
  const [showSettings, setShowSettings] = useState(false);
  const [startStep, setStartStep] = useState<"route" | "character">("route");
  const [showCreator, setShowCreator] = useState(false);
  const [localWorks, setLocalWorks] = useState<PublicStoryPackOption[]>([]);
  const [libraryError, setLibraryError] = useState("");
  const [envReady, setEnvReady] = useState(false);
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [readOnlyRuns, setReadOnlyRuns] = useState<Record<string, string>>({});
  const [turns, setTurns] = useState<TurnRecord[]>([]);
  const [showEndingModal, setShowEndingModal] = useState(false);
  const [showBusyModal, setShowBusyModal] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [saveSlots, setSaveSlots] = useState<SaveSlotSummary[]>([]);
  const [saveTitle, setSaveTitle] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [issuedRecoveryCode, setIssuedRecoveryCode] = useState("");
  const [saveWorking, setSaveWorking] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [showFateArchive, setShowFateArchive] = useState(false);
  const [archiveCollapsed, setArchiveCollapsed] = useState(false);
  const [showCharacter, setShowCharacter] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [expandedOriginIds, setExpandedOriginIds] = useState<Set<string>>(() => new Set());
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const followLatestTimelineRef = useRef(true);
  const isGeneratingRef = useRef(false);
  const runRef = useRef<PublicRunState | null>(null);
  const requestNonceRef = useRef(0);
  const [flippedCards, setFlippedCards] = useState<Record<string, boolean>>({});
  const isMobile = useMediaQuery("(max-width: 720px)");
  const isCompactArchive = useMediaQuery("(max-width: 1050px)");

  const timeline = turns;
  const endingIdentity = run ? endingSource(run, turns.at(-1)?.turnId) : undefined;
  useEffect(() => {
    if (!endingIdentity || hasSeenEnding(endingIdentity)) return;
    rememberEnding(endingIdentity);
    setAutoAdvance(false);
    setShowEndingModal(true);
  }, [endingIdentity]);
  const allStoryPacks = useMemo(() => [...(bootstrap?.storyPacks ?? []), ...localWorks], [bootstrap, localWorks]);
  const availableStoryPacks = useMemo(() => allStoryPacks.filter(pack => pack.worldId === worldId), [allStoryPacks, worldId]);
  const selectedStoryPack = useMemo(
    () => availableStoryPacks.find((pack) => pack.id === storyPackId),
    [availableStoryPacks, storyPackId]
  );
  const readOnlyReason = run ? readOnlyRuns[run.runId] ?? (bootstrap ? unpublishedRunReason(run, allStoryPacks) : undefined) : undefined;
  const visibleAssets = turns.length ? turns[turns.length - 1].narrativeAssetsSnapshot : run?.narrativeAssets;
  const activeDecision = useMemo<MilestoneChoice | undefined>(() => (
    run?.pendingChoice || run?.survivalCrisis ? undefined : run?.nextMilestoneChoice ?? [...turns].reverse().find((turn) => turn.choice && !turn.choiceOutcome)?.choice
  ), [turns, run?.nextMilestoneChoice, run?.pendingChoice, run?.survivalCrisis]);
  const showActiveDecision = Boolean(activeDecision && (phaseOf(run) === "waiting_decision" || isGenerating));
  const activeSurvivalCrisis: SurvivalCrisis | undefined = run?.survivalCrisis;
  const activeDecisionKey = activeDecision ? milestoneChoiceKey(activeDecision) : undefined;
  const pendingDecisionNarrative = activeDecisionKey ? [...turns].reverse().find(turn => turn.choice && !turn.choiceOutcome && milestoneChoiceKey(turn.choice) === activeDecisionKey)?.narrative : undefined;
  const decisionHistory = useMemo<DecisionHistoryGroup[]>(() => {
    const entriesByChoice = new Map<string, {
      id: string;
      sequence: number;
      age: number;
      ageStageLabel: string;
      background: string;
      choiceLabel: string;
      choiceDescription: string;
      rollLabels: string[];
    }>();
    for (const turn of [...turns].sort((left, right) => left.sequence - right.sequence)) {
      if (!turn.choice || !turn.choiceOutcome) continue;
      const choiceKey = milestoneChoiceKey(turn.choice);
      entriesByChoice.set(choiceKey, {
        id: choiceKey,
        sequence: turn.sequence,
        age: turn.age,
        ageStageLabel: turn.ageStage.label,
        background: turn.choice.background ?? "",
        choiceLabel: turn.choiceOutcome.label,
        choiceDescription: turn.choiceOutcome.description,
        rollLabels: extractDeltaLabels(turn)
      });
    }
    const entries = [...entriesByChoice.values()].sort((left, right) => left.sequence - right.sequence);
    const groups: DecisionHistoryGroup[] = [];
    for (const entry of entries) {
      const group = groups.find((candidate) => candidate.age === entry.age && candidate.ageStageLabel === entry.ageStageLabel);
      const decision = {
        id: entry.id,
        background: entry.background,
        choiceLabel: entry.choiceLabel,
        choiceDescription: entry.choiceDescription,
        rollLabels: entry.rollLabels
      };
      if (group) group.entries.push(decision);
      else groups.push({ age: entry.age, ageStageLabel: entry.ageStageLabel, entries: [decision] });
    }
    return groups;
  }, [turns]);

  function closeFateArchive(): void {
    setShowFateArchive(false);
  }

  function openPanel(panel: "character" | "archive" | "more"): void {
    setShowCharacter(panel === "character");
    setShowFateArchive(panel === "archive");
    setShowMore(panel === "more");
  }

  useEffect(() => {
    if (!isMobile) { setShowFateArchive(false); setShowMore(false); }
    if (!isCompactArchive) setShowCharacter(false);
  }, [isCompactArchive, isMobile]);

  useEffect(() => {
    setShowFateArchive(false);
    setArchiveCollapsed(false);
    setShowCharacter(false);
    setShowMore(false);
  }, [run?.runId]);

  const [localApiKey, setLocalApiKey] = useState("");
  const [localProvider, setLocalProvider] = useState<ProviderConfig>({
    provider: "openai-compatible",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    apiPath: "/chat/completions",
    temperature: 0.9,
    maxTokens: 18240,
    timeoutMs: 45000,
    reasoningEffort: "minimal",
  });

  const clientId = useMemo(() => getOrCreateClientId(), []);

  function isServerBusyError(error: unknown): boolean {
    if (error instanceof ApiError) {
      return error.status === 503 || error.code === "server_busy" || error.message.includes("服务器繁忙");
    }
    return error instanceof Error && error.message.includes("服务器繁忙");
  }

  useEffect(() => {
    async function init() {
      try {
        const boot = await fetchBootstrap();
        setBootstrap(boot);
        if (boot.deployMode === "local") void refreshLocalWorks().catch(() => undefined);
        setWorldId(defaultPlayableWorld(boot.worlds, boot.storyPacks, "ancient"));
        setDifficultyId(boot.difficulties[0]?.id ?? "standard");

        const localCfg = readLocalProviderConfig();
        setLocalProvider(currentProviderConfig(localCfg ?? boot.runtime.cloud, boot.runtime.cloud));

        const current = await fetchCurrentRun();
        let connectionError = "";
        if (boot.deployMode === "cloud") {
          try { await prepareCloudConnection(); current.environmentReady = true; }
          catch { current.environmentReady = false; connectionError = "云端会话准备失败，请在设置中重试连接。"; }
        }
        if (!restoreCurrentRun(current)) setStatus(current.environmentReady ? "选一条路线，开启新的人生。" : "开始前请先连接模型服务。");
        if (connectionError) setStatus(connectionError);
      } catch {
        setStatus("服务暂不可用，请稍后刷新页面。");
      }
    }
    void init();
  }, []);

  async function refreshBootstrapForReplay(freshAnonymousStart = false): Promise<void> {
    try {
      const boot = await fetchBootstrap();
      setBootstrap(boot);
      setWorldId((prev) => freshAnonymousStart
        ? defaultPlayableWorld(boot.worlds, boot.storyPacks, "ancient")
        : defaultPlayableWorld(boot.worlds, boot.storyPacks, prev));
      setDifficultyId((prev) => freshAnonymousStart
        ? (boot.difficulties[0]?.id ?? prev)
        : (boot.difficulties.some((difficulty) => difficulty.id === prev) ? prev : (boot.difficulties[0]?.id ?? prev)));
    } catch {
      setStatus("开局配置暂不可用，请稍后重试。");
    }
  }

  async function refreshLocalWorks(): Promise<void> {
    try { setLocalWorks((await fetchLocalIfs()).works); setLibraryError(""); }
    catch (error) { setLibraryError(userErrorMessage(error, "本地作品库暂时无法读取。")); throw error; }
  }

  async function selectLocalWork(work: PublicStoryPackOption): Promise<void> {
    if (run && !run.ended && !window.confirm("当前人生仍在进行。建议先返回存档，再开始新的人生。确定放下当前人生并重开吗？")) return;
    if (run && !await resetRun()) throw new Error("暂时无法切换人生，请重试。");
    setLocalWorks(previous => previous.some(item => item.id === work.id) ? previous : [work, ...previous]);
    setWorldId(work.worldId); setStoryPackId(work.id); setStartStep("character"); setShowCreator(false);
    setStatus("本地作品已选定，请准备角色。" );
  }

  useEffect(() => {
    const container = timelineRef.current;
    if (!container || !followLatestTimelineRef.current) return;
    const pending = container.querySelector<HTMLElement>("[data-pending-choice], .survival-dock");
    container.scrollTop = pending
      ? container.scrollTop + pending.getBoundingClientRect().top - container.getBoundingClientRect().top - 8
      : container.scrollHeight;
  }, [timeline, activeDecisionKey, activeSurvivalCrisis?.id, run?.phase]);

  useEffect(() => {
    isGeneratingRef.current = isGenerating;
  }, [isGenerating]);

  useEffect(() => {
    runRef.current = run;
  }, [run]);

  useEffect(() => {
    if (!bootstrap) return;
    setStoryPackId((current) => availableStoryPacks.some((pack) => pack.id === current) ? current : "");
  }, [bootstrap, availableStoryPacks]);

  useEffect(() => {
    if (!run && !selectedStoryPack) setStartStep("route");
  }, [run, selectedStoryPack]);

  const canStart = useMemo(() => {
    if (!bootstrap || !envReady) return false;
    if (!availableStoryPacks.some((pack) => pack.id === storyPackId)) return false;
    if (personaPrompt.trim().length < 4) return false;
    const allocated =
      stats.intelligence + stats.charisma + stats.physique + stats.family + stats.fortune;
    if (allocated < bootstrap.startAllocation.talentPointMin || allocated > bootstrap.startAllocation.talentPointMax) return false;
    if (allocated !== bootstrap.talentPointTotal) return false;
    if (
      selectedCards.length < bootstrap.startAllocation.selectedCardMin ||
      selectedCards.length > bootstrap.startAllocation.selectedCardMax
    ) return false;
    return true;
  }, [availableStoryPacks, bootstrap, envReady, personaPrompt, selectedCards, stats, storyPackId]);
  const canRandomStart = useMemo(() => {
    if (!bootstrap || !envReady) return false;
    if (!availableStoryPacks.some((pack) => pack.id === storyPackId)) return false;
    if (personaPrompt.trim().length < 4) return false;
    return bootstrap.cardPool.length >= bootstrap.startAllocation.selectedCardMin;
  }, [availableStoryPacks, bootstrap, envReady, personaPrompt, storyPackId]);

  function resetPendingFlowState(): void {
    // Streamed turns are already committed by the server; there is no client-side reveal queue.
  }

  function restoreCurrentRun(payload: CurrentGameRunResponse): boolean {
    setEnvReady(payload.environmentReady);
    const restored = payload.run;
    if (!restored) return false;
    resetPendingFlowState();
    followLatestTimelineRef.current = true;
    setTurns(payload.turns ?? payload.timeline.map((entry, index) => ({
      turnId: entry.entryId,
      sequence: index + 1,
      kind: entry.kind,
      ageFrom: entry.ageFrom,
      age: entry.age,
      ageStage: entry.ageStage,
      narrative: entry.narrative,
      statChanges: entry.statChanges,
      statsSnapshot: restored.stats,
      itemsSnapshot: restored.items,
      fameSnapshot: restored.fame,
      createdAt: 0
    })));
    setRun(restored);
    runRef.current = restored;
    setWorldId(restored.worldId);
    setStoryPackId(restored.storyPack?.id ?? "");
    setDifficultyId(restored.difficultyId);
    setPersonaPrompt(restored.personaPrompt);
    setStats(restored.stats);
    setSelectedCards(restored.cards.map((card) => card.id));
    setFlippedCards(buildFlippedCards(restored.cards.map((card) => card.id)));
    setAutoAdvance(false);
    setShowEndingModal(false);
    setStatus(payload.environmentReady ? "已恢复本局人生。" : "已恢复本局人生，请在设置中连接模型服务。");
    return true;
  }

  function appendTurn(record: TurnRecord): void {
    setTurns((previous) => {
      const incomingChoiceKey = record.choice ? milestoneChoiceKey(record.choice) : undefined;
      const settled = incomingChoiceKey && record.choiceOutcome
        ? previous.map((item) => item.choice && milestoneChoiceKey(item.choice) === incomingChoiceKey && !item.choiceOutcome
          ? { ...item, choiceOutcome: record.choiceOutcome }
          : item)
        : previous;
      const existingIndex = settled.findIndex((item) => item.turnId === record.turnId);
      if (existingIndex < 0) return [...settled, record];
      return settled.map((item, index) => index === existingIndex ? record : item);
    });
  }

  function phaseOf(runState: PublicRunState | null): RunPhase {
    if (!runState) return "ready";
    return (runState.phase ?? (runState.ended ? "ended" : "ready")) as RunPhase;
  }

  function currentDisplayedAge(runState: PublicRunState | null): number {
    const lastTimelineAge = timeline.length > 0 ? timeline[timeline.length - 1]?.age : undefined;
    if (typeof lastTimelineAge === "number") return lastTimelineAge;
    return runState?.revealedAge ?? runState?.age ?? 0;
  }

  function canAdvance(runState: PublicRunState | null): boolean {
    if (!runState || !envReady) return false;
    if (readOnlyRuns[runState.runId] || (bootstrap && unpublishedRunReason(runState, allStoryPacks))) return false;
    if (runState.goalCompletion && !runState.goalCompletion.continued) return false;
    if (runState.pendingChoice) return true;
    if (runState.opening?.status === "pending") return false;
    const runPhase = phaseOf(runState);
    return runPhase === "ready";
  }

  function recordReadOnlyError(error: unknown, runId = runRef.current?.runId): boolean {
    if (!isReadOnlyError(error) || !runId) return false;
    setReadOnlyRuns(previous => ({ ...previous, [runId]: readOnlyMessage }));
    setAutoAdvance(false);
    setStatus(readOnlyMessage);
    return true;
  }

  async function runStepGeneration(
    decision?: string,
    decisionAgeOverride?: number,
    survivalChoice?: SurvivalChoice,
    survivalCrisisId?: string,
    lifeAction?: "continue_life" | "finish_life"
  ): Promise<void> {
    const currentRun = runRef.current;
    if (!currentRun) return;
    if (readOnlyRuns[currentRun.runId] || (bootstrap && unpublishedRunReason(currentRun, allStoryPacks))) return;
    if (isGeneratingRef.current) return;
    isGeneratingRef.current = true;
    setIsGenerating(true);
    try {
      await stepRunStream(
        survivalChoice
          ? {
              runId: currentRun.runId,
              action: "resolve_survival",
              survivalChoice,
              survivalCrisisId,
              requestId: makeStepRequestId(
                currentRun.runId,
                "resolve_survival",
                ++requestNonceRef.current,
                survivalChoice
              )
            }
          : decision
          ? {
              runId: currentRun.runId,
              action: "decide",
              decision,
              decisionAge: typeof decisionAgeOverride === "number"
                ? decisionAgeOverride
                : (activeDecision?.age ?? currentRun.age),
              sceneId: activeDecision?.sceneId,
              sceneRevision: activeDecision?.revision,
              requestId: makeStepRequestId(
                currentRun.runId,
                "decide",
                ++requestNonceRef.current,
                decision
              )
            }
          : {
              runId: currentRun.runId,
              action: lifeAction ?? "consume",
              requestId: makeStepRequestId(
                currentRun.runId,
                lifeAction ?? "consume",
                ++requestNonceRef.current
              )
            },
        async (event: GameStreamEvent) => {
          if (event.type === "progress") {
            const progressText = {
              settling: "正在结算这段经历的变化...",
              rendering: "正在书写这段经历...",
              syncing: "正在整理人物与故事脉络...",
              committing: "正在保存人生记录..."
            } as const;
            setStatus(progressText[event.data.stage]);
            return;
          }
          if (event.type === "turn") {
            appendTurn(event.data.record);
            setStatus(event.data.record.decisionResult?.status === "rendered" ? "结果已写就，正在结算变化..." : `人生推进中...(${event.data.index + 1}/${event.data.total})`);
            return;
          }
          if (event.type === "done") {
            if (event.data.turns) setTurns(event.data.turns);
            setRun(event.data.run);
            runRef.current = event.data.run;
            if (event.data.run.ended || phaseOf(event.data.run) === "ended") {
              setStatus("本局结束。");
            } else if (event.data.run.survivalCrisis && phaseOf(event.data.run) === "waiting_decision") {
              setStatus("命悬一线，请作出求生选择。");
            } else if (event.data.run.nextMilestoneChoice && phaseOf(event.data.run) === "waiting_decision") {
              setStatus("新的抉择出现。");
            } else {
              setStatus("已就绪，继续这段人生。");
            }
            return;
          }
          if (event.type === "error") {
            throw new Error(event.data.message);
          }
        }
      );
    } catch (error) {
      setAutoAdvance(false);
      if (!recordReadOnlyError(error, currentRun.runId)) setStatus(userErrorMessage(error, "暂时无法完成这段经历，可以从已保存处重试。"));
      throw error;
    } finally {
      isGeneratingRef.current = false;
      setIsGenerating(false);
    }
  }

  function changeStat(key: StatKey, delta: number): void {
    setStats((prev) => {
      const next = { ...prev };
      if (delta > 0) {
        const allocated =
          prev.intelligence + prev.charisma + prev.physique + prev.family + prev.fortune;
        const total = bootstrap?.talentPointTotal ?? 0;
        if (allocated >= total) return prev;
      }
      const candidate = Math.max(0, Math.min(10, next[key] + delta));
      if (candidate === next[key]) return prev;
      next[key] = candidate;
      return next;
    });
  }

  function toggleCard(id: string): void {
    setSelectedCards((prev) => {
      const maxCards = bootstrap?.startAllocation.selectedCardMax ?? 3;
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= maxCards) return prev;
      return [...prev, id];
    });
  }

  function flipCard(id: string): void {
    setFlippedCards((prev) => ({ ...prev, [id]: true }));
  }

  function createRandomStats(totalPoints: number): Stats {
    const next = { ...defaultStats };
    let remaining = totalPoints;
    while (remaining > 0) {
      const available = statKeys.filter((key) => next[key] < 10);
      if (available.length === 0) break;
      const picked = available[Math.floor(Math.random() * available.length)];
      next[picked] += 1;
      remaining -= 1;
    }
    return next;
  }

  function pickRandomCardIds(): string[] {
    if (!bootstrap) return [];
    const maxCards = Math.min(bootstrap.startAllocation.selectedCardMax, bootstrap.cardPool.length);
    const minCards = Math.min(bootstrap.startAllocation.selectedCardMin, maxCards);
    const count = Math.max(minCards, maxCards);
    return [...bootstrap.cardPool]
      .sort(() => Math.random() - 0.5)
      .slice(0, count)
      .map((card) => card.id);
  }

  function buildFlippedCards(cardIds: string[]): Record<string, boolean> {
    return cardIds.reduce<Record<string, boolean>>((acc, id) => {
      acc[id] = true;
      return acc;
    }, {});
  }

  async function prepareCloudConnection(): Promise<void> {
    setConnectionBusy(true);
    try {
      await saveGameEnvironment({ clientId });
      setEnvReady(true);
    } catch (error) {
      setEnvReady(false);
      throw error;
    } finally { setConnectionBusy(false); }
  }

  async function saveConnection(apiKey: string, provider: ProviderConfig): Promise<void> {
    const config = currentProviderConfig(provider);
    setConnectionBusy(true);
    try {
      await saveGameEnvironment({ clientId, localApiKey: apiKey, localProviderConfig: config });
      setLocalApiKey(apiKey); setLocalProvider(config);
      try { writeLocalProviderConfig(config); } catch { /* The active session remains usable when browser storage is unavailable. */ }
      setEnvReady(true);
      setStatus("模型连接已保存。");
    } finally { setConnectionBusy(false); }
  }

  async function refreshSaveSlots(): Promise<void> {
    const response = await fetchSaveSlots();
    setSaveSlots(response.saves);
  }

  async function openSaveManager(): Promise<void> {
    setRecoveryCode("");
    setIssuedRecoveryCode("");
    setShowSaveModal(true);
    try {
      await refreshSaveSlots();
    } catch {
      setStatus("存档列表暂不可用，请稍后重试。");
    }
  }

  async function saveCurrentRun(): Promise<void> {
    if (!run || saveWorking || isStreaming || isGenerating) return;
    setSaveWorking(true);
    try {
      const created = await createSaveSlot({ runId: run.runId, title: saveTitle.trim() || undefined });
      setIssuedRecoveryCode(created.recoveryCode);
      setSaveTitle("");
      await refreshSaveSlots();
      setStatus("当前人生已存档。");
    } catch {
      setStatus("存档失败，请稍后重试。");
    } finally {
      setSaveWorking(false);
    }
  }

  async function restoreSavedRun(saveId: string): Promise<void> {
    if (saveWorking) return;
    setSaveWorking(true);
    try {
      const restored = await restoreSaveSlot(saveId);
      if (!restoreCurrentRun(restored)) throw new Error("save_restore_empty");
      setShowSaveModal(false);
    } catch {
      setStatus("恢复存档失败，请稍后重试。");
    } finally {
      setSaveWorking(false);
    }
  }

  async function recoverSavedRun(): Promise<void> {
    if (!recoveryCode.trim() || saveWorking) return;
    setSaveWorking(true);
    try {
      const restored = await recoverSaveSlot(recoveryCode.trim());
      if (!restoreCurrentRun(restored)) throw new Error("save_recovery_empty");
      setShowSaveModal(false);
    } catch {
      setStatus("恢复码无效或存档已过期。");
    } finally {
      setSaveWorking(false);
    }
  }

  async function removeSaveSlot(saveId: string): Promise<void> {
    if (saveWorking) return;
    setSaveWorking(true);
    try {
      await deleteSaveSlot(saveId);
      await refreshSaveSlots();
      setStatus("存档已删除。");
    } catch {
      setStatus("删除存档失败，请稍后重试。");
    } finally {
      setSaveWorking(false);
    }
  }

  async function onStart(overrides?: StartOverrides): Promise<void> {
    if (!bootstrap) return;
    if (isStreaming || isGenerating) return;
    if (!envReady || !selectedStoryPack || personaPrompt.trim().length < 4) return;
    const startStats = overrides?.stats ?? stats;
    const startSelectedCards = overrides?.selectedCardIds ?? selectedCards;
    try {
      setIsStreaming(true);
      resetPendingFlowState();
      setStatus("人生推进中...");
      await startRunStream({
        clientId,
        worldId,
        storyPackId,
        difficultyId,
        personaPrompt,
        talentPointTotal: bootstrap.talentPointTotal,
        stats: startStats,
        selectedCardIds: startSelectedCards
      }, async (event: GameStreamEvent) => {
        if (event.type === "meta") {
          setStatus("正在开启这一世...");
          return;
        }
        if (event.type === "started") {
          setRun(event.data.run);
          runRef.current = event.data.run;
          setTurns([]);
          setExpandedOriginIds(new Set());
          setStatus(event.data.run.opening?.status === "pending" ? "身世正在显现..." : "角色已开局。");
          return;
        }
        if (event.type === "turn") {
          appendTurn(event.data.record);
          setStatus(`人生推进中...(${event.data.index + 1}/${event.data.total})`);
          return;
        }
        if (event.type === "done") {
          if (event.data.turns) setTurns(event.data.turns);
          const mergedRun = event.data.run;
          const mergedPhase = phaseOf(mergedRun);
          setRun(mergedRun);
          runRef.current = mergedRun;
          if (mergedPhase === "ended") {
            setStatus("本局结束。");
          } else if (mergedRun.nextMilestoneChoice && mergedPhase === "waiting_decision") {
            setStatus("新的抉择出现。");
          } else {
            setStatus("已就绪，继续这段人生。");
          }
          return;
        }
        if (event.type === "error") {
          throw new Error(event.data.message);
        }
      });
    } catch (error) {
      if (isServerBusyError(error)) {
        setAutoAdvance(false);
        setShowBusyModal(true);
        setStatus("服务器繁忙，请稍后重试。");
      } else {
        setStatus(userErrorMessage(error, "开局暂不可用，请检查模型连接后重试。"));
      }
    } finally {
      setIsStreaming(false);
    }
  }

  async function onRandomStart(): Promise<void> {
    if (!bootstrap) return;
    if (isStreaming || isGenerating) return;
    if (!envReady) {
      setStatus("请先在设置中连接模型服务。");
      return;
    }
    if (personaPrompt.trim().length < 4) {
      setStatus("请先填写至少四个字的人设提示词。");
      return;
    }
    const randomStats = createRandomStats(bootstrap.talentPointTotal);
    const allocated = statKeys.reduce((sum, key) => sum + randomStats[key], 0);
    if (allocated !== bootstrap.talentPointTotal) {
      setStatus("天赋点超过当前单项上限，无法随机分配。");
      return;
    }
    const randomCardIds = pickRandomCardIds();
    if (randomCardIds.length < bootstrap.startAllocation.selectedCardMin) {
      setStatus("可用天赋卡不足，无法随机开局。");
      return;
    }
    setStats(randomStats);
    setSelectedCards(randomCardIds);
    setFlippedCards(buildFlippedCards(randomCardIds));
    await onStart({ stats: randomStats, selectedCardIds: randomCardIds });
  }

  async function onAdvance(): Promise<void> {
    if (!run) return;
    if (isStreaming) return;
    if (!canAdvance(run)) {
      setAutoAdvance(false);
      return;
    }
    const runPhase = phaseOf(run);
    if (runPhase === "ended") {
      setStatus("本局已结束。");
      return;
    }
    if ((activeDecision || activeSurvivalCrisis) && runPhase === "waiting_decision") {
      setStatus("请先完成当前抉择。");
      return;
    }
    try {
      setStatus(run.pendingChoice ? "继续完成上次抉择..." : "推进年份中...");
      if (isGeneratingRef.current) {
        setStatus("等待命运流转中...");
        return;
      }
      await runStepGeneration();
    } catch (error) {
      setAutoAdvance(false);
      if (isServerBusyError(error)) {
        setAutoAdvance(false);
        setShowBusyModal(true);
        setStatus("服务器繁忙，请稍后重试。");
      } else if (!recordReadOnlyError(error)) setStatus(userErrorMessage(error, "暂时无法推进，请稍后重试。"));
    }
  }

  async function onDecision(decision: string): Promise<void> {
    if (!run || readOnlyReason || !envReady || connectionBusy) return;
    if (isStreaming || isGeneratingRef.current) return;
    const currentRun = run;
    const decisionAge = activeDecision?.age ?? currentRun.age;
    const choice = activeDecision;
    const option = choice?.options.find((option) => option.id === decision);
    if (!choice || !option) return;
    followLatestTimelineRef.current = true;
    try {
      resetPendingFlowState();
      setTurns((previous) => previous.map((record) => record.choice && milestoneChoiceKey(record.choice) === milestoneChoiceKey(choice)
        ? { ...record, choiceOutcome: { optionId: option.id, label: option.label, description: option.description, status: "selected" } }
        : record));
      const optimisticRun: PublicRunState = {
        ...currentRun,
        nextMilestoneChoice: undefined,
        phase: "generating",
        pendingChoice: { choice, optionId: option.id, status: "selected" }
      };
      setRun(optimisticRun);
      runRef.current = optimisticRun;
      setStatus("命运流转中...");
      await runStepGeneration(decision, decisionAge);
    } catch (error) {
      // The server may already have saved the roll or prose. Restore that progress,
      // rather than reverting a committed selection to an unanswered question.
      try { restoreCurrentRun(await fetchCurrentRun()); } catch { /* Keep the visible selected action for retry. */ }
      setAutoAdvance(false);
      if (isServerBusyError(error)) {
        setAutoAdvance(false);
        setShowBusyModal(true);
        setStatus("服务器繁忙，请稍后重试。");
      } else if (!recordReadOnlyError(error)) setStatus(userErrorMessage(error, "暂时无法完成结算，点击继续推进可从已保存处继续。"));
    }
  }

  async function onSurvivalChoice(choice: SurvivalChoice): Promise<void> {
    if (!run || readOnlyReason || !envReady || connectionBusy || !activeSurvivalCrisis || isStreaming || isGeneratingRef.current) return;
    const currentRun = run;
    followLatestTimelineRef.current = true;
    try {
      resetPendingFlowState();
      const optimisticRun: PublicRunState = {
        ...currentRun,
        survivalCrisis: undefined,
        phase: "generating"
      };
      setRun(optimisticRun);
      runRef.current = optimisticRun;
      setStatus("在生死之间挣扎...");
      await runStepGeneration(undefined, undefined, choice, activeSurvivalCrisis.id);
    } catch (error) {
      setRun(currentRun);
      runRef.current = currentRun;
      setAutoAdvance(false);
      if (isServerBusyError(error)) {
        setAutoAdvance(false);
        setShowBusyModal(true);
        setStatus("服务器繁忙，请稍后重试。");
      } else if (!recordReadOnlyError(error)) setStatus(userErrorMessage(error, "暂时无法完成求生抉择，请稍后重试。"));
    }
  }

  async function onGenerateOpening(): Promise<void> {
    const currentRun = runRef.current;
    if (!currentRun || readOnlyReason || !envReady || connectionBusy || currentRun.opening?.status !== "pending" || isStreaming || isGeneratingRef.current) return;
    isGeneratingRef.current = true;
    setIsGenerating(true);
    setStatus("身世正在显现...");
    try {
      await stepRunStream({
        runId: currentRun.runId,
        action: "generate_opening",
        requestId: makeStepRequestId(currentRun.runId, "generate_opening", ++requestNonceRef.current)
      }, async (event: GameStreamEvent) => {
        if (event.type === "turn") {
          appendTurn(event.data.record);
          return;
        }
        if (event.type === "done") {
          if (event.data.turns) setTurns(event.data.turns);
          setRun(event.data.run);
          runRef.current = event.data.run;
          setStatus("身世已写就。");
          return;
        }
        if (event.type === "error") throw new Error(event.data.message);
      });
    } catch (error) {
      if (!recordReadOnlyError(error, currentRun.runId)) setStatus(userErrorMessage(error, "暂时无法写就身世，请稍后重试。"));
    } finally {
      isGeneratingRef.current = false;
      setIsGenerating(false);
    }
  }

  async function onLifeAction(action?: "continue_life" | "finish_life"): Promise<void> {
    if (readOnlyReason || !envReady || connectionBusy) return;
    try { await runStepGeneration(undefined, undefined, undefined, undefined, action); }
    catch (error) {
      if (!recordReadOnlyError(error)) setStatus(userErrorMessage(error, "暂时无法完成，可以从已保存处重试。"));
    }
  }

  async function resetRun(): Promise<boolean> {
    if (isStreaming || isGenerating || saveWorking) return false;
    try {
      await resetCurrentRun();
    } catch {
      setStatus("重置失败，请稍后重试。");
      return false;
    }
    setRun(null);
    setStartStep("route");
    runRef.current = null;
    setSelectedCards([]);
    setFlippedCards({});
    setStats(defaultStats);
    setTurns([]);
    setExpandedOriginIds(new Set());
    followLatestTimelineRef.current = true;
    resetPendingFlowState();
    setShowEndingModal(false);
    setAutoAdvance(false);
    setStatus(envReady ? "已重开本局，可以开始新的人生。" : "选择路线后，在设置中连接模型即可开局。");
    void refreshBootstrapForReplay();
    return true;
  }

  async function resetAnonymousSave(): Promise<void> {
    if (isStreaming || isGenerating || saveWorking) return;
    const confirmed = window.confirm("这会删除当前匿名档案中的全部人生、存档、抉择分岔和恢复码，且无法恢复。模型配置会保留。确定继续吗？");
    if (!confirmed) return;

    setSaveWorking(true);
    try {
      await resetAnonymousGameData();
      setRun(null);
      setStartStep("route");
      runRef.current = null;
      setPersonaPrompt("");
      setStoryPackId("");
      setSelectedCards([]);
      setFlippedCards({});
      setStats(defaultStats);
      setTurns([]);
      setExpandedOriginIds(new Set());
      setSaveSlots([]);
      setSaveTitle("");
      setRecoveryCode("");
      setIssuedRecoveryCode("");
      followLatestTimelineRef.current = true;
      resetPendingFlowState();
      setShowSaveModal(false);
      setShowEndingModal(false);
      setAutoAdvance(false);
      setStatus(envReady ? "匿名存档已重置，可以开始新的人生。" : "匿名存档已重置，开始前请连接模型服务。");
      void refreshBootstrapForReplay(true);
    } catch {
      setStatus("匿名存档重置失败，请稍后重试。");
    } finally {
      setSaveWorking(false);
    }
  }

  async function playAgain(): Promise<void> {
    if (await resetRun()) {
      setStatus(envReady ? "再来一把！可以开始新的人生。" : "再来一把！开始前请连接模型服务。");
    }
  }

  useEffect(() => {
    if (!autoAdvance || showCreator || showEndingModal) return;
    if (!run) return;
    if (readOnlyReason || run.ended || phaseOf(run) === "ended") {
      setAutoAdvance(false);
      return;
    }
    if (isStreaming || isGenerating || connectionBusy || !envReady) return;

    let action: (() => Promise<void>) | undefined;
    if ((activeDecision || activeSurvivalCrisis) && phaseOf(run) === "waiting_decision") {
      setStatus("自动流转已暂停，等待你的抉择。");
      return;
    } else if (canAdvance(run)) {
      action = onAdvance;
    } else {
      setAutoAdvance(false);
      return;
    }

    if (!action) {
      setAutoAdvance(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void action();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [autoAdvance, showCreator, showEndingModal, readOnlyReason, run, timeline.length, activeDecision, activeSurvivalCrisis, isStreaming, isGenerating, connectionBusy, envReady]);

  const canEnableAutoAdvance = Boolean(run && !readOnlyReason && !run.ended && canAdvance(run));

  if (!bootstrap) {
    return <main className="app"><p>{status}</p></main>;
  }

  return (
    <main className={`app game-shell world-${run?.worldId ?? worldId}${run ? " is-playing" : " is-starting"}${showCreator ? " is-creating" : ""}`}>
      <header className="topbar">
        <button className="icon-action" onClick={() => setShowSettings(true)} title="本局设置" aria-label="本局设置">⚙</button>
        <h1>人生重开器</h1>
        <div className="topbar-actions desktop-toolbar">
          {bootstrap.deployMode === "local" ? <button className="ghost creator-trigger" disabled={isStreaming || isGenerating} onClick={() => { setShowCreator(true); setAutoAdvance(false); void refreshLocalWorks().catch(() => undefined); }}>创作广场</button> : null}
          {run ? <label className={`auto-flow-toggle ${autoAdvance ? "active" : ""}`}>
            <input
              type="checkbox"
              checked={autoAdvance}
              disabled={!autoAdvance && !canEnableAutoAdvance}
              onChange={(e) => setAutoAdvance(e.target.checked)}
            />
            自动流转
          </label> : null}
          <button className="icon-action" disabled={isStreaming || isGenerating} onClick={() => void openSaveManager()} title="存档" aria-label="存档">▣</button>
          {run ? <button className="icon-action" disabled={isStreaming || isGenerating || saveWorking} onClick={() => void resetRun()} title="重开本局" aria-label="重开本局">↻</button> : null}
        </div>
        <button className="icon-action mobile-save-trigger" disabled={isStreaming || isGenerating} onClick={() => void openSaveManager()} title="存档" aria-label="存档"><span aria-hidden="true">💾</span></button>
        <button className="icon-action mobile-more-trigger" onClick={() => openPanel("more")} aria-label="更多操作" aria-haspopup="dialog" aria-expanded={showMore}>⋯</button>
      </header>

      {bootstrap.deployMode === "local" ? <div className="game-content" hidden={!showCreator}>
        <CreatorPanel active={showCreator} worlds={bootstrap.worlds} initialWorldId={worldId} works={localWorks} envReady={envReady}
          libraryError={libraryError} onRefresh={refreshLocalWorks} onSelect={selectLocalWork}
          onSettings={() => setShowSettings(true)} onClose={() => setShowCreator(false)} />
      </div> : null}
      <div className="game-content" hidden={showCreator}>
	        {!run ? (
            <StartScreen step={startStep} onStep={setStartStep} worlds={bootstrap.worlds.map(world => ({...world,
              storyPackCount: allStoryPacks.filter(pack => pack.worldId === world.id).length,
              playable: allStoryPacks.some(pack => pack.worldId === world.id)}))} worldId={worldId}
              onWorld={id => { setWorldId(id); setStoryPackId(""); }} storyPacks={availableStoryPacks}
              storyPackId={storyPackId} onStoryPack={setStoryPackId} persona={personaPrompt} onPersona={setPersonaPrompt}
              stats={stats} onStat={changeStat} pointTotal={bootstrap.talentPointTotal} allocation={bootstrap.startAllocation}
              cards={bootstrap.cardPool} selectedCards={selectedCards} flippedCards={flippedCards} onFlip={flipCard} onCard={toggleCard}
              envReady={envReady} deployMode={bootstrap.deployMode} onSettings={() => setShowSettings(true)}
              canStart={canStart} canRandomStart={canRandomStart} busy={isStreaming || isGenerating || connectionBusy}
              status={status} onStart={() => void onStart()} onRandomStart={() => void onRandomStart()} />
        ) : (
          <section className={`run-panel reader-layout${archiveCollapsed ? " archive-collapsed" : ""}`}>
            <aside className="reader-rail character-rail">
              {isCompactArchive ? <PlayerStatus key={run.runId} run={run} onCharacter={() => openPanel("character")} archiveOpen={isMobile ? showFateArchive : !archiveCollapsed}
                onArchive={() => isMobile ? openPanel("archive") : setArchiveCollapsed(current => !current)}
                autoControl={isMobile ? <label className={`auto-flow-toggle ${autoAdvance ? "active" : ""}`}><input type="checkbox" checked={autoAdvance} disabled={!autoAdvance && !canEnableAutoAdvance} onChange={event => setAutoAdvance(event.target.checked)} /><span>自动流转</span></label> : undefined} /> : <>
                <div className="rail-title"><small>{run.storyPack?.name ?? "此生行至"}</small><strong>{run.age} 岁</strong><span>{run.ageStage.label}</span></div>
                <CharacterStats run={run} compact />
                <div className="rail-meta"><span>名望 {run.fame}</span><span>{run.outcome === "ongoing" ? "命途未定" : outcomeLabel(run.outcome)}</span></div><TalentArchive cards={run.cards} />
              </>}
            </aside>

            <section className="story-reader" aria-label="人生叙事">
              {readOnlyReason ? <div className="read-only-notice" role="status"><strong>此生留档</strong><p>{readOnlyReason}</p><small>故事、档案与存档仍可查看。</small></div> : null}
              <header className="reader-heading"><small>命运纪事</small><h2>{run.age} 岁 · {run.ageStage.label}</h2></header>
              <div
                className="timeline-scroll"
                ref={timelineRef}
                onScroll={(event) => {
                  const target = event.currentTarget;
                  followLatestTimelineRef.current = target.scrollHeight - target.scrollTop - target.clientHeight < 24;
                }}
              >
                {timeline.map((item, index) => {
                  const isOrigin = item.kind === "origin";
                  const originExpanded = isOrigin && expandedOriginIds.has(item.turnId);
                  return (
                    <article className={`narrative${isOrigin ? " narrative-origin" : ""}${originExpanded ? " is-expanded" : ""}`} key={timelineKey(item)} data-pending-choice={showActiveDecision && item.choice && !item.choiceOutcome && milestoneChoiceKey(item.choice) === activeDecisionKey ? "true" : undefined}>
                      <header>
                        {isOrigin ? <><small>命运初卷</small><strong>身世</strong></> : <strong>{item.ageFrom && item.ageFrom < item.age
                          ? `${item.ageFrom}-${item.age}岁`
                          : timeline[index - 1]?.age === item.age
                            ? "同年"
                            : `${item.age}岁`}</strong>}
                        {isOrigin ? (
                          <button
                            className="origin-toggle"
                            type="button"
                            title={originExpanded ? "收起身世" : "展开身世"}
                            aria-label={originExpanded ? "收起身世" : "展开身世"}
                            onClick={() => setExpandedOriginIds((previous) => {
                              const next = new Set(previous);
                              if (originExpanded) next.delete(item.turnId);
                              else next.add(item.turnId);
                              return next;
                            })}
                          >{originExpanded ? "⌃" : "⌄"}</button>
                        ) : null}
                      </header>
                      {(!isOrigin || originExpanded) ? <p>{item.narrative}</p> : null}
                      {isOrigin && originExpanded ? (
                        <div className="origin-talent-tags" aria-label="此生天赋">
                          {run.cards.map((card) => <span className={`asset-chip ${rarityClass(card.rarity)}`} key={card.id} title={card.description}>{card.name}</span>)}
                        </div>
                      ) : null}
                      {!isOrigin ? <div className="delta-row">{extractDeltaLabels(item).map((label, idx) => <small key={`${timelineKey(item)}-${idx}`}>{label}</small>)}</div> : null}
                      {item.choiceOutcome ? (
                        <section className="decision-commit" aria-label="已选行动">
                          <small>命运抉择{item.choiceOutcome.status === "selected" ? " · 等待结果" : ""}</small>
                          {item.choice?.background && item.choice.background !== item.narrative ? <p>{item.choice.background}</p> : null}
                          <strong>{item.choiceOutcome.label}</strong>
                          <p>{item.choiceOutcome.description}</p>
                        </section>
                      ) : null}
                      {item.decisionResult?.roll ? <small className="decision-roll">
                        检定{item.decisionResult.roll.success ? "成功" : "失败"} · 成功率{(item.decisionResult.roll.probability * 100).toFixed(1)}% · 掷点{(item.decisionResult.roll.roll * 100).toFixed(2)}/100
                        {item.decisionResult.status === "rendered" ? " · 变化结算中" : ""}
                      </small> : null}
                      {(!isOrigin || originExpanded) ? <NarrativeAssetChanges current={item.narrativeAssetsSnapshot} previous={timeline[index - 1]?.narrativeAssetsSnapshot} /> : null}
                    </article>
                  );
                })}
                {run.opening?.status === "pending" ? (
                  <section className="opening-pending" aria-live="polite">
                    <small>命运初卷</small>
                    <p>身世正在显现，往后的经历会从这里开始。</p>
                    {!isStreaming && !isGenerating && !readOnlyReason ? <button type="button" disabled={!envReady || connectionBusy} onClick={() => void onGenerateOpening()}>重新写就身世</button> : null}
                  </section>
                ) : null}
              {activeDecision && showActiveDecision ? (
                <section className="decision-dock" aria-live="polite" aria-busy={isGenerating}>
                  <div className="decision-dock-heading">
                    <small>{activeDecision.age}岁 · 命运抉择</small>
                    {isGenerating ? <span>正在结算...</span> : null}
                  </div>
                  {(activeDecision.background ?? "你来到抉择时刻：").trim() !== pendingDecisionNarrative?.trim() ? <p>{activeDecision.background ?? "你来到抉择时刻："}</p> : null}
                  {activeDecision.check ? <small>检定依据：{statLabels[activeDecision.check.stat]} {activeDecision.check.value} ／ 检定难度 {activeDecision.check.threshold}</small> : null}
                  <div className="decision-options">
                    {activeDecision.options.map((opt) => (
                      <button key={opt.id} className={opt.highlighted ? "choice-highlighted" : undefined} disabled={Boolean(readOnlyReason) || !envReady || connectionBusy || isStreaming || isGenerating} onClick={() => void onDecision(opt.id)}><strong>{opt.label}</strong><small>{opt.description}</small>{opt.probability !== undefined ? <small>成功率 {(opt.probability * 100).toFixed(1)}%</small> : null}</button>
                    ))}
                  </div>
                </section>
              ) : null}

              {activeSurvivalCrisis && phaseOf(run) === "waiting_decision" ? (
                <section className="survival-dock" aria-live="polite">
                  <p className="survival-kicker">{activeSurvivalCrisis.age}岁 · {activeSurvivalCrisis.stageLabel}</p>
                  <p>{activeSurvivalCrisis.summary}</p>
                  <div className="survival-options">
                    {activeSurvivalCrisis.choices.map((choice) => (
                      <button
                        key={choice.id}
                        disabled={Boolean(readOnlyReason) || !envReady || connectionBusy || isStreaming || isGenerating}
                        onClick={() => void onSurvivalChoice(choice.id)}
                      >
                        <strong>{choice.label}</strong>
                        <small>凭 {statLabels[choice.stat]} · {choice.tier === "high" ? "把握十足" : choice.tier === "steady" ? "尚有转机" : "希望渺茫"}</small>
                        <span>{choice.description}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
              </div>

              {run.goalCompletion && !run.ended ? (
                <section className="ending" aria-label="通关结局">
                  <div className="ending-head"><h3>人生目标已达成</h3><span className="ending-pill is-completed">{run.goalCompletion.age}岁通关</span></div>
                  <blockquote className="ending-quote">{run.goalCompletion.summary}</blockquote>
                  <div className="advance-bar">
                    <button className="ghost" onClick={() => setShowEndingModal(true)}>查看结局</button>
                    {!run.goalCompletion.continued ? <button disabled={Boolean(readOnlyReason) || !envReady || connectionBusy || isStreaming || isGenerating}
                      onClick={() => void onLifeAction("continue_life")}>继续这段人生</button> : null}
                    <button disabled={Boolean(readOnlyReason) || !envReady || connectionBusy || isStreaming || isGenerating}
                      onClick={() => void onLifeAction("finish_life")}>结束本局</button>
                  </div>
                </section>
              ) : null}
              {!readOnlyReason && !run.ended && (!run.goalCompletion || run.goalCompletion.continued) && !showActiveDecision && !(activeSurvivalCrisis && phaseOf(run) === "waiting_decision") ? (
                <div className="advance-bar">
                  <button
                    disabled={connectionBusy || isStreaming || isGenerating || !canAdvance(run)}
                    onClick={() => void onAdvance()}
                  >继续推进</button>
                </div>
              ) : null}

              {run.ended ? (
                <div className="ending">
                  <div className="ending-head"><h3>此生结局</h3><span className={`ending-pill ${run.outcome === "dead" ? "is-dead" : run.outcome === "ascended" ? "is-ascended" : "is-completed"}`}>{endingBadgeText(run)}</span></div>
                  <p className="ending-meta">名望 {run.fame} · {fameTitle(run.fame)}</p>
                  {run.goalCompletion ? <p>{run.goalCompletion.age}岁已达成人生目标。</p> : null}
                  <blockquote className="ending-quote">{run.endingSummary ?? "命运已暂告一段落。"}</blockquote>
                  {run.endingSummary ? <button className="ghost" onClick={() => setShowEndingModal(true)}>查看结局</button> : null}
                  {!run.endingSummary && !readOnlyReason ? <button disabled={!envReady || connectionBusy || isStreaming || isGenerating}
                    onClick={() => void onLifeAction()}>重试结局正文</button> : null}
                </div>
              ) : null}
              <p className="status">{status}</p>
            </section>

            {!isMobile ? <aside className="reader-rail fate-rail" aria-label="命运档案" hidden={isCompactArchive && archiveCollapsed}>
              <FateSidebar key={run.runId} headingId="fate-sidebar-title" assets={visibleAssets} characters={run.narrativeCharacters ?? []} decisions={decisionHistory} onCollapse={isCompactArchive ? () => setArchiveCollapsed(true) : undefined} />
            </aside> : null}
          </section>
        )}
      </div>

      {run && isMobile ? <Dialog open={showFateArchive} titleId="mobile-fate-archive-title" className="archive-drawer" maskClassName="archive-drawer-mask" onClose={closeFateArchive}>
        <FateSidebar key={run.runId} headingId="mobile-fate-archive-title" assets={visibleAssets} characters={run.narrativeCharacters ?? []} decisions={decisionHistory} onCollapse={closeFateArchive} isDrawer />
      </Dialog> : null}

      {run && isCompactArchive ? <Dialog open={showCharacter} titleId="character-detail-title" className="character-modal" onClose={() => setShowCharacter(false)}>
        <header className="drawer-heading"><div><small>{run.storyPack?.name} · {run.age}岁 · {run.ageStage.label}</small><h2 id="character-detail-title">此生人物</h2></div><button className="ghost modal-close" aria-label="关闭人物" data-dialog-close onClick={() => setShowCharacter(false)}>×</button></header>
        <CharacterStats run={run} />
        <div className="rail-meta"><span>名望 {run.fame} · {fameTitle(run.fame)}</span><span>{run.outcome === "ongoing" ? "命途未定" : outcomeLabel(run.outcome)}</span></div>
        <TalentArchive cards={run.cards} />
      </Dialog> : null}

      {isMobile ? <Dialog open={showMore} titleId="more-title" className="more-modal" priority={60} onClose={() => setShowMore(false)}>
        <header className="drawer-heading"><h2 id="more-title">更多操作</h2><button className="ghost modal-close" aria-label="关闭更多操作" data-dialog-close onClick={() => setShowMore(false)}>×</button></header>
        <div className="more-actions">
          <button className="ghost" onClick={() => { setShowMore(false); setShowSettings(true); }}>设置与用量</button>
          {bootstrap.deployMode === "local" ? <button className="ghost" disabled={isStreaming || isGenerating} onClick={() => { setShowMore(false); setShowCreator(true); setAutoAdvance(false); void refreshLocalWorks().catch(() => undefined); }}>创作广场</button> : null}
          {run ? <button className="ghost" disabled={isStreaming || isGenerating || saveWorking} onClick={() => { setShowMore(false); void resetRun(); }}>重开本局</button> : null}
        </div>
      </Dialog> : null}

      {showSettings ? <SettingsPanel onClose={() => setShowSettings(false)} deployMode={bootstrap.deployMode}
        provider={localProvider} apiKey={localApiKey} limits={bootstrap.limits} envReady={envReady}
        busy={isStreaming || isGenerating || connectionBusy} onSaveConnection={saveConnection} onRetryCloud={prepareCloudConnection} /> : null}

      {run && showEndingModal ? <EndingModal run={run} onClose={() => setShowEndingModal(false)} onReplay={() => void playAgain()} /> : null}

      {showBusyModal ? (
        <Dialog titleId="busy-title" className="ending-modal" priority={110} onClose={() => setShowBusyModal(false)}>
            <h2 id="busy-title">提示</h2>
            <p>服务器繁忙，请稍后重试。</p>
            <div className="row">
              <button onClick={() => setShowBusyModal(false)}>我知道了</button>
            </div>
        </Dialog>
      ) : null}

      {showSaveModal ? (
        <Dialog titleId="save-title" className="save-modal" priority={90} dismissible={!saveWorking} onClose={() => setShowSaveModal(false)}>
            <header className="drawer-heading"><h2 id="save-title">存档</h2><button className="ghost modal-close" disabled={saveWorking} aria-label="关闭存档" data-dialog-close onClick={() => setShowSaveModal(false)}>×</button></header>
            {run ? (
              <section className="save-section">
                <label>
                  存档名称
                  <input value={saveTitle} maxLength={40} onChange={(event) => setSaveTitle(event.target.value)} placeholder={`${run.age}岁的人生记录`} />
                </label>
                <button disabled={saveWorking || isStreaming || isGenerating} onClick={() => void saveCurrentRun()}>保存当前人生</button>
              </section>
            ) : null}

            {issuedRecoveryCode ? (
              <section className="save-section recovery-issued">
                <small>恢复码</small>
                <code>{issuedRecoveryCode}</code>
              </section>
            ) : null}

            <section className="save-section">
              <h3>当前浏览器的存档</h3>
              {saveSlots.length === 0 ? <p className="save-empty">尚无存档。</p> : (
                <div className="save-list">
                  {saveSlots.map((slot) => (
                    <article className="save-item" key={slot.id}>
                      <div>
                        <strong>{slot.title}</strong>
	                        <small>{slot.storyPackName ? `${slot.storyPackName} · ` : ""}{slot.age}岁 · {slot.kind === "decision" ? "抉择分岔" : slot.ended ? "已结局" : "进行中"} · {formatSaveTime(slot.updatedAt)}</small>
                      </div>
                      <div className="save-actions">
                        <button className="ghost" disabled={saveWorking} onClick={() => void restoreSavedRun(slot.id)}>{slot.kind === "decision" ? "回到分岔" : "恢复"}</button>
                        <button className="icon-action save-delete" disabled={saveWorking} onClick={() => void removeSaveSlot(slot.id)} title="删除存档" aria-label={`删除存档 ${slot.title}`}>×</button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="save-section">
              <label>
                恢复码
                <input value={recoveryCode} onChange={(event) => setRecoveryCode(event.target.value)} placeholder="save_..." />
              </label>
              <button disabled={saveWorking || !recoveryCode.trim()} onClick={() => void recoverSavedRun()}>恢复存档</button>
            </section>
            <section className="save-section reset-anonymous-section">
              <h3>匿名档案</h3>
              <p>删除当前浏览器的全部人生记录、存档、分岔和恢复码；模型配置会保留。</p>
              <button className="danger" disabled={saveWorking || isStreaming || isGenerating} onClick={() => void resetAnonymousSave()}>重置匿名存档</button>
            </section>
            <div className="row">
              <button className="ghost" disabled={saveWorking} onClick={() => setShowSaveModal(false)}>关闭</button>
            </div>
        </Dialog>
      ) : null}

      <footer className="site-footer">
        <a
          className="repo-link"
          href="https://github.com/Vcity-ci/life_remake"
          target="_blank"
          rel="noreferrer"
        >
          <svg className="repo-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
          </svg>
          <span>Vcity-ci/life_remake</span>
        </a>
      </footer>
    </main>
  );
}
function milestoneChoiceKey(choice: MilestoneChoice): string {
  return `${choice.sceneId}:${choice.revision}`;
}
