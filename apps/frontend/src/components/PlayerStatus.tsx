import { useState } from "react";
import type { ReactNode } from "react";
import type { PublicRunState, PublicBackgroundCard } from "@reroll/shared";
import { CharacterStats } from "./CharacterStats";
import { Dialog } from "./Dialog";
import { TalentDescription, rarityLabels } from "./FateArchive";

const worldIcons: Record<string, string> = { ancient: "⚔️", fantasy: "🌌", modern: "🌆" };
const talentIcons: Record<PublicBackgroundCard["rarity"], string> = { common: "✦", rare: "💠", epic: "🔮", legendary: "🌟" };

export function PlayerStatus({ run, onCharacter, onArchive, archiveOpen, autoControl }: {
  run: PublicRunState; onCharacter: () => void; onArchive: () => void; archiveOpen: boolean; autoControl?: ReactNode;
}) {
  const [talentId, setTalentId] = useState<string>();
  const talent = run.cards.find(card => card.id === talentId);
  return <>
    <div className="player-status">
      <div className="player-identity">
        <div className="player-route"><span aria-hidden="true">{worldIcons[run.worldId] ?? "✦"}</span><strong>{run.storyPack?.name ?? "此生行至"}</strong></div>
        <div className="selected-talents" aria-label="此生天赋">{run.cards.map(card => <button key={card.id} className={`talent-badge rarity-${card.rarity}`} onClick={() => setTalentId(card.id)} aria-label={`查看天赋：${card.name}`}>
          <span aria-hidden="true">{talentIcons[card.rarity]}</span>{card.name}
        </button>)}</div>
      </div>
      <button className="player-age" aria-label="查看人物详情" onClick={onCharacter}>
        <span><strong style={{ fontSize: `min(var(--age-size, 44px), ${120 / String(run.age).length}px)` }}>{run.age}</strong><span>岁</span></span><small>{run.ageStage.label}<span aria-hidden="true"> · 👤</span></small>
      </button>
      <CharacterStats run={run} compact />
      <div className="player-status-meta">
        <span><span aria-hidden="true">🏅</span> 名望 <strong>{run.fame}</strong></span>
        <span className="player-life-state"><span aria-hidden="true">🧭</span> {run.outcome === "ongoing" ? "命途未定" : run.outcome === "dead" ? "此生落幕" : "此生成就"}</span>
        {autoControl}
        <button className="sidebar-toggle" onClick={onArchive} aria-label={archiveOpen ? "收起命运档案" : "打开命运档案"} aria-expanded={archiveOpen}><span aria-hidden="true">📚</span><span>档案</span><span className="sidebar-toggle-arrow" aria-hidden="true">{archiveOpen ? "›" : "‹"}</span></button>
      </div>
    </div>
    <Dialog open={Boolean(talent)} titleId="selected-talent-title" className={`talent-modal rarity-${talent?.rarity ?? "common"}`} priority={80} onClose={() => setTalentId(undefined)}>
      {talent ? <><header className="record-modal-heading"><span className="record-emblem" aria-hidden="true">{talentIcons[talent.rarity]}</span><div><small>{rarityLabels[talent.rarity]}天赋</small><h2 id="selected-talent-title">{talent.name}</h2></div><button className="ghost modal-close" aria-label="关闭天赋详情" data-dialog-close onClick={() => setTalentId(undefined)}>×</button></header><TalentDescription card={talent} /></> : null}
    </Dialog>
  </>;
}
