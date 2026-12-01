import React, { useEffect, useState } from "react";
import type { ModelUsageOperation, ModelUsageSummary } from "@reroll/shared";
import { fetchModelUsage } from "../lib/api";

const usageOperationLabels: Record<ModelUsageOperation, string> = {
  narrative: "常规叙事", summary: "上下文摘要", continuation: "文本续写", director: "方向选择",
  planning: "剧情规划", observation: "节拍观察", settlement: "状态结算", continuity: "连续性同步",
  horizon: "幕间规划", curation: "长期记忆", review: "正文整理", render: "场景渲染",
  origin: "身世生成", background: "人生背景", scene: "场景推进", choice: "抉择生成",
  decision: "抉择后果", ending: "结局渲染"
};
function formatUsageNumber(value: number): string { return new Intl.NumberFormat("zh-CN").format(value); }
function formatUsageDuration(durationMs: number): string {
  if (durationMs < 1000) return `${durationMs} ms`;
  return `${(durationMs / 1000).toFixed(1)} 秒`;
}
function formatProviderCacheRate(cached: number, uncached: number, reportedCount: number): string {
  if (!reportedCount) return "未上报";
  const total = cached + uncached;
  return total > 0 ? `${((cached / total) * 100).toFixed(1)}%` : "0.0%";
}

/** Existing usage display, extracted without changing its fields or aggregation. */
export function ModelUsagePanel(): React.JSX.Element {
  const [modelUsage, setModelUsage] = useState<ModelUsageSummary | null>(null);
  const [usageLoading, setUsageLoading] = useState(true);
  const [usageError, setUsageError] = useState("");
  async function loadModelUsage(): Promise<void> {
    setUsageLoading(true); setUsageError("");
    try { setModelUsage(await fetchModelUsage()); }
    catch { setUsageError("暂时无法读取本会话的模型用量。"); }
    finally { setUsageLoading(false); }
  }
  useEffect(() => { void loadModelUsage(); }, []);
  return (
    <section className="model-usage-panel" aria-live="polite">
      <div className="row between model-usage-heading">
        <div>
          <h3>模型用量</h3>
          <small>区分本地结果复用与服务商上报的前缀缓存 Token；不估算费用或账户余额。</small>
        </div>
        <button className="ghost" disabled={usageLoading} onClick={() => void loadModelUsage()}>
          {usageLoading ? "读取中" : "刷新"}
        </button>
      </div>
      {usageError ? <p className="model-usage-empty">{usageError}</p> : null}
      {!usageError && usageLoading && !modelUsage ? <p className="model-usage-empty">正在读取本会话用量...</p> : null}
      {!usageError && !usageLoading && modelUsage?.entries.length === 0 ? <p className="model-usage-empty">尚无模型调用记录。</p> : null}
      {modelUsage && modelUsage.entries.length > 0 ? (
        <>
          <dl className="model-usage-totals">
            <div><dt>实际请求</dt><dd>{formatUsageNumber(modelUsage.totals.requestCount)}</dd></div>
            <div><dt>本地结果复用</dt><dd>{formatUsageNumber(modelUsage.totals.cacheHitCount)}</dd></div>
            <div><dt>服务商缓存率</dt><dd>{formatProviderCacheRate(modelUsage.totals.cachedInputTokens, modelUsage.totals.uncachedInputTokens, modelUsage.totals.providerCacheReportedCount)}</dd></div>
            <div><dt>缓存 / 未缓存输入</dt><dd>{formatUsageNumber(modelUsage.totals.cachedInputTokens)} / {formatUsageNumber(modelUsage.totals.uncachedInputTokens)}</dd></div>
            <div><dt>输入 / 输出</dt><dd>{formatUsageNumber(modelUsage.totals.inputTokens)} / {formatUsageNumber(modelUsage.totals.outputTokens)}</dd></div>
            <div><dt>失败 / 未上报</dt><dd>{formatUsageNumber(modelUsage.totals.failureCount)} / {formatUsageNumber(modelUsage.totals.unreportedUsageCount)}</dd></div>
          </dl>
          <div className="model-usage-list">
            {modelUsage.entries.map((entry) => (
              <div key={`${entry.runId ?? "session"}-${entry.model}-${entry.transport}-${entry.operation}`} className="model-usage-entry">
                <div>
                  <strong>{usageOperationLabels[entry.operation]}</strong>
                  <small>{entry.model} · {entry.transport === "responses" ? "Responses" : "Chat Completions"}</small>
                </div>
                <small>
                  {entry.requestCount} 次请求 · 输入/输出 {entry.inputTokens} / {entry.outputTokens} Token · 平均 {formatUsageDuration(entry.requestCount ? Math.round(entry.durationMs / entry.requestCount) : 0)} / 总计 {formatUsageDuration(entry.durationMs)}
                  {entry.providerCacheReportedCount ? ` · 服务商缓存 ${entry.cachedInputTokens}/${entry.cachedInputTokens + entry.uncachedInputTokens} (${formatProviderCacheRate(entry.cachedInputTokens, entry.uncachedInputTokens, entry.providerCacheReportedCount)})` : " · 服务商缓存未上报"}
                  {entry.failureCount ? ` · ${entry.failureCount} 次失败` : ""}
                  {entry.unreportedUsageCount ? ` · ${entry.unreportedUsageCount} 次未上报` : ""}
                  {entry.cacheHitCount ? ` · ${entry.cacheHitCount} 次本地复用` : ""}
                </small>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}
