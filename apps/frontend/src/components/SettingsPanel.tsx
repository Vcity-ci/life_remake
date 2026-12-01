import React, { useEffect, useRef, useState } from "react";
import type { ProviderConfig, ProviderLimits } from "@reroll/shared";
import { ModelUsagePanel } from "./ModelUsagePanel";
import { ProviderConfigForm } from "./ProviderConfigForm";
import { currentProviderConfig } from "../lib/connection";
import { userErrorMessage } from "../lib/lifeUi";

interface Props {
  deployMode: "local" | "cloud";
  provider: ProviderConfig;
  apiKey: string;
  limits: ProviderLimits;
  envReady: boolean;
  busy: boolean;
  onClose: () => void;
  onSaveConnection: (apiKey: string, provider: ProviderConfig) => Promise<void>;
  onRetryCloud: () => Promise<void>;
}

export function SettingsPanel({ deployMode, provider, apiKey, limits, envReady, busy, onClose, onSaveConnection, onRetryCloud }: Props): React.JSX.Element {
  const [draftProvider, setDraftProvider] = useState(() => currentProviderConfig(provider));
  const [draftKey, setDraftKey] = useState(apiKey);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dirty = draftKey !== apiKey || JSON.stringify(draftProvider) !== JSON.stringify(currentProviderConfig(provider));
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  async function save(): Promise<void> {
    if (busy || saving) return;
    setSaving(true); setError("");
    try {
      if (deployMode === "cloud") await onRetryCloud();
      else await onSaveConnection(draftKey.trim(), currentProviderConfig(draftProvider));
      onClose();
    } catch (reason) { setError(userErrorMessage(reason, "连接未保存，请检查设置后重试。")); }
    finally { setSaving(false); }
  }
  return <div className="modal-mask settings-mask" onMouseDown={event => {
    if (event.target === event.currentTarget && !saving) onClose();
  }}>
    <section className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title" ref={dialogRef}
      onKeyDown={event => {
        if (event.key === "Escape" && !saving) { event.stopPropagation(); onClose(); }
        if (event.key !== "Tab") return;
        const nodes = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, a[href]') ?? [])
          .filter(node => node.getClientRects().length > 0);
        const first = nodes[0], last = nodes.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
      <header className="settings-heading"><div><small>此生设置</small><h2 id="settings-title">{deployMode === "local" ? "模型连接与用量" : "服务与用量"}</h2></div>
        <button className="ghost modal-close" aria-label="关闭设置" disabled={saving} onClick={onClose} ref={closeRef}>×</button></header>
      {deployMode === "local" ? <section className="connection-section">
        <div className="connection-heading"><h3>模型连接</h3><span className={envReady && !dirty ? "connection-state is-ready" : "connection-state"}>{dirty ? "更改未保存" : envReady ? "连接已保存" : "尚未连接"}</span></div>
        <p className="settings-hint">{envReady ? "重新保存连接时请填写密钥。关闭窗口会放弃未保存的更改。" : "填写模型服务信息，保存后即可开始人生。"}</p>
        <fieldset disabled={busy || saving}>
          <label>API Key<input type="password" autoComplete="off" value={draftKey} onChange={event => setDraftKey(event.target.value)} placeholder="仅用于本会话" /></label>
          <ProviderConfigForm value={draftProvider} onChange={setDraftProvider} limits={limits} compact />
        </fieldset>
        {busy ? <p className="settings-hint">当前经历写完后可更新连接。</p> : null}
        <div className="settings-actions"><button className="ghost" disabled={saving} onClick={onClose}>取消</button>
          <button disabled={busy || saving || !draftKey.trim() || !draftProvider.baseUrl.trim() || !draftProvider.model.trim()} onClick={() => void save()}>{saving ? "保存中…" : "保存连接"}</button></div>
      </section> : <section className="cloud-connection">
        <span className={envReady ? "connection-state is-ready" : "connection-state"}>{envReady ? "会话已就绪" : "尚未连接"}</span>
        <p>模型服务由平台提供。</p>
        {!envReady ? <button disabled={saving || busy} onClick={() => void save()}>{saving ? "连接中…" : "重试连接"}</button> : null}
      </section>}
      {error ? <p className="connection-error" role="alert">{error}</p> : null}
      <ModelUsagePanel />
    </section>
  </div>;
}
