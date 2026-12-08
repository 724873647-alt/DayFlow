import { useEffect, useState } from "react";
import { WorkspaceDialog } from "./WorkspaceNavigation";
import { ClassificationFields, type Tag, type TaskClassification, type Taxonomy } from "./TaskTaxonomy";

const cycles = { day: "每日", week: "每周", month: "每月" };
type Cycle = keyof typeof cycles;
type GoalConfig = TaskClassification & {
  id: string; title: string; cycle: Cycle; targetCount: number; repeat: boolean;
  estimatedMinutes: number | null; paused: boolean;
};
type Goal = GoalConfig & { completedCount: number; periodStart: string; canRecord: boolean };
type History = { periodStart: string; completedCount: number; targetCount: number | null; cycle: Cycle | null };

export function FlexibleGoals({ api, online, date, unknown, taxonomy, tagPending, onCreateTag, onChanged }: {
  api: string; online: boolean; date: string; unknown: number; taxonomy: Taxonomy; tagPending: boolean;
  onCreateTag: (name: string) => Promise<Tag>; onChanged: () => void;
}) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [editing, setEditing] = useState<GoalConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<{ id: string; rows: History[] } | null>(null);
  const base = api + "/flexible-goals";

  async function read(response: Response) {
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "操作失败");
    return data;
  }

  async function load(signal?: AbortSignal) {
    const data = await read(await fetch(base + "?date=" + encodeURIComponent(date), { cache: "no-store", signal }));
    if (!signal?.aborted) setGoals(data.goals);
  }

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    void load(controller.signal).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [base, online, date]);

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "操作失败"); }
    finally { setBusy(false); }
  }

  async function patch(id: string, body: object) {
    return read(await fetch(base + "/" + id, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
  }

  async function progress(goal: Goal, delta: 1 | -1) {
    const send = () => fetch(base + "/" + goal.id + "/progress", options);
    const options = {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delta, periodStart: goal.periodStart, requestId: crypto.randomUUID() }),
    };
    const response = await send().catch(() => send());
    const data = await read(response);
    setGoals(current => current.map(item => item.id === goal.id ? { ...item, completedCount: data.completedCount } : item));
    setHistory(null);
    onChanged();
  }

  if (!online) return null;
  return <section className="flexible-section">
    <h2>灵活目标</h2>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!goals.length && <p className="muted">暂无灵活目标，可通过新建任务添加。</p>}
    {goals.map(goal => <div key={goal.id} className="flexible-card">
      <strong>{goal.title}</strong>
      <p>{cycles[goal.cycle]} · {goal.completedCount}/{goal.targetCount} 次
        {goal.paused ? " · 已暂停" : ""} · 每次 {goal.estimatedMinutes ?? unknown} 分钟</p>
      <div className="goal-taxonomy">
        {taxonomy.categories.filter(category => !category.isInbox && category.id === goal.categoryId).map(category => <small key={category.id}>{category.name}</small>)}
        {taxonomy.tags.filter(tag => goal.tagIds?.includes(tag.id)).map(tag => <small key={tag.id}>{tag.name}</small>)}
      </div>
      <progress aria-label="目标进度" style={{ width: "100%" }} max={goal.targetCount} value={Math.min(goal.targetCount, goal.completedCount)}/>
      <div className="project-actions">
        <button className="primary-button" disabled={busy || !goal.canRecord} onClick={() => void run(() => progress(goal, 1))}>完成一次</button>
        <button className="text-button" disabled={busy || !goal.canRecord || goal.completedCount === 0}
          onClick={() => void run(() => progress(goal, -1))}>撤销一次</button>
      </div>
      <details><summary>目标设置</summary>
        <div className="project-actions">
          <button className="text-button" disabled={busy} onClick={() => void run(async () => {
            const data = await read(await fetch(base + "/" + goal.id + "/config", { cache: "no-store" }));
            setEditing(data.goal);
          })}>编辑目标</button>
          <button className="text-button" disabled={busy} onClick={() => void run(async () => {
            await patch(goal.id, { paused: !goal.paused });
            onChanged();
            await load();
          })}>{goal.paused ? "恢复目标" : "暂停目标"}</button>
          <button className="text-button" disabled={busy} onClick={() => {
            if (history?.id === goal.id) setHistory(null);
            else void run(async () => {
              const data = await read(await fetch(base + "/" + goal.id + "/history"));
              setHistory({ id: goal.id, rows: data.history });
            });
          }}>历史记录</button>
          <button className="text-button" disabled={busy} onClick={() => {
            if (window.confirm("删除此目标？已有完成记录将保留。")) void run(async () => {
              await read(await fetch(base + "/" + goal.id, { method: "DELETE" }));
              onChanged();
              await load();
            });
          }}>删除目标</button>
        </div>
        {history?.id === goal.id && <div>
          {history.rows.map(row => <p key={row.periodStart}>{row.periodStart}
            {row.cycle && " · " + cycles[row.cycle]} · {row.completedCount}{row.targetCount !== null && "/" + row.targetCount} 次</p>)}
          {!history.rows.length && <p>暂无记录</p>}
        </div>}
      </details>
    </div>)}
    {editing && <GoalEditor goal={editing} taxonomy={taxonomy} tagPending={tagPending} onCreateTag={onCreateTag}
      onClose={() => setEditing(null)} onSave={async body => {
        const data = await patch(editing.id, body);
        setEditing(null);
        setNotice(data.effectiveDate ? `新周期设置从 ${data.effectiveDate} 起生效。` : "");
        onChanged();
        await load();
      }}/>}
  </section>;
}

