import React from "react";
import { statNames, statMeanings } from "@reroll/shared";
import type { PublicBackgroundCard, PublicStoryPackOption, PublicWorldOption, StartAllocationConfig, StatKey, Stats } from "@reroll/shared";
import { statIcons } from "../lib/lifeUi";

interface Props {
  step: "route" | "character";
  onStep: (step: "route" | "character") => void;
  worlds: PublicWorldOption[];
  worldId: string;
  onWorld: (id: string) => void;
  storyPacks: PublicStoryPackOption[];
  storyPackId: string;
  onStoryPack: (id: string) => void;
  persona: string;
  onPersona: (value: string) => void;
  stats: Stats;
  onStat: (key: StatKey, delta: number) => void;
  pointTotal: number;
  allocation: StartAllocationConfig;
  cards: PublicBackgroundCard[];
  selectedCards: string[];
  flippedCards: Record<string, boolean>;
  onFlip: (id: string) => void;
  onCard: (id: string) => void;
  envReady: boolean;
  deployMode: "local" | "cloud";
  onSettings: () => void;
  canStart: boolean;
  canRandomStart: boolean;
  busy: boolean;
  status: string;
  onStart: () => void;
  onRandomStart: () => void;
}
const worldIcons: Record<string, string> = { ancient: "🏯", fantasy: "✦", modern: "🌐" };
const rarityLabels = { common: "寻常", rare: "稀有", epic: "史诗", legendary: "传说" };

