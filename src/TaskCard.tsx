import { CalendarDateInput } from "./CalendarDateInput";
import { TaskActions } from "./TaskActions";
import { TaskPriority, dateConflict, conflictMessage } from "./TaskPriority";
import { useRef, useState, type PointerEvent } from "react";
import { CalendarDays, CheckCircle2, Circle } from "lucide-react";
import type { Task } from "./App";
import { displayDate, localDay, offsetDay } from "./calendar-data";
import { WorkspaceDialog } from "./WorkspaceNavigation";
import "./task-card.css";

export function TaskCard({ task, today, labels, online, onToggle, onEdit, onSchedule, onDelete }: {
  task: Task; today: string; labels: string[]; online: boolean;
  onToggle: () => Promise<void>; onEdit: () => void; onSchedule: () => void; onDelete: () => Promise<void>;
}) {
  const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const movable = online && !task.completed && !task.inProgress;
  const due = task.dueDate?.slice(0, 10);

  async function act(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (error) { setError(error instanceof Error ? error.message : "保存失败，请重试"); }
    finally { locked.current = false; setBusy(false); }
  }

  function start(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "touch" || !event.isPrimary || !online || busy || task.completed) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function move(event: PointerEvent<HTMLElement>) {
    const origin = gesture.current;
    if (!origin || origin.id !== event.pointerId) return;
    const dy = Math.abs(event.clientY - origin.y);
    if (dy > 12 && dy >= Math.abs(event.clientX - origin.x)) gesture.current = null;
  }

  function finish(event: PointerEvent<HTMLElement>) {
    const origin = gesture.current;
    if (!origin || origin.id !== event.pointerId) return;
    gesture.current = null;
    const dx = event.clientX - origin.x;
    if (Math.abs(dx) < 64 || Math.abs(dx) < 1.5 * Math.abs(event.clientY - origin.y)) return;
    // Pointer-up cancellation alone does not suppress the ensuing click.
    const card = event.currentTarget;
    const cancelClick = (click: MouseEvent) => {
      if (!click.detail) return;
      click.preventDefault();
      click.stopPropagation();
    };
    card.addEventListener("click", cancelClick, { capture: true, once: true });
    window.setTimeout(() => card.removeEventListener("click", cancelClick, true), 350);
    if (dx > 0) void act(onToggle);
    else if (movable) onSchedule();
  }

  return <article className="task-card" data-completed={task.completed} onPointerDown={start}
    onPointerMove={move} onPointerUp={finish} onPointerCancel={() => { gesture.current = null; }}>
    <button className="check-button" disabled={!online || busy} aria-label={(task.completed ? "撤销完成 " : "完成任务 ") + task.title}
      onClick={() => void act(onToggle)}>{task.completed ? <CheckCircle2 size={21} /> : <Circle size={21} />}</button>
    <div className="task-card-content">
      <button className="task-card-title text-button" disabled={busy} onClick={onEdit}>{task.title}</button>
      <div className="task-card-meta">
        {task.completed ? <span>已完成{task.completedAt ? " · " + displayDate(localDay(new Date(task.completedAt))) : ""}</span> : <>
          {task.inProgress && <span>进行中</span>}
          <TaskPriority priority={task.priority} />
          {due && <span className={due <= today ? "task-card-emphasis" : undefined}>
            {due < today ? "逾期" : due === today ? "今天截止" : "截止"} · {displayDate(due)}</span>}
          <span>{task.plannedDate ? "计划 · " + displayDate(task.plannedDate) : "待安排"}</span>
        </>}
        {task.completed
          ? task.actualMinutes != null && <span>实际 {task.actualMinutes} 分钟</span>
          : task.estimatedMinutes != null && <span>预计 {task.estimatedMinutes} 分钟</span>}
        {labels.length > 0 && <span>{labels.join(" · ")}</span>}
      </div>
    </div>
    <TaskActions title={task.title}>
      <button className="text-button" disabled={busy} onClick={onEdit}>编辑</button>
      {movable && <button className="text-button" disabled={busy} onClick={onSchedule}><CalendarDays size={16} /> 改期</button>}
      <button className="text-button" disabled={busy} onClick={() => {
        if (window.confirm("删除任务「" + task.title + "」？")) void act(onDelete);
      }}>删除任务</button>
    </TaskActions>
    {error && <p className="task-card-error" role="alert">{error}</p>}
  </article>;
}

export function TaskScheduleDialog({ task, today, onSave, onClose }: {
  task: Task; today: string; onSave: (date: string | null) => Promise<void>; onClose: () => void;
}) {
  const [destination, setDestination] = useState(task.plannedDate && task.plannedDate >= today ? task.plannedDate : today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);

  async function save(date: string | null) {
    if (locked.current || (date && dateConflict(date, task.dueDate))) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      if (date !== (task.plannedDate ?? null)) await onSave(date);
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : "改期失败，请重试");
      locked.current = false;
      setBusy(false);
    }
  }

  return <WorkspaceDialog label={"改期 " + task.title} variant="modal taxonomy-modal task-schedule"
    onClose={() => { if (!locked.current) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); void save(destination); }}>
      <h3>改期</h3><p>{task.title} · {task.plannedDate ? displayDate(task.plannedDate) : "待安排"}</p>
      <label className="schedule-date-label">目标日期<CalendarDateInput required min={today} data-initial-focus value={destination}
        disabled={busy} onChange={event => setDestination(event.target.value)} /></label>
      {dateConflict(destination, task.dueDate) && <p role="alert">{conflictMessage}</p>}
      <div className="task-schedule-actions">
        <button type="button" className="text-button" disabled={busy} onClick={() => setDestination(today)}>今天</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => setDestination(offsetDay(today, 1))}>明天</button>
        <button type="button" className="text-button" disabled={busy || !task.plannedDate} onClick={() => void save(null)}>取消安排</button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="task-schedule-actions">
        <button type="button" className="text-button" disabled={busy} onClick={onClose}>关闭</button>
        <button className="primary-button" disabled={busy || !destination || dateConflict(destination, task.dueDate)}>保存日期</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
