import React, { useEffect, useRef } from "react";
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
  const dialog = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    close.current?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  const title = run.ended ? run.outcome === "dead" ? "此生落幕" : "此生结局" : "人生目标已达成";
  return (
    <div className="modal-mask life-ending-mask" onMouseDown={event => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="modal life-ending-modal" role="dialog" aria-modal="true" aria-labelledby="life-ending-title" ref={dialog}
        onKeyDown={event => {
          if (event.key === "Escape") { event.stopPropagation(); onClose(); }
          if (event.key !== "Tab") return;
          const buttons = Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
          if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1)?.focus(); }
          else if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0]?.focus(); }
        }}>
        <header className="life-ending-heading">
          <div><small>{run.storyPack?.name ?? "此生纪事"} · {run.age}岁</small><h2 id="life-ending-title">{title}</h2></div>
          <button className="ghost modal-close" aria-label="关闭结局" onClick={onClose} ref={close}>×</button>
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
      </section>
    </div>
  );
}