export function StartScreen(props: Props): React.JSX.Element {
  const { step, onStep, worlds, worldId, onWorld, storyPacks, storyPackId, onStoryPack, busy } = props;
  const selected = storyPacks.find(pack => pack.id === storyPackId);
  const world = worlds.find(world => world.id === worldId);
  const keys = Object.keys(statNames) as StatKey[];
  const used = keys.reduce((sum, key) => sum + props.stats[key], 0);
  const remaining = Math.max(0, props.pointTotal - used);
  const next = () => { onStep("character"); window.scrollTo({ top: 0 }); };
  const back = () => { onStep("route"); window.scrollTo({ top: 0 }); };
  const startHint = !props.envReady ? (props.deployMode === "local" ? "开始前，先连接你的模型服务。" : "云端尚未连接，请在设置中重试。")
    : props.persona.trim().length < 4 ? "用至少四个字，写下想体验的人生。"
    : remaining > 0 ? `还可分配 ${remaining} 点属性。`
    : props.selectedCards.length < props.allocation.selectedCardMin ? `选择至少 ${props.allocation.selectedCardMin} 项天赋。` : "准备好了，开始这一世。";
  return <section className={`start-flow start-step-${step}`} aria-label="开启新的人生">
    <header className="start-heading"><span className="start-emblem" aria-hidden="true">⌛</span><div><small>人生重开手帐</small><h2>{step === "route" ? "选择你的下一世" : "你会成为怎样的人"}</h2><p>{step === "route" ? "选一片天地，走一段不同的人生。" : "为这一世写下起点，余下的故事由你经历。"}</p></div></header>
    <nav className="start-steps" aria-label="创建进度"><button className={step === "route" ? "is-current" : "is-complete"} onClick={back} disabled={busy} aria-current={step === "route" ? "step" : undefined}><span>01</span>世界与人生</button><span className="step-line" /><button className={step === "character" ? "is-current" : ""} disabled={!selected || busy} onClick={next} aria-current={step === "character" ? "step" : undefined}><span>02</span>角色与培养</button></nav>
    {step === "route" ? <>
      <section className="world-selection" aria-labelledby="world-heading"><div className="section-heading"><h3 id="world-heading">选择世界</h3><small>每一片天地，都有自己的机遇</small></div>
        <div className="world-grid">{worlds.map(item => {
          const count = props.worlds.find(candidate => candidate.id === item.id)?.storyPackCount;
          return <button key={item.id} className={`world-card world-card-${item.id}${worldId === item.id ? " selected" : ""}`} aria-pressed={worldId === item.id} disabled={busy || item.playable === false} onClick={() => onWorld(item.id)}>
            <span className="world-card-icon" aria-hidden="true">{worldIcons[item.id] ?? "✦"}</span><strong>{item.name}</strong><span>{item.intro}</span><small>{item.playable === false ? "暂无人生路线" : count !== undefined ? `${count} 条人生路线` : "探索这片天地"}</small>
          </button>;
        })}</div>
      </section>
      <section className="route-selection" aria-labelledby="route-heading"><div className="section-heading"><h3 id="route-heading">选择此生路线</h3><small>{world?.name}</small></div>
        <div className="route-layout"><div className="route-catalog">{([undefined, "local"] as const).map(source => {
          const packs = storyPacks.filter(pack => pack.source === source);
          return packs.length ? <section key={source ?? "builtin"} className="route-catalog-section" aria-label={source ? "本地作品" : "内置人生"}>
            {storyPacks.some(pack => pack.source === "local") ? <h4>{source ? "本地作品" : "内置人生"}</h4> : null}
            <div className="story-pack-grid">{packs.map(pack => <button key={pack.id} className={`story-pack-card${storyPackId === pack.id ? " selected" : ""}`} aria-pressed={storyPackId === pack.id} disabled={busy} onClick={() => onStoryPack(pack.id)}><span className="route-card-top"><strong>{pack.name}</strong><span className="route-check" aria-hidden="true">{storyPackId === pack.id ? "✓" : "↗"}</span></span><span>{pack.tagline}</span></button>)}</div>
          </section> : null;
        })}</div>
          <aside className={`route-preview${selected ? " has-selection" : ""}`} aria-live="polite" aria-label="路线介绍"><small>此生一览</small><h3>{selected?.name ?? "尚未选定的人生"}</h3><p>{selected?.summary ?? "选择一条路线，看看这一世将从何处出发。"}</p>{selected ? <span className="route-preview-footer">世界与路线已选定</span> : <span className="route-preview-decoration" aria-hidden="true">✧</span>}</aside></div>
        {!storyPacks.length ? <p className="empty-routes">这里暂时没有可用的人生路线，请选择其他世界。</p> : null}
      </section>
      <footer className="start-footer"><span>{selected ? `此生路线 · ${selected.name}` : "选择一条路线后继续"}</span><button className="primary-start" disabled={!selected || busy} onClick={next}>下一步 <span aria-hidden="true">→</span></button></footer>
    </> : <>
      <div className="selected-life"><span className="selected-life-icon" aria-hidden="true">{worldIcons[worldId] ?? "✦"}</span><div><small>{world?.name}</small><strong>{selected?.name}</strong><span>{selected?.tagline}</span></div><button className="ghost" disabled={busy} onClick={back}>更换路线</button></div>
      <div className="character-creation-grid"><section className="creation-panel"><div className="section-heading"><h3>写下你的人设</h3><small>你的愿望、性情或来处</small></div><label className="persona-label"><span className="sr-only">人设提示词</span><textarea rows={4} value={props.persona} disabled={busy} onChange={event => props.onPersona(event.target.value)} placeholder="例如：生性洒脱，重情重义，想闯出一番自己的天地。" /></label>
        <div className="section-heading allocation-heading"><h3>初始属性</h3><span className="points-remaining">剩余 <strong>{remaining}</strong> / {props.pointTotal}</span></div><div className="creation-stats">{keys.map(key => <div className="creation-stat" key={key}><div><strong>{statIcons[key]} {statNames[key]}</strong><small>{statMeanings[key]}</small></div><div className="stat-stepper"><button aria-label={`减少${statNames[key]}`} disabled={busy || props.stats[key] <= 0} onClick={() => props.onStat(key, -1)}>−</button><output aria-label={`${statNames[key]}点数`}>{props.stats[key]}</output><button aria-label={`增加${statNames[key]}`} disabled={busy || remaining <= 0 || props.stats[key] >= 10} onClick={() => props.onStat(key, 1)}>＋</button></div></div>)}</div>
      </section><section className="creation-panel talent-selection"><div className="section-heading"><h3>翻开此生天赋</h3><small>已选 {props.selectedCards.length} / {props.allocation.selectedCardMax}</small></div><p className="creation-hint">翻牌后选择 {props.allocation.selectedCardMin}—{props.allocation.selectedCardMax} 项天赋，带进这一世。</p><div className="creation-talents">{props.cards.map(card => {
        const flipped = Boolean(props.flippedCards[card.id]), chosen = props.selectedCards.includes(card.id);
        return <button key={card.id} className={`creation-talent rarity-${card.rarity}${flipped ? " is-revealed" : ""}${chosen ? " selected" : ""}`} aria-pressed={chosen} disabled={busy || (flipped && !chosen && props.selectedCards.length >= props.allocation.selectedCardMax)} onClick={() => flipped ? props.onCard(card.id) : props.onFlip(card.id)}>
          {flipped ? <><span className="talent-card-top"><small>{rarityLabels[card.rarity]}</small><span aria-hidden="true">{chosen ? "✓" : "＋"}</span></span><strong>{card.name}</strong><p>{card.description}</p><small className="talent-select-hint">{chosen ? "已选入此生" : "点击选择"}</small></> : <><span className="talent-card-back" aria-hidden="true">✧</span><strong>未翻开的天赋</strong><small>点击翻牌</small></>}
        </button>;
      })}</div></section></div>
      <footer className="start-footer character-footer"><button className="ghost" disabled={busy} onClick={back}>← 上一步</button><div className="start-readiness"><span>{startHint}</span>{!props.envReady ? <button className="text-button" onClick={props.onSettings}>{props.deployMode === "local" ? "连接模型" : "连接服务"}</button> : null}</div><div className="start-actions"><button className="ghost" disabled={!props.canRandomStart || busy} onClick={props.onRandomStart}>随机分配并开始</button><button className="primary-start" disabled={!props.canStart || busy} onClick={props.onStart}>{busy ? "正在开启人生…" : "开始这一世"}</button></div></footer>
    </>}
    {props.status && (busy || /失败|不可用|重试|繁忙/.test(props.status)) ? <p className="start-status" role="status">{props.status}</p> : null}
  </section>;
}
