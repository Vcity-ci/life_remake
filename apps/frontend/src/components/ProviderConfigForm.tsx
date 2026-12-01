import React from "react";
import type { ProviderConfig, ProviderLimits } from "@reroll/shared";

interface Props {
  value: ProviderConfig;
  onChange: (next: ProviderConfig) => void;
  limits: ProviderLimits;
  compact?: boolean;
}

function patch<T extends keyof ProviderConfig>(
  prev: ProviderConfig,
  key: T,
  value: ProviderConfig[T]
): ProviderConfig {
  return {
    ...prev,
    [key]: value
  };
}

export function ProviderConfigForm({ value, onChange, limits, compact }: Props): React.JSX.Element {
  return (
    <div className={compact ? "grid compact-grid" : "grid"}>
      <label>
        服务地址（Base URL）
        <input
          value={value.baseUrl}
          onChange={(e) => onChange(patch(value, "baseUrl", e.target.value))}
          placeholder="https://api.deepseek.com"
        />
      </label>

      <label>
        模型名称
        <input
          value={value.model}
          onChange={(e) => onChange(patch(value, "model", e.target.value))}
          placeholder="任意模型名"
        />
      </label>

      <details className="connection-advanced">
        <summary>高级连接设置</summary>
        <label>
          接口类型
          <select
            value={value.apiPath}
            onChange={(e) => onChange(patch(value, "apiPath", e.target.value as ProviderConfig["apiPath"]))}
          >
            {limits.apiPathOptions.map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        </label>

        <label>
          温度 ({limits.temperature.min} ~ {limits.temperature.max})
          <input
            type="number"
            step="0.1"
            min={limits.temperature.min}
            max={limits.temperature.max}
            value={value.temperature}
            onChange={(e) => onChange(patch(value, "temperature", Number(e.target.value)))}
          />
        </label>

        <label>
          请求超时（毫秒）
          <input
            type="number"
            min={limits.timeoutMs.min}
            max={limits.timeoutMs.max}
            value={value.timeoutMs}
            onChange={(e) => onChange(patch(value, "timeoutMs", Number(e.target.value)))}
          />
        </label>
      </details>
    </div>
  );
}
