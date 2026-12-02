import { useEffect, useState } from "react";
import type { PublicNarrativeAssets, PublicNarrativeCharacter } from "@reroll/shared";
import { CharacterDescription, DecisionDescription, type DecisionHistoryGroup } from "./FateArchive";
import { AbilityDescription, LocationDescription } from "./NarrativeAssets";
import { Dialog } from "./Dialog";

type Category = "characters" | "locations" | "decisions" | "abilities";
type Selection = { category: Category; id: string };

export function FateSidebar({ assets, characters, decisions, headingId, onCollapse, isDrawer = false }: {
  assets?: PublicNarrativeAssets; characters: PublicNarrativeCharacter[]; decisions: DecisionHistoryGroup[]; headingId: string; onCollapse?: () => void; isDrawer?: boolean;
}) {
  const [expanded, setExpanded] = useState<Category[]>(["characters"]);
  const [selected, setSelected] = useState<Selection>();
  const [recordOpen, setRecordOpen] = useState(false);
  const character = selected?.category === "characters" ? characters.find(entry => entry.id === selected.id) : undefined;
  const location = selected?.category === "locations" ? assets?.locations.find(entry => entry.id === selected.id) : undefined;
  const ability = selected?.category === "abilities" ? assets?.abilities.find(entry => entry.id === selected.id) : undefined;
  const decisionGroup = selected?.category === "decisions" ? decisions.find(group => group.entries.some(entry => entry.id === selected.id)) : undefined;
  const decision = decisionGroup?.entries.find(entry => entry.id === selected?.id);
  const record = character ?? location ?? ability ?? decision;
  useEffect(() => { if (selected && !record) { setSelected(undefined); setRecordOpen(false); } }, [selected, record]);
  const categories = [
    { id: "characters", title: "命运人物", icon: "👥", entries: characters.map(entry => ({ id: entry.id, name: entry.name, detail: entry.role && entry.role !== entry.name ? entry.role : `${entry.introducedAge}岁初见`, current: false })) },
    { id: "locations", title: "足迹", icon: "🗺️", entries: (assets?.locations ?? []).map(entry => ({ id: entry.id, name: entry.name, detail: `${entry.introduced.age}岁记于此生`, current: entry.id === assets?.currentLocationId })) },
    { id: "decisions", title: "往昔抉择", icon: "🎲", entries: decisions.flatMap(group => group.entries.map(entry => ({ id: entry.id, name: entry.choiceLabel, detail: `${group.age}岁 · ${group.ageStageLabel}`, current: false }))) },
    { id: "abilities", title: "本领", icon: "✨", entries: (assets?.abilities ?? []).map(entry => ({ id: entry.id, name: entry.name, detail: entry.mastery, current: false })) }
  ] as const;
  const category = categories.find(entry => entry.id === selected?.category);
  const title = character?.name ?? location?.name ?? ability?.name ?? decision?.choiceLabel;
  const subtitle = character ? `${character.introducedAge}岁初见` : location ? location.id === assets?.currentLocationId ? "当前所在" : `${location.introduced.age}岁记于此生` : ability ? ability.mastery : decisionGroup ? `${decisionGroup.age}岁 · ${decisionGroup.ageStageLabel}` : "";
  return <>
    <div className="fate-sidebar">
      <header className="fate-sidebar-heading"><div><span className="sidebar-book" aria-hidden="true">📚</span><h2 id={headingId}>命运档案</h2></div>{onCollapse ? <button className="sidebar-close" aria-label={isDrawer ? "关闭命运档案" : "收起命运档案"} data-dialog-close onClick={onCollapse}>{isDrawer ? "×" : "›"}</button> : null}</header>
      <nav className="fate-sidebar-nav" aria-label="命运档案目录">
        {categories.map(group => <section className={`sidebar-group${expanded.includes(group.id) ? " is-expanded" : ""}`} key={group.id}>
          <button className="sidebar-category" aria-expanded={expanded.includes(group.id)} aria-controls={`${headingId}-${group.id}`} onClick={() => setExpanded(current => current.includes(group.id) ? current.filter(id => id !== group.id) : [...current, group.id])}>
            <span className="sidebar-disclosure" aria-hidden="true">›</span><span className="sidebar-category-icon" aria-hidden="true">{group.icon}</span><span>{group.title}</span><small>{group.entries.length}</small>
          </button>
          <ul id={`${headingId}-${group.id}`} hidden={!expanded.includes(group.id)}>
            {group.entries.map(entry => <li key={entry.id}><button className={`sidebar-record${selected?.category === group.id && selected.id === entry.id ? " is-selected" : ""}`} aria-current={selected?.category === group.id && selected.id === entry.id ? "true" : undefined} onClick={() => { setSelected({ category: group.id, id: entry.id }); setRecordOpen(true); }}>
              <span className="sidebar-record-name"><span title={entry.name}>{entry.name}</span>{entry.current ? <small>当前</small> : null}</span>{entry.detail ? <small className="sidebar-record-meta">{entry.detail}</small> : null}
            </button></li>)}
            {!group.entries.length ? <li className="sidebar-empty">{group.id === "characters" ? "尚未相逢" : group.id === "locations" ? "行迹尚未展开" : group.id === "abilities" ? "本领尚待积累" : "尚未走到分岔处"}</li> : null}
          </ul>
        </section>)}
      </nav>
      <div className="sidebar-footnote"><span aria-hidden="true">✦</span> 此生相逢，皆留于此</div>
    </div>
    <Dialog open={recordOpen && Boolean(record)} titleId={`${headingId}-record-title`} className="archive-record-modal" priority={80} onClose={() => setRecordOpen(false)}>
      {record ? <><header className="record-modal-heading"><span className="record-emblem" aria-hidden="true">{category?.icon}</span><div><small>{category?.title}{subtitle ? ` · ${subtitle}` : ""}</small><h2 id={`${headingId}-record-title`}>{title}</h2></div><button className="ghost modal-close" aria-label="关闭记录详情" data-dialog-close onClick={() => setRecordOpen(false)}>×</button></header>
        {character ? <CharacterDescription character={character} assets={assets} /> : null}
        {location && assets ? <LocationDescription entry={location} assets={assets} characters={characters} /> : null}
        {ability ? <AbilityDescription entry={ability} /> : null}
        {decision ? <DecisionDescription entry={decision} /> : null}
      </> : null}
    </Dialog>
  </>;
}
