import type { NarrativeCharacterInitialState, NarrativeDynamicCharacter, NarrativeRunState } from "@reroll/shared";

export const characterStateFields = ["role", "goal", "forces", "relationships", "livelihood", "locationRoleId", "temporaryCondition"] as const;

/** Defaults apply once. Later omissions/clears never resurrect the opening profile. */
export function initializePresetCharacter(state: NarrativeRunState, roleId: string, initialState: NarrativeCharacterInitialState): void {
  const flow = state.eventFlow!;
  const profiles = flow.characterProfiles ??= {};
  const profile = profiles[roleId] ??= { enabled: false };
  if (profile.initialState) return;
  profile.initialState = structuredClone(initialState);
  if (profile.enabled) {
    const person = state.dynamicCharacters.find(person => person.id === "event-asset:" + roleId);
    if (person) applyCharacterDefaults(person, initialState);
  }
}

export function applyCharacterDefaults(person: NarrativeDynamicCharacter, initialState?: NarrativeCharacterInitialState): void {
  for (const field of characterStateFields) {
    if (person[field] === undefined && initialState?.[field] !== undefined) person[field] = initialState[field];
  }
}

export function isPresetCharacterEnabled(state: NarrativeRunState, roleId: string): boolean {
  return state.eventFlow?.characterProfiles?.[roleId]?.enabled === true;
}
