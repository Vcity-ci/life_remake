import type { PublicNarrativeAssets, PublicNarrativeCharacter, NarrativeAssetMoment } from "@reroll/shared";

function momentLabel(moment: NarrativeAssetMoment): string {
  return moment.ageFrom !== undefined && moment.ageFrom < moment.age
    ? `${moment.ageFrom}-${moment.age}岁间`
    : `${moment.age}岁`;
}

export function LocationDescription({ entry, assets, characters }: { entry: PublicNarrativeAssets["locations"][number]; assets: PublicNarrativeAssets; characters: PublicNarrativeCharacter[] }) {
  return <div className="record-description">
            {entry.description ? <p>{entry.description}</p> : null}
            {entry.temporaryCondition ? <p>临时条件：{entry.temporaryCondition}</p> : null}
            {entry.spatialDescription && entry.spatialDescription !== entry.description ? <p>空间：{entry.spatialDescription}</p> : null}
            {entry.parentLocationId && assets.locations.some((place) => place.id === entry.parentLocationId) ? <p>所属：{assets.locations.find((place) => place.id === entry.parentLocationId)!.name}</p> : null}
            {entry.features?.map((feature, index) => <p key={`feature-${index}`}>{feature.name}：{feature.state}</p>)}
            {entry.actors?.map((actor, index) => <p key={`actor-${index}`}>{[actor.organizationName, actor.characterIds?.map((id) => characters.find((person) => person.id === id)?.name).filter(Boolean).join("、"), actor.relation].filter(Boolean).join(" · ")}</p>)}
            <small>{momentLabel(entry.introduced)}记于此生</small>
  </div>;
}

export function AbilityDescription({ entry }: { entry: PublicNarrativeAssets["abilities"][number] }) {
  return <div className="record-description">{entry.mastery ? <p className="asset-mastery"><strong>状态：</strong>{entry.mastery}</p> : null}{entry.description ? <p>{entry.description}</p> : null}{entry.usage ? <p>{entry.usage}</p> : null}{entry.source ? <p className="asset-source">来处：{entry.source}</p> : null}<small>{momentLabel(entry.introduced)}记于此生</small></div>;
}

export function NarrativeAssetChanges({ current, previous }: { current?: PublicNarrativeAssets; previous?: PublicNarrativeAssets }) {
  if (!current) return null;
  const place = current.locations.find((entry) => entry.id === current.currentLocationId);
  const moved = place && current.currentLocationId !== previous?.currentLocationId;
  const revisited = moved && previous?.locations.some((entry) => entry.id === place.id);
  const changed = current.abilities.filter((entry) => {
    const old = previous?.abilities.find((item) => item.id === entry.id);
    return !old || old.mastery !== entry.mastery || old.description !== entry.description || old.usage !== entry.usage || old.name !== entry.name;
  });
  if (!moved && !changed.length) return null;
  return <div className="narrative-asset-changes">
    {moved ? <span>{revisited ? "重返" : "行至"} · {place.name}</span> : null}
    {changed.map((entry) => <span key={entry.id}>{entry.name}{entry.mastery ? ` · ${entry.mastery}` : ""}</span>)}
  </div>;
}
