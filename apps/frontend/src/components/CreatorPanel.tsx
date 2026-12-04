import React, { useEffect, useState } from "react";
import type { LocalIfPreview, LocalIfDetail, PublicStoryPackOption, PublicWorldOption } from "@reroll/shared";
import { deleteLocalIf, fetchLocalIf, generateLocalIf, saveLocalIf } from "../lib/api";
import { userErrorMessage } from "../lib/lifeUi";

interface Props {
  active: boolean;
  worlds: PublicWorldOption[];
  initialWorldId: string;
  works: PublicStoryPackOption[];
  envReady: boolean;
  libraryError: string;
  onRefresh: () => Promise<void>;
  onSelect: (work: PublicStoryPackOption) => Promise<void>;
  onSettings: () => void;
  onClose: () => void;
}

function download(name: string, value: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2) + "\n"], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url; link.download = name; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CreatorPanel(props: Props): React.JSX.Element {
  const [tab, setTab] = useState<"create" | "library">("create");
  const [worldMode, setWorldMode] = useState<"existing" | "custom">("existing");
  const [worldId, setWorldId] = useState(props.initialWorldId || props.worlds[0]?.id || "");
  const [background, setBackground] = useState("");
  const [goal, setGoal] = useState("");
  const [lifeIdea, setLifeIdea] = useState("");
  const [encounters, setEncounters] = useState("");
  const [style, setStyle] = useState("");
  const [preview, setPreview] = useState<LocalIfPreview>();
  const [detail, setDetail] = useState<LocalIfDetail>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<PublicStoryPackOption>();
  useEffect(() => {
    if (props.active && !preview && !goal && !lifeIdea && !background && !encounters && !style) setWorldId(props.initialWorldId || props.worlds[0]?.id || "");
  }, [props.active, props.initialWorldId]);

  async function select(work: PublicStoryPackOption): Promise<void> {
    setBusy("select"); setError("");
    try { await props.onSelect(work); }
    catch (reason) { setError(userErrorMessage(reason, "暂时无法切换人生，请重试。")); }
    finally { setBusy(""); }
  }

  async function generate(): Promise<void> {
    setBusy("generate"); setError("");
    try {
      const result = await generateLocalIf({ worldId, finalGoal: goal,
        ...(lifeIdea.trim() ? { lifeIdea } : {}),
        ...(worldMode === "custom" ? { worldBackground: background } : {}),
        ...(encounters.trim() ? { encounters } : {}), ...(style.trim() ? { style } : {}) });
      setPreview(result); setDetail(undefined); setSaved(false);
    } catch (reason) { setError(userErrorMessage(reason, "生成未完成，输入已保留，请重试。")); }
    finally { setBusy(""); }
  }
  async function save(): Promise<void> {
    if (!preview) return;
    setBusy("save"); setError("");
    try {
      await saveLocalIf(preview);
      setSaved(true);
      await props.onRefresh();
      setDetail(await fetchLocalIf(preview.storyPack.id));
    } catch (reason) { setError(userErrorMessage(reason, "保存未完成，生成稿仍在，可再次保存。")); }
    finally { setBusy(""); }
  }
  async function inspect(work: PublicStoryPackOption): Promise<void> {
    setBusy("read"); setError("");
    try {
      const value = await fetchLocalIf(work.id);
      setDetail(value); setPreview({ storyPack: value.storyPack, ...(value.worldBackground !== undefined ? { worldBackground: value.worldBackground } : {}) });
      setSaved(true); setTab("create");
    } catch (reason) { setError(userErrorMessage(reason, "暂时无法读取作品。")); }
    finally { setBusy(""); }
  }
  async function remove(): Promise<void> {
    if (!deleteTarget) return;
    setBusy("delete"); setError("");
    try {
      await deleteLocalIf(deleteTarget.id);
      if (preview?.storyPack.id === deleteTarget.id) { setPreview(undefined); setDetail(undefined); setSaved(false); }
      setDeleteTarget(undefined); await props.onRefresh();
    } catch (reason) { setError(userErrorMessage(reason, "删除未完成，请重试。")); }
    finally { setBusy(""); }
  }
  const selected = preview?.storyPack;
  const option = selected ? { id:selected.id,revision:selected.revision,worldId:selected.worldId,name:selected.name,
    tagline:selected.tagline,summary:selected.summary,source:"local" as const } : undefined;
  return (
    <section className="creator-panel" aria-labelledby="creator-title">
      <header className="creator-heading">
        <div><small>让下一个故事，从你的想法开始</small><h2 id="creator-title">创作广场</h2><p>作品保存在当前本地安装中。</p></div>
        <button className="ghost" disabled={Boolean(busy)} onClick={props.onClose}>返回人生</button>
      </header>
      <nav className="creator-tabs" aria-label="创作页面">
        <button className={tab === "create" ? "selected" : "ghost"} disabled={Boolean(busy)} onClick={() => setTab("create")}>创作人生</button>
        <button className={tab === "library" ? "selected" : "ghost"} disabled={Boolean(busy)} onClick={() => setTab("library")}>我的作品 · {props.works.length}</button>
      </nav>
      {props.libraryError ? <p className="connection-error" role="alert">{props.libraryError} <button className="text-button" onClick={() => void props.onRefresh().catch(() => undefined)}>重新读取</button></p> : null}
      {error ? <p className="connection-error" role="alert">{error}</p> : null}
      {tab === "library" ? (
        <div className="creator-library">
          {!props.works.length ? <div className="creator-empty"><span>✧</span><h3>第一段人生，等你落笔</h3><p>写下世界、奇遇与目标，生成你的第一部作品。</p><button onClick={() => setTab("create")}>开始创作</button></div> : null}
          {props.works.map(work => (
            <article className="creator-work" key={work.id}>
              <small>{props.worlds.find(world => world.id === work.worldId)?.name ?? work.worldId} · 本地作品</small>
              <h3>{work.name}</h3><p>{work.tagline}</p>
              <div className="creator-work-actions">
                <button disabled={Boolean(busy)} onClick={() => void inspect(work)}>查看作品</button>
                <button className="ghost" disabled={Boolean(busy)} onClick={() => void select(work)}>选择开局</button>
                <button className="text-button" disabled={Boolean(busy)} onClick={() => setDeleteTarget(work)}>删除</button>
              </div>
              {deleteTarget?.id === work.id ? <div className="creator-delete" role="alertdialog" aria-label="删除本地作品"><p>删除《{work.name}》？已经开始和保存的人生仍可继续。</p><button className="ghost" disabled={Boolean(busy)} onClick={() => setDeleteTarget(undefined)}>取消删除</button><button disabled={Boolean(busy)} onClick={() => void remove()}>确认删除</button></div> : null}
            </article>
          ))}
        </div>
      ) : selected ? (
        <article className="creator-preview" aria-label="完整IF预览">
          <div className="creator-preview-heading"><small>{saved ? "已保存的本地作品" : "生成完成 · 尚未保存"}</small><h3>{selected.name}</h3><p>{selected.tagline}</p><p>{selected.summary}</p></div>
          {preview?.worldBackground ? <details className="creator-background"><summary>自创世界背景</summary><p>{preview.worldBackground}</p></details> : null}
          {selected.style ? <details className="creator-background"><summary>叙事文风</summary><p>{selected.style}</p></details> : null}
          <div className="creator-acts">{selected.acts.map((act, index) => (
            <section key={act.id}><small>人生第 {index + 1} 阶段</small><h4>{act.label}</h4>
              <dl><dt>可能遇见的事物</dt><dd>{act.setting}</dd><dt>发展过程</dt><dd>{act.development}</dd><dt>阶段目标</dt><dd>{act.goal}</dd></dl>
            </section>
          ))}</div>
          <footer className="creator-preview-actions">
            <button className="ghost" disabled={Boolean(busy)} onClick={() => { setPreview(undefined); setError(""); }}>返回创作表单</button>
            <button className="ghost" disabled={Boolean(busy)} onClick={() => download("story-pack.json", selected)}>导出IF</button>
            {detail?.world ? <button className="ghost" disabled={Boolean(busy)} onClick={() => download("world.story.json", detail.world)}>导出世界背景</button> : null}
            {!saved ? <button disabled={Boolean(busy)} onClick={() => void save()}>{busy === "save" ? "保存中…" : "保存为本地作品"}</button>
              : <button disabled={Boolean(busy)} onClick={() => option && void select(option)}>选择开局</button>}
          </footer>
        </article>
      ) : (
        <form className="creator-form" onSubmit={event => { event.preventDefault(); void generate(); }}>
          <fieldset disabled={Boolean(busy)}>
            <h3>故事发生在哪里</h3>
            <div className="creator-world-modes">
              <label><input type="radio" name="creator-world-mode" checked={worldMode === "existing"} onChange={() => setWorldMode("existing")} />已有世界</label>
              <label><input type="radio" name="creator-world-mode" checked={worldMode === "custom"} onChange={() => setWorldMode("custom")} />自由编写</label>
            </div>
            <label>{worldMode === "existing" ? "选择世界" : "年龄与属性规则底板"}
              <select value={worldId} onChange={event => setWorldId(event.target.value)}>{props.worlds.map(world => <option value={world.id} key={world.id}>{world.name}</option>)}</select>
            </label>
            {worldMode === "custom" ? <label>世界背景<textarea required rows={6} maxLength={40000} value={background} onChange={event => setBackground(event.target.value)} placeholder="这个世界是什么样，人生从什么时代开始？" /></label> : null}
            <label>通关目标<textarea required rows={3} maxLength={40000} value={goal} onChange={event => setGoal(event.target.value)} placeholder="例如：从山野少年成长为名震天下的一代宗师。" /></label>
            <label>人生设想 <small>选填</small><textarea rows={3} maxLength={40000} value={lifeIdea} onChange={event => setLifeIdea(event.target.value)} placeholder="想讲一段怎样的人生？可以写起点、成长方向和面对的危机。" /></label>
            <label>奇遇与补充素材 <small>选填</small><textarea rows={6} maxLength={40000} value={encounters} onChange={event => setEncounters(event.target.value)} placeholder="可以遇见的人物、地点、器物、力量，或你想看到的独特经历。" /></label>
            <label>文风偏好 <small>选填</small><input maxLength={40000} value={style} onChange={event => setStyle(event.target.value)} placeholder="例如：轻快幽默，富有江湖气。" /></label>
          </fieldset>
          <footer className="creator-form-actions">
            {!props.envReady ? <p>生成前请先<button type="button" className="text-button" onClick={props.onSettings}>连接模型服务</button>。</p> : <p>补齐三段连续人生，生成后可完整预览。</p>}
            <button type="submit" disabled={Boolean(busy) || !props.envReady || !worldId || !goal.trim() || worldMode === "custom" && !background.trim()}>{busy === "generate" ? "正在创作这段人生…" : "生成人生IF"}</button>
          </footer>
        </form>
      )}
    </section>
  );
}
