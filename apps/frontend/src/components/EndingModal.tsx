import React from "react";
import { Dialog } from "./Dialog";
import { statNames } from "@reroll/shared";
import type { PublicRunState, StatKey } from "@reroll/shared";
import { fameTitle } from "../lib/ending";
import { statIcons } from "../lib/lifeUi";

interface Props {
  run: PublicRunState;
  onClose: () => void;
  onReplay: () => void;
}

export function EndingModal({ run, onClose, onReplay }: Props): React.JSX.Element {
  const title = run.ended ? run.outcome === "dead" ? "此生落幕" : "此生结局" : "人生目标已达成";
  return (
    <Dialog titleId="life-ending-title" className="life-ending-modal" maskClassName="life-ending-mask" priority={100} onClose={onClose}>
        <header className="life-ending-heading">
          <div><small>{run.storyPack?.name ?? "此生纪事"} · {run.age}岁</small><h2 id="life-ending-title">{title}</h2></div>
          <button className="ghost modal-close" aria-label="关闭结局" onClick={onClose} data-dialog-close>×</button>
        </header>
        <section className="life-ending-score" aria-label="名望评分">
          <span>名望得分</span><strong>{run.fame}</strong><p>{fameTitle(run.fame)}</p>
          {run.goalCompletion ? <small>{run.goalCompletion.age}岁达成人生目标</small> : null}
        </section>
        <dl className="life-ending-stats" aria-label="当前五属性">
          {(Object.keys(statNames) as StatKey[]).map(key => (
            <div key={key}><dt>{statIcons[key]} {statNames[key]}</dt><dd>{run.stats[key]}</dd><small>{run.statTierLabels?.[key]}</small></div>
          ))}
        </dl>
        <blockquote className="life-ending-prose">{run.ended ? run.endingSummary : run.goalCompletion?.summary}</blockquote>
        <footer className="life-ending-actions">
          {run.ended ? <button className="ghost" onClick={onReplay}>再来一把</button> : null}
          <button onClick={onClose}>关闭，返回人生</button>
        </footer>
    </Dialog>
  );
}
