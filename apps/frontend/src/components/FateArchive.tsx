import type { PublicBackgroundCard, PublicNarrativeAssets, PublicNarrativeCharacter, StatKey } from "@reroll/shared";
import { statNames } from "@reroll/shared";
import { statIcons } from "../lib/lifeUi";

export interface DecisionHistoryEntry {
  id: string;
  choiceLabel: string;
  choiceDescription: string;
  background: string;
  rollLabels: string[];
}

export interface DecisionHistoryGroup {
  age: number;
  ageStageLabel: string;
  entries: DecisionHistoryEntry[];
}

function rarityClass(rarity: PublicBackgroundCard["rarity"]): string {
  return `rarity-${rarity}`;
}

export const rarityLabels: Record<PublicBackgroundCard["rarity"], string> = {
  common: "寻常",
  rare: "稀有",
  epic: "史诗",
  legendary: "传说"
};

const talentStatLabels = statNames;

export function TalentDescription({ card }: { card: PublicBackgroundCard }) {
  return <div className="talent-description">
    <p>{card.description}</p>
    <div className="talent-modifiers">{Object.entries(card.modifiers).filter((entry): entry is [StatKey, number] => typeof entry[1] === "number" && entry[1] !== 0).map(([key, value]) => <small key={key}>{statIcons[key]} {talentStatLabels[key]}{value > 0 ? "+" : ""}{value}</small>)}</div>
  </div>;
}

export function TalentArchive({ cards }: { cards: PublicBackgroundCard[] }) {
  return <details className="talent-archive">
    <summary className="archive-section-summary"><span>天赋</span><small>{cards.length}项</small></summary>
    <div className="archive-index">
      {cards.map((card) => <details className={`archive-entry talent-entry ${rarityClass(card.rarity)}`} key={card.id}>
        <summary><span>{card.name}</span><small>{rarityLabels[card.rarity]}</small></summary>
        <div className="archive-entry-content">
          <TalentDescription card={card} />
        </div>
      </details>)}
    </div>
  </details>;
}

export function CharacterDescription({ character, assets }: { character: PublicNarrativeCharacter; assets?: PublicNarrativeAssets }) {
  return <div className="record-description">
          {character.role && character.role !== character.name ? <p className="character-role">{character.role}</p> : null}
          {character.description ? <p>{character.description}</p> : null}
          {character.condition ? <p>当前处境：{character.condition}</p> : null}
          {character.relationship ? <p>{character.relationship}</p> : null}
          {character.goal ? <p>目标：{character.goal}</p> : null}
          {character.forces ? <p>力量：{character.forces}</p> : null}
          {character.relationships ? <p>各方关系：{character.relationships}</p> : null}
          {character.livelihood ? <p>生计：{character.livelihood}</p> : null}
          {character.locationRoleId && assets?.locations.some(place => place.id === `event-asset:${character.locationRoleId}`)
            ? <p>所在：{assets.locations.find(place => place.id === `event-asset:${character.locationRoleId}`)!.name}</p> : null}
          {character.temporaryCondition ? <p>临时条件：{character.temporaryCondition}</p> : null}
          <small>{character.introducedAge}岁初见</small>
  </div>;
}

export function DecisionDescription({ entry }: { entry: DecisionHistoryEntry }) {
  return <div className="record-description">
              <p>{entry.background || "你走到了命运分岔口。"}</p>
              <p className="decision-result">你的选择：{entry.choiceDescription}</p>
              {entry.rollLabels.length ? <div className="decision-history-rolls">{entry.rollLabels.map((label, index) => <small key={`${entry.id}-roll-${index}`}>{label}</small>)}</div> : null}
  </div>;
}
