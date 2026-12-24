import { workspaceFetch as fetch } from "./workspace-fetch";
import { taskId } from './task-id';
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ListState } from "./GoalsWorkspace";
import { Plus, Sparkles } from "lucide-react";
import { playActionSound } from "./device-feedback";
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

type CurrentGoalsProps = Omit<Parameters<typeof FlexibleGoals>[0], "unknown" | "onChanged"> & { onChanged?: () => void };

export function CurrentGoals({ onChanged = () => {}, ...props }: CurrentGoalsProps) {
  const [unknown, setUnknown] = useState(30);
  useEffect(() => {
    if (!props.online) return;
    const controller = new AbortController();
    fetch(props.api + "/capacity-preferences", { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (data && !controller.signal.aborted) setUnknown(data.preferences.unknown); })
      .catch(() => {});
    return () => controller.abort();
  }, [props.api, props.online, props.refresh]);
  return <FlexibleGoals {...props} unknown={unknown} onChanged={onChanged}/>;
}

export function FlexibleGoals({
  api, online, date, unknown, taxonomy, tagPending, onCreateTag, onChanged,
  todayView, refresh, onCreate, onListState, intro, focusGoal,
}: {
  api: string; online: boolean; date: string; unknown: number; taxonomy: Taxonomy; tagPending: boolean;
  refresh: number; focusGoal?:string; onCreate?: () => void;
  onListState?: (state: ListState) => void; intro?: ReactNode;
  onCreateTag: (name: string) => Promise<Tag>; onChanged: () => void; todayView?: boolean;
}) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<GoalConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [readError, setReadError] = useState("");
  const [notice, setNotice] = useState("");
  const [activity, setActivity] = useState<{ id: string; count: number; achievement: boolean }>();
  const locked = useRef(false);
  const background = useRef<AbortController>();
  const [history, setHistory] = useState<{ id: string; rows: History[] } | null>(null);
  const [pastGoals, setPastGoals] = useState<Pick<Goal, "id" | "title">[] | null>(null);
  const base = api + "/flexible-goals";
  const target=useRef<HTMLDivElement>(null);
  const focused=useRef<string>();
  useEffect(()=>{
    if(focusGoal&&focusGoal!==focused.current&&target.current){
      focused.current=focusGoal;
      target.current.focus({preventScroll:true});
      target.current.scrollIntoView({block:"center"});
    }
  },[goals,focusGoal]);

  async function read(response: Response) {
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "操作失败");
    return data;
  }

  async function load(signal?: AbortSignal) {
    const url = base + "?date=" + encodeURIComponent(date) + (onListState ? "&checkHistory=true" : "");
    const data = await read(await fetch(url, { cache: "no-store", signal }));
    if (signal?.aborted) return;
    setGoals(data.goals);
    setLoaded(true);
    onListState?.(data.goals.length ? "populated" : data.hasPastGoals ? "past" : "empty");
  }

  // Refresh data in place so focus changes do not discard an editor or an expanded history.
  useEffect(() => {
    if (!online || locked.current) return;
    const controller = new AbortController();
    background.current = controller;
    const { signal } = controller;
    const requests = [load(signal).catch(cause => {
      if (!signal.aborted) onListState?.("failed");
      throw cause;
    })];
    if (history) requests.push(showHistory(history.id, signal));
    if (pastGoals) requests.push(loadPast(signal));
    void Promise.all(requests).then(() => {
      if (!signal.aborted) setReadError("");
    }).catch(() => {
      if (!signal.aborted) setReadError("目标同步失败，请稍后重试。");
    });
    return () => controller.abort();
  }, [base, online, date, refresh]);

  async function run(operation: () => Promise<void>) {
    if (locked.current) return;
    background.current?.abort();
    locked.current = true;
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "操作失败"); }
    finally { locked.current = false; setBusy(false); }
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
      body: JSON.stringify({ delta, periodStart: goal.periodStart, requestId: taskId() }),
    };
    const response = await send().catch(() => send());
    const data = await read(response);
    setGoals(current => current.map(item => item.id === goal.id && item.periodStart === goal.periodStart
      ? { ...item, completedCount: data.completedCount } : item));
    const achievement = data.achieved === true;
    if (delta === 1) playActionSound();
    setActivity(delta === 1 ? { id: goal.id, count: data.completedCount, achievement } : undefined);
    setNotice(achievement ? `${goal.title} · 本期目标已达成` : `${goal.title} · 已${delta === 1 ? "记录" : "撤销"}一次`);
    onChanged();
    if (history?.id === goal.id) {
      setHistory(null);
      await showHistory(goal.id);
    }
  }

  async function showHistory(id: string, signal?: AbortSignal) {
    const data = await read(await fetch(base + "/" + id + "/history", { cache: "no-store", signal }));
    if (!signal?.aborted) setHistory({ id, rows: data.history });
  }

  async function loadPast(signal?: AbortSignal) {
    const data = await read(await fetch(base + "/past", { cache: "no-store", signal }));
    if (!signal?.aborted) setPastGoals(data.goals);
  }

  if (!online) return null;
  return <section className={"flexible-section" + (todayView ? " today-goals today-card" : "")}>
    <div className="goal-heading">
      {onCreate ? <h1>我的灵活目标</h1> : <h2>灵活目标</h2>}
      {onCreate && <button className="primary-button" disabled={busy} onClick={onCreate}>
        <Plus size={17} aria-hidden="true"/>新建灵活目标
      </button>}
    </div>
    {intro}
    {readError && <p role="alert">{readError}</p>}
    {error && <p role="alert">{error}</p>}
    <div role="status">{notice}</div>
    {loaded && !goals.length && !intro && !readError &&
      <p className="muted">{onCreate ? "暂无当期灵活目标。" : "暂无灵活目标，可在目标页新建。"}</p>}
    {goals.map(goal => <div key={goal.id} ref={goal.id===focusGoal?target:undefined} tabIndex={goal.id===focusGoal?-1:undefined} className="flexible-card">
      <strong>{goal.title}</strong>
      <p>{cycles[goal.cycle]} · {goal.completedCount}/{goal.targetCount} 次
        {goal.paused ? " · 已暂停" : ""} · 每次 {goal.estimatedMinutes ?? unknown} 分钟</p>
      <div className="goal-taxonomy">
        {taxonomy.categories.filter(category => !category.isInbox && category.id === goal.categoryId).map(category => <small key={category.id}>{category.name}</small>)}
        {taxonomy.tags.filter(tag => goal.tagIds?.includes(tag.id)).map(tag => <small key={tag.id}>{tag.name}</small>)}
      </div>
      <GoalEnergy goal={goal} animate={activity?.id === goal.id && activity.count === goal.completedCount}/>
      {goal.completedCount >= goal.targetCount && <span className="today-achievement"
        data-celebrated={activity?.id === goal.id && activity.achievement}>
        <Sparkles size={16} aria-hidden="true"/> 已达标{goal.completedCount > goal.targetCount && ` · 超额 ${goal.completedCount - goal.targetCount} 次`}
      </span>}
      <div className="project-actions">
        <button className="primary-button" disabled={busy || !goal.canRecord} onClick={() => void run(() => progress(goal, 1))}>完成一次</button>
        <button className="text-button" disabled={busy || !goal.canRecord || goal.completedCount === 0}
          onClick={() => void run(() => progress(goal, -1))}>撤销一次</button>
        <button className="text-button" disabled={busy} aria-expanded={history?.id === goal.id} onClick={() => {
          if (history?.id === goal.id) { background.current?.abort(); setHistory(null); }
          else void run(() => showHistory(goal.id));
        }}>历史记录</button>
      </div>
      {history?.id === goal.id && <GoalHistory rows={history.rows}/>}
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
            if (window.confirm("删除此目标？已有完成记录将保留。")) void run(async () => {
              await read(await fetch(base + "/" + goal.id, { method: "DELETE" }));
              setPastGoals(null);
              setHistory(null);
              onChanged();
              await load();
            });
          }}>删除目标</button>
        </div>
      </details>
    </div>)}
    {!todayView && !intro && <>
      <button className="text-button" disabled={busy} aria-expanded={pastGoals !== null} onClick={() => {
        if (pastGoals !== null) {
          background.current?.abort();
          setPastGoals(null);
          setHistory(null);
        } else void run(() => loadPast());
      }}>已结束和已删除的目标</button>
      {pastGoals?.length === 0 && <p className="muted">暂无历史目标。</p>}
      {pastGoals?.map(goal => <div className="flexible-card" key={goal.id}>
        <button className="text-button" disabled={busy} aria-expanded={history?.id === goal.id} onClick={() => {
          if (history?.id === goal.id) { background.current?.abort(); setHistory(null); }
          else void run(() => showHistory(goal.id));
        }}>{goal.title}</button>
        {history?.id === goal.id && <GoalHistory rows={history.rows}/>}
      </div>)}
    </>}
    {editing && <GoalEditor goal={editing} taxonomy={taxonomy} tagPending={tagPending} onCreateTag={onCreateTag}
      onClose={() => setEditing(null)} onSave={async body => {
        background.current?.abort();
        const data = await patch(editing.id, body);
        setEditing(null);
        setNotice(data.effectiveDate ? `新周期设置从 ${data.effectiveDate} 起生效。` : "");
        onChanged();
        await load();
      }}/>}
  </section>;
}

function GoalHistory({ rows }: { rows: History[] }) {
  return <ul className="goal-history" aria-label="周期历史">
    {rows.map(row => <li key={row.periodStart}><time dateTime={row.periodStart}>{row.periodStart}</time>
      {row.cycle && " · " + cycles[row.cycle]} · {row.completedCount}{row.targetCount !== null && "/" + row.targetCount} 次</li>)}
    {!rows.length && <li>暂无记录</li>}
  </ul>;
}

function GoalEnergy({ goal, animate }: { goal: Goal; animate: boolean }) {
  const filled = Math.min(goal.completedCount, goal.targetCount);
  if (goal.targetCount > 10) return <progress className="goal-progress" aria-label="目标进度" max={goal.targetCount} value={filled}/>;
  return <div className="today-energy" aria-hidden="true">
    {Array.from({ length: goal.targetCount }, (_, index) =>
      <span key={index} data-filled={index < filled} data-lit={animate && goal.completedCount === index + 1}/>)}
  </div>;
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
