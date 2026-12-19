import { TaskPriority } from "./TaskPriority";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Circle, Sparkles, Undo2 } from "lucide-react";
import type { Task } from "./App";
import { readDevicePreference, writeDevicePreference } from "./WorkspaceNavigation";
import { todayData } from "./today-data";
import "./today.css";

export function TodayWorkspace({ tasks, date, online, goals, suggestions, onEdit, onPatch, onMove, onCalendar }: {
  tasks: Task[];
  date: string;
  online: boolean;
  goals: ReactNode;
  suggestions: ReactNode;
  onEdit: (task: Task) => void;
  onPatch: (id: string, patch: Record<string, unknown>) => Promise<Task>;
  onMove: (task: Task, date: string) => Promise<Task>;
  onCalendar: () => void;
}) {
  const { plan, done, next, actual, unscheduled } = todayData(tasks, date);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const locked = useRef(new Set<string>());
  const previous = useRef(new Map<string, { completedAt: Task["completedAt"]; status: "pending" | "active" }>());
  const [feedback, setFeedback] = useState<{ text: string; error: boolean; achievement?: boolean }>();
  const [scheduleError, setScheduleError] = useState<{ id: string; text: string }>();
  const [completion, setCompletion] = useState<{ date: string; id: string; completedAt: Task["completedAt"] }>();
  const [celebrated, setCelebrated] = useState<string>();
  const percent = plan.length ? done / plan.length * 100 : 0;
  const allDone = plan.length > 0 && done === plan.length;

  useEffect(() => {
    if (!completion) return;
    setCompletion(undefined);
    if (!allDone || completion.date !== date ||
        !plan.some(task => task.id === completion.id && task.completedAt === completion.completedAt)) return;
    if (readDevicePreference("today-plan-achieved") === date || celebrated === date) return;
    writeDevicePreference("today-plan-achieved", date);
    setCelebrated(date);
    setFeedback({ text: "今日计划全部完成", error: false, achievement: true });
  }, [allDone, celebrated, completion, date, plan]);

  async function change(task: Task, action: "status" | "schedule") {
    if (!online || locked.current.has(task.id)) return;
    locked.current.add(task.id);
    setBusy(new Set(locked.current));
    try {
      if (action === "schedule") {
        setScheduleError(undefined);
        await onMove(task, date);
        setFeedback({ text: `已安排到今天 · ${task.title}`, error: false });
      } else if (task.completed) {
        const prior = previous.current.get(task.id);
        await onPatch(task.id, { status: prior && prior.completedAt === task.completedAt ? prior.status : "pending" });
        previous.current.delete(task.id);
        setFeedback({ text: `已撤销完成 · ${task.title}`, error: false });
      } else {
        const updated = await onPatch(task.id, { status: "done" });
        previous.current.set(task.id, { completedAt: updated.completedAt, status: task.inProgress ? "active" : "pending" });
        if (updated.completed && updated.plannedDate === date) {
          setCompletion({ date, id: updated.id, completedAt: updated.completedAt });
        }
        setFeedback({ text: `已完成 · ${task.title}`, error: false });
      }
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "保存失败，请重试";
      if (action === "schedule") setScheduleError({ id: task.id, text });
      else setFeedback({ text, error: true });
    } finally {
      locked.current.delete(task.id);
      setBusy(new Set(locked.current));
    }
  }

  function taskRow(task: Task, action: "status" | "schedule", showTime = false, key = task.id) {
    const label = action === "schedule" ? "安排今天" : task.completed ? "撤销完成" : "完成";
    return <li key={key} className="today-row" data-completed={task.completed}>
      <div className="today-task-info">
        <button type="button" className="text-button today-task-name" onClick={() => onEdit(task)}>{task.title}</button> <TaskPriority priority={task.priority} />
        <small>{showTime && task.completedAt
          ? new Date(task.completedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
          : task.inProgress ? "进行中" : task.completed ? "已完成" : task.category}</small>
        {action === "schedule" && scheduleError?.id === task.id &&
          <small className="today-error" role="alert">{scheduleError.text}</small>}
      </div>
      {action === "schedule" && task.inProgress ? <small>进行中</small> :
      <button type="button" className="text-button today-action" disabled={!online}
        aria-disabled={busy.has(task.id) || undefined}
        aria-label={`${label}：${task.title}`} onClick={() => void change(task, action)}>
        {action === "status" && (task.completed ? <Undo2 size={16} aria-hidden="true"/> : <Circle size={16} aria-hidden="true"/>)}
        {label}
      </button>}
    </li>;
  }

  return <section className="today-workspace" aria-labelledby="today-heading">
    <header className="today-header">
      <time dateTime={date}>{new Date(date + "T12:00:00").toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" })}</time>
      <h1 id="today-heading">今日</h1>
    </header>
    <div className="today-overview">
      <section className="today-card today-progress" aria-label="今日计划进度">
        <div className="today-ring" role={plan.length ? "progressbar" : undefined}
          aria-label={plan.length ? "今日计划进度" : undefined} aria-hidden={!plan.length}
          aria-valuenow={plan.length ? Math.round(percent) : undefined}>
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="43" pathLength="100"/>
            <circle cx="50" cy="50" r="43" pathLength="100" strokeDashoffset={100 - percent} className="today-ring-fill"/>
          </svg>
          <strong>{plan.length ? `${Math.round(percent)}%` : "—"}</strong>
        </div>
        <div>
          <h2>今日计划进度</h2>
          <p>{plan.length ? `已完成 ${done} / ${plan.length} 项` : "今天还没有安排任务"}</p>
          {allDone && <span className="today-achievement" data-celebrated={feedback?.achievement && celebrated === date}>
            <Sparkles size={16} aria-hidden="true"/> 今日计划全部完成
          </span>}
        </div>
      </section>
      <section className="today-card">
        <h2>下一件事</h2>
        {next ? <ul className="today-list">{taskRow(next, "status", false, "next")}</ul> : <p>{allDone ? "今天的计划已完成" : "暂无推荐任务"}</p>}
        {next && <a className="text-button today-plan-link" href="#today-plan" onClick={event => {
          event.preventDefault();
          document.getElementById("today-plan")?.focus();
        }}>查看今日计划</a>}
      </section>
    </div>
    {!online && <p className="today-offline">任务列表尚未同步，连接后可查看并更新今日工作台。</p>}
    <div className="today-feedback" role="status">{!feedback?.error && feedback?.text}</div>
    {feedback?.error && <p className="today-error" role="alert">{feedback.text}</p>}
    <section className="today-card" aria-labelledby="today-plan">
      <div className="today-card-heading">
        <h2 id="today-plan" tabIndex={-1}>今日计划</h2>
        <button type="button" className="text-button" onClick={onCalendar}>查看日历</button>
      </div>
      {plan.length ? <ul className="today-list">{plan.map(task => taskRow(task, "status"))}</ul>
        : <p>可以从未安排任务中选择一项安排到今天。</p>}
    </section>
    {goals}
    <details className="today-card today-disclosure">
      <summary>未安排任务 · {unscheduled.length} 项</summary>
      {unscheduled.length ? <ul className="today-list">{unscheduled.map(task => taskRow(task, "schedule"))}</ul> : <p>暂无未安排任务。</p>}
    </details>
    <details className="today-card today-disclosure">
      <summary>智能安排</summary>
      {suggestions}
    </details>
    <details className="today-card today-disclosure">
      <summary>今日实际完成 · {actual.length} 项</summary>
      {actual.length ? <ul className="today-list">{actual.map(task => taskRow(task, "status", true))}</ul> : <p>暂无完成记录。</p>}
    </details>
  </section>;
}
