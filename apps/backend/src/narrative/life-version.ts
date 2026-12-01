export const LIFE_RESTART_VERSION = 29;

export function isContinuousLife(source: { narrative: { version: number } }): boolean {
  return [26, 27, 28, 29].includes(source.narrative.version);
}

export function hasLifeActs(state: { version: number }): boolean {
  return [27, 28, 29].includes(state.version);
}

export function usesLatestLifeSummary(state: { version: number }): boolean {
  return state.version === 29;
}
