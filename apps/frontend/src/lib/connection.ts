import type { ProviderConfig } from "@reroll/shared";

const fallback: ProviderConfig = {
  provider: "openai-compatible", baseUrl: "https://api.deepseek.com", model: "deepseek-v4-flash",
  apiPath: "/chat/completions", temperature: 0.9, maxTokens: 18240, timeoutMs: 45000, reasoningEffort: "minimal"
};

/** Only connection settings used by the current client are persisted or submitted. */
export function currentProviderConfig(value: unknown, defaults: ProviderConfig = fallback): ProviderConfig {
  const source = value && typeof value === "object" ? value as Partial<ProviderConfig> : {};
  const number = (value: unknown, otherwise: number): number => typeof value === "number" && Number.isFinite(value) ? value : otherwise;
  const text = (value: unknown, otherwise: string): string => typeof value === "string" && value.trim() ? value : otherwise;
  const maxTokens = number(source.maxTokens, defaults.maxTokens);
  return {
    provider: "openai-compatible",
    baseUrl: text(source.baseUrl, defaults.baseUrl), model: text(source.model, defaults.model),
    apiPath: source.apiPath === "/responses" || source.apiPath === "/chat/completions" ? source.apiPath : defaults.apiPath,
    temperature: number(source.temperature, defaults.temperature),
    maxTokens: maxTokens === 1824 ? 18240 : maxTokens,
    timeoutMs: number(source.timeoutMs, defaults.timeoutMs),
    reasoningEffort: ["minimal", "low", "medium", "high"].includes(source.reasoningEffort ?? "") ? source.reasoningEffort : defaults.reasoningEffort
  };
}
