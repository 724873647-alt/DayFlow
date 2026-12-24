import { workspaceFetch as fetch } from "./workspace-fetch";
import { CalendarDateInput } from "./CalendarDateInput";
import { TaskActions } from "./TaskActions";
import { TaskPriority, dateConflict, conflictMessage } from "./TaskPriority";
import { useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent } from "react";
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Circle, GripVertical } from "lucide-react";
import type { Task } from "./App";
import { FlexibleGoals } from "./FlexibleGoals";
import type { Tag, Taxonomy } from "./TaskTaxonomy";
import { WorkspaceDialog } from "./WorkspaceNavigation";
import { compareCalendarTasks, displayDate, calendarDate, calendarRange, compactCalendarCaption, footprintLevel, navigateCalendar, offsetDay, type CalendarPeriod, type CalendarView } from "./calendar-data";
import "./calendar.css";

type Props = {
  api: string;
  today: string;
  tasks: Task[];
  online: boolean;
  refreshVersion: number;
  onGoalsChanged: () => void;
  taxonomy: Taxonomy;
  tagPending: boolean;
  onCreateTag: (name: string) => Promise<Tag>;
  onChange: (id: string, patch: Record<string, unknown>) => Promise<Task>;
  onMove: (task: Task, to: string | null) => Promise<Task>;
  onReload: () => Promise<void>;
  onEdit: (task: Task) => void;
  onDelete: (id: string) => Promise<void>;
};

type ScheduleBlock = {
  kind: "task" | "rest";
  start: string;
  end: string;
  taskId?: string;
  title: string;
  status?: "pending" | "active" | "done" | "skipped";
};
type ScheduleDay = { date: string; blocks: ScheduleBlock[] };

type CapacityDay = { date: string; load: number; budget: number };
type Proposal = {
  reason: string;
  moves: { id: string; title: string; from: string | null; to: string; minutes: number }[];
  unplaced: { id: string; title: string; reason: string }[];
  reservations?: { title: string; periodStart: string; remaining: number; minutes: number; reservedMinutes: number; reason: string }[];
  days?: CapacityDay[];
};

const periods = { day: "日", week: "周", month: "月" };
const weekdays = ["一", "二", "三", "四", "五", "六", "日"];

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const dateLabel = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" });
const monthLabel = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
const completionTime = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
const atNoon = (day: string) => new Date(day + "T12:00:00");

