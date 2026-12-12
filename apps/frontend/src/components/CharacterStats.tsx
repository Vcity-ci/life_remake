import { statNames, statMeanings, type PublicRunState, type StatKey } from "@reroll/shared";
import { statIcons } from "../lib/lifeUi";

const keys: StatKey[] = ["intelligence", "charisma", "family", "fortune", "physique"];
const tierLabels = { low: "积累中", developing: "已有基础", steady: "运用自如", advanced: "颇有造诣", high: "出众" } as const;

export function CharacterStats({ run, compact = false }: { run: PublicRunState; compact?: boolean }) {
  const wideValues = compact && keys.some(key => String(run.stats[key]).length > 2);
  return <dl className={`stat-list${compact ? " compact-stats" : ""}${wideValues ? " wide-values" : ""}`} aria-label="当前五属性">
    {keys.map(key => {
      const tier = run.statTiers?.[key] ?? "steady";
      const label = run.statTierLabels?.[key] ?? tierLabels[tier];
      if (compact) return <div key={key} className={`stat-${key} stat-tier-${tier}`} title={`${statNames[key]}：${run.stats[key]} · ${label}\n${statMeanings[key]}`}>
        <dt className="sr-only">{statNames[key]}</dt>
        <dd><span className="stat-icon" aria-hidden="true">{statIcons[key]}</span><span className="stat-pill-label">{label}</span><span className="stat-pill-value">{run.stats[key]}</span></dd>
      </div>;
      return <div key={key} className={`stat-${key}`}>
        <dt title={statMeanings[key]}><span className="stat-icon" aria-hidden="true">{statIcons[key]}</span><span>{statNames[key]}</span></dt>
        <dd><span>{run.stats[key]}</span><small className={`stat-tier stat-tier-${tier}`}>{label}</small></dd>
      </div>;
    })}
  </dl>;
}