function GoalEditor({ goal, taxonomy, tagPending, onCreateTag, onClose, onSave }: {
  goal: GoalConfig; taxonomy: Taxonomy; tagPending: boolean; onCreateTag: (name: string) => Promise<Tag>;
  onClose: () => void; onSave: (body: object) => Promise<void>;
}) {
  const [draft, setDraft] = useState(goal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <WorkspaceDialog variant="modal taxonomy-modal project-editor" label="编辑灵活目标"
    onClose={() => { if (!busy && !tagPending) onClose(); }}>
    <form
      onSubmit={async event => {
        event.preventDefault();
        if (busy || tagPending || !draft.title.trim()) return;
        setBusy(true);
        setError("");
        try {
          await onSave({
            title: draft.title, cycle: draft.cycle, targetCount: draft.targetCount, repeat: draft.repeat,
            estimatedMinutes: draft.estimatedMinutes,
            categoryId: draft.categoryId === goal.categoryId ? undefined : draft.categoryId,
            tagIds: draft.tagIds === goal.tagIds ? undefined : draft.tagIds,
          });
        } catch (cause) { setError(cause instanceof Error ? cause.message : "保存失败"); }
        finally { setBusy(false); }
      }}>
      <h2>编辑灵活目标</h2>
      <label>目标名称<input data-initial-focus required maxLength={240} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })}/></label>
      <label>周期<select aria-label="周期" value={draft.cycle} onChange={event => setDraft({ ...draft, cycle: event.target.value as Cycle })}>
        {Object.entries(cycles).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
      <label>目标次数<input required type="number" min={1} max={1000} value={draft.targetCount || ""}
        onChange={event => setDraft({ ...draft, targetCount: Number(event.target.value) })}/></label>
      <label>每次预计耗时（分钟）<input type="number" min={1} max={10080} value={draft.estimatedMinutes ?? ""}
        onChange={event => setDraft({ ...draft, estimatedMinutes: event.target.value ? Number(event.target.value) : null })}/></label>
      <label><input type="checkbox" checked={draft.repeat} onChange={event => setDraft({ ...draft, repeat: event.target.checked })}/> 下个周期自动延续</label>
      <small>周期设置变更从目标所在时区的次日生效。</small>
      <details><summary>分类与标签</summary>
        <ClassificationFields taxonomy={taxonomy} value={draft} onCreateTag={onCreateTag}
          onChange={value => setDraft(current => ({ ...current, categoryId: value.categoryId, tagIds: value.tagIds }))}/>
      </details>
      {error && <p role="alert">{error}</p>}
      <div className="project-actions">
        <button className="primary-button" disabled={busy || tagPending || !draft.title.trim()}>保存目标</button>
        <button type="button" className="text-button" disabled={busy} onClick={onClose}>取消</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