export function CalendarWorkspace({
  api, today, tasks, online, onChange, onMove, onReload, onEdit, onDelete,
  refreshVersion, onGoalsChanged, taxonomy, tagPending, onCreateTag,
}: Props) {
  const [calendarView, setCalendarView] = useState<CalendarView>("plan");
  const [mode, setMode] = useState<CalendarPeriod>("week");
  const [anchor, setAnchor] = useState(today);
  const [showDatePanel, setShowDatePanel] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [scheduleRange, setScheduleRange] = useState<{ key: string; days: ScheduleDay[] }>();
  const [scheduleLoadError, setScheduleLoadError] = useState("");
  const [unknown, setUnknown] = useState(30);
  const [capacityDays, setCapacityDays] = useState<CapacityDay[]>([]);
  const [capacityRefresh, setCapacityRefresh] = useState(0);
  const [schedule, setSchedule] = useState<Task | null>(null);
  const [destination, setDestination] = useState("");
  const [scheduleError, setScheduleError] = useState("");
  const [undo, setUndo] = useState<{ task: Task; previous: string | null } | null>(null);
  const [dragging, setDragging] = useState<Task | null>(null);
  const [heldTask, setHeldTask] = useState<string | null>(null);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const [focusDate, setFocusDate] = useState(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const [animation, setAnimation] = useState("period");
  const [landed, setLanded] = useState<{ date: string; sequence: number }>();
  const [returnCount, setReturnCount] = useState(0);
  const press = useRef<{ id: number; x: number; y: number; timer: number; ready: boolean }>();
  const { dates, leadingDays } = calendarRange(anchor, mode);
  const start = dates[0], end = dates[dates.length - 1];
  const plan = calendarView === "plan";

  const byDay = useMemo(() => {
    const grouped = new Map<string, Task[]>();
    for (const task of tasks) {
      const date = calendarDate(task, calendarView);
      if (!date) continue;
      const day = grouped.get(date) ?? [];
      day.push(task);
      grouped.set(date, day);
    }
    for (const day of grouped.values()) day.sort((a, b) => compareCalendarTasks(a, b, calendarView));
    return grouped;
  }, [tasks, calendarView]);
  const rangeKey = start + ":" + end;
  const savedDays = scheduleRange?.key === rangeKey ? scheduleRange.days : [];
  const visibleBlocks = new Map(savedDays.map(day => [
    day.date, plan ? day.blocks : day.blocks.filter(block => block.kind === "task" && block.status === "done"),
  ]));
  const dayBlocks = visibleBlocks.get(anchor) ?? [];
  const dayTasks = byDay.get(anchor) ?? [];
  const unplanned = plan ? tasks.filter(task => !task.completed &&
    (!task.plannedDate || task.plannedDate < today && !dates.includes(task.plannedDate))) : [];

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    fetch(api + "/capacity-preferences", { signal: controller.signal })
      .then(response => { if (!response.ok) throw Error(); return response.json(); })
      .then(data => setUnknown(data.preferences.unknown))
      .catch(() => { if (!controller.signal.aborted) setMessage("容量读取失败，暂显示默认参考值"); });
    return () => controller.abort();
  }, [api, online]);

  useEffect(() => {
    const refresh = () => setCapacityRefresh(count => count + 1);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    setCapacityDays([]);
    if (!online || !plan || end < today) return;
    const controller = new AbortController();
    fetch(api + "/planning/capacity", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ start, end, timeZone: timeZone() }), signal: controller.signal,
    }).then(response => { if (!response.ok) throw Error(); return response.json(); })
      .then(data => { if (!controller.signal.aborted) setCapacityDays(data.days); })
      .catch(() => {});
    return () => controller.abort();
  }, [api, start, end, today, online, plan, tasks, refreshVersion, capacityRefresh]);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    setScheduleLoadError("");
    fetch(api + "/daily-schedules?" + new URLSearchParams({ start, end }), { signal: controller.signal })
      .then(response => { if (!response.ok) throw Error(); return response.json(); })
      .then(data => { if (!controller.signal.aborted) setScheduleRange({ key: rangeKey, days: data.days }); })
      .catch(() => { if (!controller.signal.aborted) setScheduleLoadError("已保存日程读取失败"); });
    return () => controller.abort();
  }, [api, online, start, end, rangeKey, capacityRefresh, tasks]);

  useEffect(() => {
    if (!focusDate) return;
    detailHeading.current?.focus({ preventScroll: true });
    if (window.matchMedia("(width < 768px)").matches) {
      detailHeading.current?.scrollIntoView({ block: "nearest" });
    }
    setFocusDate(false);
  }, [focusDate]);

  function clearPress() {
    window.clearTimeout(press.current?.timer);
    press.current = undefined;
    setHeldTask(null);
  }

  useEffect(() => () => window.clearTimeout(press.current?.timer), []);

  function goTo(date: string, effect = "period") {
    setAnchor(date);
    setAnimation(effect);
    setProposal(null);
    setSelected([]);
  }

  async function run(action: () => Promise<void>, onError = setMessage) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      onError(error instanceof Error ? error.message : "保存失败，请重试");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function post(endpoint: string, payload: object) {
    const response = await fetch(api + endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, timeZone: timeZone() }),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "操作失败，请重试");
    return data;
  }

  function suggest(useAI: boolean) {
    void run(async () => {
      setProposal(null);
      const data: Proposal = await post("/planning/balance", { start, end, useAI });
      setProposal(data);
      setSelected(data.moves.map(move => move.id));
    });
  }

  function applyMoves() {
    if (!proposal || !selected.length || !window.confirm("确认保存所选日期调整？")) return;
    void run(async () => {
      await post("/planning/apply", { moves: proposal.moves.filter(move => selected.includes(move.id)) });
      setProposal(null);
      setUndo(null);
      try {
        await onReload();
        setMessage("调整已保存");
      } catch {
        setMessage("调整已保存，请刷新页面查看");
      }
    });
  }

  function openSchedule(task: Task) {
    if (lock.current) return;
    setSchedule(task);
    setDestination(task.plannedDate && task.plannedDate >= today ? task.plannedDate : anchor >= today ? anchor : today);
    setScheduleError("");
  }

  function beginPress(event: PointerEvent<HTMLButtonElement>, task: Task) {
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    clearPress();
    const { pointerId, clientX, clientY } = event;
    press.current = { id: pointerId, x: clientX, y: clientY, ready: false, timer: window.setTimeout(() => {
      if (!press.current) return;
      press.current.ready = true;
      setHeldTask(task.id);
    }, 500) };
  }

  function releasePress(event: PointerEvent<HTMLButtonElement>, task: Task) {
    const ready = press.current?.id === event.pointerId && press.current.ready;
    clearPress();
    if (ready) window.requestAnimationFrame(() => openSchedule(task));
  }

  function movePress(event: PointerEvent<HTMLButtonElement>) {
    const start = press.current;
    if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) clearPress();
  }

  function moveTask(task: Task, to: string | null, action: "save" | "undo" = "save") {
    if (!plan || !online || lock.current || task.completed || task.inProgress) return;
    const previous = task.plannedDate ?? null;
    if (to === previous) {
      setSchedule(null);
      return;
    }
    const onError = schedule ? setScheduleError : setMessage;
    if (to && action !== "undo" && dateConflict(to, task.dueDate)) {
      onError(conflictMessage);
      return;
    }
    if (to && to < today && action !== "undo") {
      onError("不能安排到过去日期，原计划已保留");
      return;
    }
    setScheduleError("");
    void run(async () => {
      const updated = await onMove(task, to);
      setProposal(null);
      setSchedule(null);
      setUndo(action === "undo" ? null : { task: updated, previous });
      if (to) setLanded(last => ({ date: to, sequence: (last?.sequence ?? 0) + 1 }));
      if (to && dates.includes(to)) {
        setAnchor(to);
        setShowDatePanel(true);
      }
      setMessage(action === "undo" ? "已撤销改期" : to ? "已安排到 " + to : "已取消安排");
    }, onError);
  }

  function finishDrag() {
    setDragging(null);
    setDropDate(null);
  }

  function dragOver(event: DragEvent, date: string) {
    if (!plan || !dragging || busy) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropDate(date);
  }

  function drop(event: DragEvent, date: string) {
    if (!plan || !dragging || busy) return;
    event.preventDefault();
    if (event.dataTransfer.getData("text/plain") === dragging.id) moveTask(dragging, date);
    finishDrag();
  }

  function row(task: Task) {
    const movable = plan && online && !task.completed && !task.inProgress;
    return <div key={task.id} className="calendar-task-row" data-dragging={dragging?.id === task.id}>
      <button type="button" className="check-button" disabled={!online || busy}
        aria-label={(task.completed ? "撤销完成 " : "完成任务 ") + task.title}
        onClick={() => void run(async () => {
          await onChange(task.id, { status: task.completed ? "pending" : "done" });
          setProposal(null);
          setMessage(task.completed ? "已撤销完成" : "已完成");
        })}>{task.completed ? <CheckCircle2 size={20} /> : <Circle size={20} />}</button>
      <div className="task-info">
        <button type="button" className="text-button calendar-task-title" disabled={busy}
          data-completed={task.completed} onClick={() => onEdit(task)}>{task.title}</button>
        <div>
          {plan && <TaskPriority priority={task.priority} />}
          {plan && task.inProgress && <small>进行中</small>}
          {plan && task.plannedDate && !dates.includes(task.plannedDate) && <small>计划 {displayDate(task.plannedDate)}</small>}
          {plan && task.dueDate && <small>截止 {displayDate(task.dueDate)}</small>}
          {plan && task.estimatedMinutes != null && <small>预计 {task.estimatedMinutes} 分钟</small>}
          {!plan && task.completedAt && <small>完成于 {completionTime.format(new Date(task.completedAt))}</small>}
        </div>
      </div>
      {movable && <button type="button" className="text-button calendar-move" disabled={busy}
        aria-label={"改期 " + task.title} title="改期或拖到日期" draggable={!busy} data-held={heldTask === task.id}
        onPointerDown={event => beginPress(event, task)} onPointerMove={movePress}
        onPointerUp={event => releasePress(event, task)} onPointerCancel={clearPress} onContextMenu={event => event.preventDefault()}
        onClick={() => openSchedule(task)} onDragStart={event => {
          event.dataTransfer.setData("text/plain", task.id);
          event.dataTransfer.effectAllowed = "move";
          setDragging(task);
        }} onDragEnd={finishDrag}><GripVertical size={16} aria-hidden="true" /><CalendarDays size={17} aria-hidden="true" /></button>}
      <TaskActions title={task.title}>
          <button type="button" className="text-button" disabled={busy} onClick={() => onEdit(task)}>编辑</button>
          <button type="button" className="text-button" disabled={!online || busy} onClick={() => {
            if (!window.confirm("确认移至已删除任务「" + task.title + "」？")) return;
            void run(async () => { await onDelete(task.id); setProposal(null); setMessage("任务已删除"); });
          }}>删除任务</button>
        </TaskActions>
    </div>;
  }

  const caption = mode === "month" ? monthLabel.format(atNoon(anchor)) : mode === "day"
    ? dateLabel.format(atNoon(anchor)) : start + " 至 " + end;
  const capacity = capacityDays.find(day => day.date === anchor);
  const undoTask = undo && tasks.find(task => task.id === undo.task.id && !task.completed && !task.inProgress &&
    task.plannedDate === undo.task.plannedDate);

  return <section className="calendar-workspace">
    <div className="page-heading"><h1>日历</h1>

      <div className="calendar-controls-row" role="group" aria-label="日历视图">
        {(["plan", "actual"] as const).map(view => <button key={view} type="button" disabled={busy}
          aria-pressed={calendarView === view} className={calendarView === view ? "primary-button" : "text-button"}
          onClick={() => { setCalendarView(view); goTo(anchor, "view"); setMessage(""); }}>
          {view === "plan" ? "计划执行" : "实际完成"}
        </button>)}
      </div>
    </div>
    <div className="calendar-controls">
      <div className="calendar-controls-row" role="group" aria-label="日历周期">
        {(["day", "week", "month"] as const).map(period => <button key={period} type="button" disabled={busy}
          aria-pressed={mode === period} className={mode === period ? "primary-button" : "text-button"}
          onClick={() => { setMode(period); goTo(anchor); }}>{periods[period]}</button>)}
        <CalendarDateInput aria-label="查看日期" disabled={busy} value={anchor}
          onChange={event => { if (event.target.value && /^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) goTo(event.target.value); }} />
      </div>
    </div>
    <div className="calendar-navigation">
      <button className="calendar-nav-button" disabled={busy}
        aria-label={"上" + (mode === "day" ? "一天" : "一" + periods[mode])}
        onClick={() => goTo(navigateCalendar(anchor, mode, -1), mode === "month" ? "month" : "period")}><ChevronLeft /></button>
      <div><p className="calendar-caption" aria-live="polite">
        <span className="calendar-caption-full">{caption}</span>
        <span className="calendar-caption-compact">{compactCalendarCaption(mode, start, end)}</span>
      </p>
        <button className="text-button" disabled={busy}
          onClick={() => { goTo(today, "today"); setReturnCount(count => count + 1); setShowDatePanel(true); }}>返回今天</button></div>
      <button className="calendar-nav-button" disabled={busy}
        aria-label={"下" + (mode === "day" ? "一天" : "一" + periods[mode])}
        onClick={() => goTo(navigateCalendar(anchor, mode, 1), mode === "month" ? "month" : "period")}><ChevronRight /></button>
    </div>
    <div className="calendar-feedback">
      {message && <p role="status">{message}</p>}
      {plan && undo && undoTask && <button className="text-button" disabled={busy}
        onClick={() => moveTask(undoTask, undo.previous, "undo")}>撤销改期</button>}
    </div>
    <div className="calendar-layout" data-panel-open={showDatePanel} data-period={mode}>
      {mode !== "day" && <div className="calendar-main">
        <button className="text-button calendar-panel-toggle" aria-expanded={showDatePanel} aria-controls="calendar-date-panel"
          onClick={() => setShowDatePanel(open => !open)}>{showDatePanel ? "收起日期详情" : "展开日期详情"}</button>
        {!plan && <p className="calendar-footprint-key">时间足迹 · 每日完成记录越多，颜色越深</p>}
        <div key={calendarView + ":" + mode + ":" + start + ":" + returnCount}
          className={"calendar-grid " + mode} data-animation={animation}>
          {weekdays.map(day => <small key={day} aria-hidden="true">周{day}</small>)}
          {Array.from({ length: leadingDays }, (_, index) => <div key={"blank:" + index} />)}
          {dates.map(date => {
            const entries = byDay.get(date) ?? [];
            const blocks = visibleBlocks.get(date) ?? [];
            const count = plan
              ? new Set([...entries.map(task => task.id), ...blocks.flatMap(block => block.taskId ? [block.taskId] : [])]).size
              : entries.length + blocks.length;
            return <button key={date} className={"calendar-day" + (date === today ? " is-today" : "")}
              aria-label={date + (plan ? "，计划 " : "，完成 ") + count + " 项"}
              aria-current={date === today ? "date" : undefined} aria-pressed={date === anchor} disabled={busy}
              data-footprint={plan ? undefined : footprintLevel(count)}
              data-drop={dropDate === date ? date < today ? "invalid" : "active" : undefined}
              data-target={!!dragging && date >= today}
              onDragOver={event => dragOver(event, date)}
              onDragLeave={() => setDropDate(current => current === date ? null : current)}
              onDrop={event => drop(event, date)}
              onClick={() => { setAnchor(date); setShowDatePanel(true); setFocusDate(true); }}>
              <strong key={landed?.date === date ? landed.sequence : 0} data-landed={landed?.date === date}>{Number(date.slice(-2))}</strong>
              {count > 0 && <span className="calendar-count">{count} 项</span>}
              {plan && mode === "week" && entries.slice(0, 2).map(task =>
                <span key={task.id} className="calendar-task" data-completed={task.completed}>{task.title}</span>)}
            </button>;
          })}
        </div>
      </div>}
      <aside className="calendar-date-panel" id="calendar-date-panel" aria-label="日期详情">
        <div className="day-detail calendar-detail" data-drop={dropDate === anchor && mode === "day" ? "active" : undefined}
          onDragOver={mode === "day" ? event => dragOver(event, anchor) : undefined}
          onDragLeave={mode === "day" ? () => setDropDate(null) : undefined}
          onDrop={mode === "day" ? event => drop(event, anchor) : undefined}>
          <h2 ref={detailHeading} tabIndex={-1}>{dateLabel.format(atNoon(anchor))}</h2>
          {plan && capacity && capacity.load > capacity.budget && <p role="status">当天安排较满</p>}
          {dayTasks.map(row)}
          {dayBlocks.length > 0 && <div className="calendar-saved-blocks">
            <h3>{plan ? "已确认时段" : "已记录的执行时段"}</h3>
            <ul>{dayBlocks.map((block, index) => <li key={index}>
              {plan && <time>{block.start}–{block.end}</time>} {block.title}
            </li>)}</ul>
          </div>}
          {scheduleLoadError && <p role="status">{scheduleLoadError}</p>}
          {!dayTasks.length && !dayBlocks.length && <p className="muted">{plan ? "暂无安排" : "暂无完成记录"}</p>}
        </div>
      </aside>
    </div>
    {plan && unplanned.length > 0 && <details className="calendar-planning">
      <summary>未安排及待顺延任务</summary>{unplanned.map(row)}
    </details>}
    {plan && online && <details className="calendar-planning">
      <summary>当期灵活目标</summary>
      <FlexibleGoals key={anchor} refresh={refreshVersion} api={api} online={online} date={anchor} unknown={unknown}
        taxonomy={taxonomy} tagPending={tagPending} onCreateTag={onCreateTag}
        onChanged={() => { onGoalsChanged(); setProposal(null); setCapacityRefresh(count => count + 1); }} />
    </details>}
    {plan && <details className="calendar-planning">
      <summary>规划与容量</summary>
      {mode !== "day" && <div className="calendar-planning-actions">
        <button className="text-button" disabled={!online || busy || end < today} onClick={() => suggest(false)}>免费规则均衡</button>
        <button className="primary-button" disabled={!online || busy || end < today} onClick={() => suggest(true)}>AI 均衡计划</button>
      </div>}
      {proposal && <div className="calendar-proposal">
        <h3>调整建议</h3>
        <p>{proposal.reason}</p>
        {proposal.moves.map(move => <label key={move.id}>
          <input type="checkbox" disabled={busy} checked={selected.includes(move.id)}
            onChange={event => {
              const checked = event.target.checked;
              setSelected(old => checked ? [...old, move.id] : old.filter(id => id !== move.id));
            }} />
          {move.title}：{move.from ? displayDate(move.from) : "未安排"} → {displayDate(move.to)}（{move.minutes} 分钟）
        </label>)}
        {!proposal.moves.length && <p>暂无日期调整建议</p>}
        {proposal.unplaced.map(move => <p key={move.id}>{move.title}：{move.reason}</p>)}
        {!!proposal.reservations?.length && <details>
          <summary>灵活目标预留 · {proposal.reservations.reduce((sum, goal) => sum + goal.reservedMinutes, 0)} 分钟</summary>
          {proposal.reservations.map((goal, index) => <p key={index}>
            {goal.title} · {displayDate(goal.periodStart)} 起 · 剩余 {goal.remaining} 次 · 剩余预计 {goal.minutes} 分钟
            · 本查看范围预留约 {goal.reservedMinutes} 分钟 · {goal.reason}
          </p>)}
          <small>仅用于容量估算，不代表固定执行日期。</small>
        </details>}
        {proposal.days?.map(day => {
          const load = proposal.moves.filter(move => !selected.includes(move.id)).reduce((sum, move) =>
            sum - (move.to === day.date ? move.minutes : 0) + (move.from === day.date ? move.minutes : 0), day.load);
          return load > day.budget ? <p key={day.date} role="status">{displayDate(day.date)} 安排较满，请调整所选任务。</p> : null;
        })}
        <div className="calendar-planning-actions">
          <button className="primary-button" disabled={busy || !selected.length} onClick={applyMoves}>确认所选调整</button>
          <button className="text-button" disabled={busy} onClick={() => setProposal(null)}>保留原计划</button>
        </div>
      </div>}
    </details>}
    {schedule && <WorkspaceDialog label={"改期 " + schedule.title} variant="modal" onClose={() => { if (!lock.current) setSchedule(null); }}>
      <div className="calendar-schedule">
        <h2>改期</h2>
        <p>{schedule.title} · {schedule.plannedDate ? displayDate(schedule.plannedDate) : "待安排"}</p>
        <form onSubmit={event => { event.preventDefault(); moveTask(schedule, destination); }}>
          <label className="schedule-date-label">目标日期<CalendarDateInput data-initial-focus required min={today}
            value={destination} disabled={busy} onChange={event => setDestination(event.target.value)} /></label>
          {dateConflict(destination, schedule.dueDate) && <p role="alert">{conflictMessage}</p>}
      <div className="calendar-schedule-actions">
            <button type="button" className="text-button" disabled={busy} onClick={() => setDestination(today)}>今天</button>
            <button type="button" className="text-button" disabled={busy} onClick={() => setDestination(offsetDay(today, 1))}>明天</button>
            <button type="button" className="text-button" disabled={busy || !schedule.plannedDate}
              onClick={() => moveTask(schedule, null)}>取消安排</button>
          </div>
          {scheduleError && <p role="alert">{scheduleError}</p>}
          <div className="calendar-schedule-actions">
            <button type="button" className="text-button" disabled={busy} onClick={() => setSchedule(null)}>关闭</button>
            <button className="primary-button" disabled={busy || !destination || dateConflict(destination, schedule.dueDate)}>保存日期</button>
          </div>
        </form>
      </div>
    </WorkspaceDialog>}
  </section>;
}
