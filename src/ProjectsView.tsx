import { workspaceFetch as fetch } from "./workspace-fetch";
import { taskId } from './task-id';
import { TaskActions } from "./TaskActions";
import { displayDate } from "./calendar-data";
import { TaskPriority } from "./TaskPriority";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, Circle, CircleCheck, PartyPopper, Plus } from "lucide-react";
import { WorkspaceDialog } from "./WorkspaceNavigation";
import type { GoalDestination, ListState } from "./GoalsWorkspace";
import type { Task } from "./App";
import { ClassificationFields, type Tag, type TaskClassification, type Taxonomy } from "./TaskTaxonomy";
import { projectJourney, type JourneyTask } from "./project-journey";
import { playActionSound } from "./device-feedback";

const statuses = { active: "进行中", paused: "已暂停", completed: "已完成" };
type Status = keyof typeof statuses;
type View = "active" | "archived" | "deleted";
type Project = TaskClassification & {
  id: string; title: string; goal: string; targetDate: string | null; status: Status;
  deletedAt: string | null; archivedAt: string | null; total: number; completed: number;
  journeyTasks: JourneyTask[];
};
type ProjectDetail = {
  project: Project & {
    conversation: { role: string; content: string }[];
    sources: { title: string; url: string; retrievedAt: string }[];
  };
  tasks: (Task & JourneyTask)[];
  deletedTasks: Task[];
};
type ProjectDraft = TaskClassification & { title: string; goal: string; targetDate: string; status: Status };

export function ProjectsView({
  destination: goalsDestination, selected, onSelect, onListState, api, online, today, tasks, taxonomy,
  tagPending, onCreateTag, onReload, onEditTask, onPatch, renderPlan, intro,
}: {
  destination?: GoalDestination; selected: string | null; onSelect: (id: string | null) => void;
  onListState: (state: ListState) => void;
  api: string; online: boolean; today: string; tasks: Task[]; taxonomy: Taxonomy; tagPending: boolean; onCreateTag: (name: string) => Promise<Tag>;
  onReload: () => Promise<void>; onEditTask: (task: Task) => void;
  intro: ReactNode;
  onPatch: (id: string, patch: Record<string, unknown>) => Promise<Task>;
  renderPlan: (id: string, target: string | null) => ReactNode;
}) {
  const [view, setView] = useState<View>("active");
  const [projects, setProjects] = useState<Project[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [editor, setEditor] = useState<Project | "new" | null>(null);
  const [decision, setDecision] = useState<{ kind: "complete" | "delete"; requestId: string } | null>(null);
  const [moving, setMoving] = useState<Task | null>(null);
  const [destinations, setDestinations] = useState<Project[]>([]);
  const [destination, setDestination] = useState("");
  const [existingTask, setExistingTask] = useState("");
  const [title, setTitle] = useState("");
  const [version, setVersion] = useState(0);
  const [mutating, setMutating] = useState(false);
  const [savingStep, setSavingStep] = useState<string>();
  const busy = mutating || !!savingStep;
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<{ text: string; celebration?: boolean; undo?: () => Promise<void> }>();
  const locked = useRef(false);
  useEffect(() => {
    if (!online) return;
    if (goalsDestination === "new-project") setEditor("new");
    if (goalsDestination === "projects") setView("active");
  }, [goalsDestination, online]);

  async function request(path: string, method = "GET", body?: object, signal?: AbortSignal) {
    const response = await fetch(api + path, {
      method, signal, headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = response.status === 204 ? undefined : await response.json();
    if (!response.ok) throw Error(data?.error || "操作失败，请重试");
    return data;
  }

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const path = selected ? "/projects/" + selected : "/projects?view=" + view;
    request(path, "GET", undefined, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (selected) setDetail(data);
      else {
        setError("");
        setProjects(data.projects);
        setLoaded(true);
        if (view === "active") onListState(data.projects.length ? "populated" : data.hasPastProjects ? "past" : "empty");
      }
    }).catch(() => {
      if (controller.signal.aborted) return;
      if (!selected && view === "active") onListState("failed");
      setError("项目同步失败，请稍后重试。");
    });
    return () => controller.abort();
  }, [api, online, selected, view, tasks, version, onListState]);

  async function mutate(path: string, method: string, body?: object, refreshTasks = false) {
    setMutating(true);
    setError("");
    try {
      const data = await request(path, method, body);
      setVersion(value => value + 1);
      if (refreshTasks) await onReload().catch(() => setError("已保存，请刷新任务列表"));
      return data;
    } finally {
      setMutating(false);
    }
  }

  async function run(operation: () => Promise<unknown>) {
    if (locked.current) return;
    locked.current = true;
    try { await operation(); }
    catch (cause) {
      setError(cause instanceof TypeError || cause instanceof SyntaxError
        ? "操作结果未确认，请刷新核对后再操作。" : cause instanceof Error ? cause.message : "操作失败");
    }
    finally { locked.current = false; }
  }

  function open(id: string | null) {
    window.scrollTo(0, 0);
    onSelect(id);
    setLoaded(false);
    setDetail(null);
    setTitle("");
    setExistingTask("");
    setMoving(null);
    setError("");
    setFeedback(undefined);
  }

  const project = detail?.project;
  const editable = Boolean(online && project && !project.deletedAt && !project.archivedAt);
  const projectPath = "/projects/" + selected;
  const journey = projectJourney(detail?.tasks ?? [], today);

  async function saveStatus(id: string, status: "done" | "active" | "pending") {
    setSavingStep(id);
    setError("");
    try {
      const updated = await onPatch(id, { status });
      setDetail(current => current && {
        ...current, tasks: current.tasks.map(item => item.id === id ? { ...item, ...updated } : item),
      });
    } finally { setSavingStep(undefined); }
  }

  async function setTaskCompleted(task: Task, completed: boolean) {
    await saveStatus(task.id, completed ? "done" : "pending");
    setFeedback({
      text: completed ? "已完成「" + task.title + "」" : "已撤销任务完成",
      undo: completed ? async () => {
        await saveStatus(task.id, task.inProgress ? "active" : "pending");
        setFeedback({ text: "已撤销任务完成" });
      } : undefined,
    });
  }

  async function changeMembership(task: Task, projectId: string | null) {
    await mutate("/tasks/" + task.id + "/project", "PATCH", { projectId }, true);
    setMoving(null);
    setExistingTask("");
  }

  const nextId = editable && project?.status === "active" ? journey.next?.id : undefined;
  const allDone = journey.completed > 0 && journey.completed === journey.steps.length;
  const rank = (task: Task) => task.id === nextId ? 0 : task.completed ? 2 : 1;
  const steps = journey.steps.sort((a, b) => rank(a.task) - rank(b.task));
  const completeProject = () => setDecision({ kind: "complete", requestId: taskId() });

  return <section className={selected ? "projects-view project-detail" : "projects-view"}>
    {!selected && <div className="goal-heading">
      <h1>我的项目</h1>
      <button className="primary-button" disabled={!online || busy} onClick={() => setEditor("new")}>
        <Plus size={17} aria-hidden="true"/>新建项目
      </button>
    </div>}
    {error && <p className="project-error" role="alert">{error}</p>}
    {selected ? <>
      <div className="project-toolbar">
        <button className="text-button project-back" disabled={busy} onClick={() => open(null)}>
          <ChevronLeft size={18} aria-hidden="true"/>返回项目列表
        </button>
        {project && detail && editable && <details className="project-menu">
          <summary>项目操作<ChevronDown size={16} aria-hidden="true"/></summary>
          <div className="project-tools">
            <div className="project-actions">
              <button className="text-button" disabled={busy} onClick={() => setEditor(project)}>编辑项目</button>
              {project.status !== "completed" && <button className="text-button" disabled={busy} onClick={() => void run(async () => {
                await mutate(projectPath, "PATCH", { status: project.status === "active" ? "paused" : "active" });
                setFeedback({ text: project.status === "active" ? "项目已暂停" : "项目已恢复" });
              })}>{project.status === "active" ? "暂停项目" : "继续项目"}</button>}
              {!allDone && project.status !== "completed" &&
                <button className="text-button" disabled={busy} onClick={completeProject}>完成项目</button>}
              <button className="text-button" disabled={busy} onClick={() => void run(async () => {
                await mutate(projectPath, "PATCH", { archived: true });
                setFeedback({ text: "项目已归档" });
              })}>归档项目</button>
              <button className="text-button" disabled={busy}
                onClick={() => setDecision({ kind: "delete", requestId: taskId() })}>删除项目</button>
            </div>
            <details><summary>关联已有任务</summary>
              <div className="project-actions">
                <select aria-label="已有任务" value={existingTask} onChange={event => setExistingTask(event.target.value)}>
                  <option value="">选择任务</option>
                  {tasks.filter(task => !task.projectId).map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
                </select>
                <button className="text-button" disabled={busy || !existingTask} onClick={() => {
                  const task = tasks.find(item => item.id === existingTask);
                  if (task) void run(() => changeMembership(task, project.id));
                }}>关联任务</button>
              </div>
            </details>
            {project.status === "active" && project.targetDate && renderPlan(project.id, project.targetDate)}
          </div>
        </details>}
        {project?.deletedAt && <button className="text-button" disabled={busy}
          onClick={() => void run(async () => { await mutate(projectPath + "/restore", "POST", {}, true); open(null); })}>恢复项目</button>}
        {!project?.deletedAt && project?.archivedAt && <button className="text-button" disabled={busy}
          onClick={() => void run(async () => {
            await mutate(projectPath, "PATCH", { archived: false });
            setFeedback({ text: "已取消归档" });
          })}>取消归档</button>}
      </div>
      {project && detail && <>
        <header className="project-summary">
          <ProjectName key={project.title} title={project.title}/>
          <div className="project-meta">
            <span>{project.deletedAt ? "已删除" : project.archivedAt ? "已归档 · " + statuses[project.status] : statuses[project.status]}</span>
            {project.targetDate && <span>目标日期 {displayDate(project.targetDate)}</span>}
          </div>
          <ProjectProgress completed={journey.completed} total={detail.tasks.length}/>
        </header>
        {editable && <form className="project-add" onSubmit={event => {
          event.preventDefault();
          if (busy) return;
          if (!title.trim()) {
            event.currentTarget.querySelector("input")?.focus();
            return;
          }
          void run(async () => {
            await mutate(projectPath + "/tasks", "POST", { id: taskId(), title: title.trim() }, true);
            setTitle("");
            setFeedback(undefined);
          });
        }}>
          <input aria-label="子任务名称" placeholder="输入子任务名称" enterKeyHint="done" maxLength={240}
            readOnly={busy} value={title} onChange={event => setTitle(event.target.value)}/>
          <button className="primary-button" disabled={busy}><Plus size={17} aria-hidden="true"/>添加子任务</button>
        </form>}
        {feedback && !error && <div className="project-feedback">
          <div role="status" data-celebration={feedback.celebration || undefined}>
            {feedback.celebration && <PartyPopper size={20} aria-hidden="true"/>}
            {feedback.text}
          </div>
          {editable && feedback.undo && <button className="text-button" disabled={busy}
            onClick={() => void run(feedback.undo!)}>撤销</button>}
        </div>}
        {editable && project.status === "completed" && <button className="text-button" disabled={busy}
          onClick={() => void run(() => mutate(projectPath, "PATCH", { status: "active" }))}>重新开启项目</button>}
        {editable && allDone && project.status !== "completed" &&
          <button className="primary-button" disabled={busy} onClick={completeProject}>完成项目</button>}
        {!steps.length && <p className="project-hint">{editable ? "添加第一个子任务，开始推进项目。" : "暂无子任务"}</p>}
        {editable && project.status === "active" && !nextId && !allDone && steps.length > 0 &&
          <p className="project-hint">暂无可执行的下一步，请查看下方的等待原因。</p>}
        {steps.length > 0 && <ol className="project-steps" aria-label="项目子任务">
          {steps.map(({ task, dependencies, reason }) => {
            const next = task.id === nextId;
            const stepId = "project-step-" + task.id;
            return <li key={task.id} className={next ? "project-task project-next" : "project-task"} data-done={task.completed}>
              {editable ? <label className="project-check">
                <input id={stepId} type="checkbox" aria-label={task.title} aria-describedby={next ? "next-step" : undefined}
                  checked={task.completed} disabled={busy}
                  onChange={event => {
                    const completed = event.currentTarget.checked;
                    void run(() => setTaskCompleted(task, completed));
                  }}/>
                {task.completed ? <CircleCheck size={23} aria-hidden="true"/> : <Circle size={23} aria-hidden="true"/>}
              </label> : <small>{task.completed ? "已完成" : "未完成"}</small>}
              <div className="project-step-body">
                {next ? <button className="project-step-title" aria-label={task.title} onClick={() => document.getElementById(stepId)?.focus()}>
                  <strong id="next-step">下一步</strong>{task.title}
                </button> : <span className="project-step-title">{task.title}</span>}
                {savingStep === task.id && <small role="status">正在保存…</small>}
                {task.priority !== "medium" && <TaskPriority priority={task.priority}/>}
                {task.category && task.category !== "收件箱" && <small>{task.category}</small>}
                {!task.completed && reason && <small>{reason}</small>}
                {dependencies.length > 0 && <small>前置：{dependencies.map(prior => prior?.title ?? "已删除或不可用的任务").join("、")}</small>}
                {!!task.waitDays && <small>完成后等待 {task.waitDays} 天</small>}
              </div>
              {editable && <TaskActions title={task.title}>
                <button className="text-button" disabled={busy} onClick={() => onEditTask(task)}>编辑任务</button>
                <button className="text-button" disabled={busy} onClick={() => void run(async () => {
                  const { projects: available } = await request("/projects");
                  setDestinations(available);
                  setDestination("");
                  setMoving(task);
                })}>调整所属项目</button>
                <button className="text-button" disabled={busy} onClick={() => void run(() => mutate("/tasks/" + task.id, "DELETE", undefined, true))}>删除子任务</button>
              </TaskActions>}
            </li>;
          })}
        </ol>}
        {project.goal && <details><summary>项目目标</summary><p>{project.goal}</p></details>}
        {detail.deletedTasks.length > 0 && <details>
          <summary>已删除的子任务</summary>
          {detail.deletedTasks.map(task => <div className="project-actions" key={task.id}>
            <span>{task.title}</span>
            {editable && !task.deletedWithProject && <button className="text-button" disabled={busy}
              onClick={() => void run(() => mutate("/tasks/" + task.id + "/restore", "POST", {}, true))}>恢复子任务</button>}
          </div>)}
        </details>}
        {project.sources.length > 0 && <details><summary>调查资料</summary>
          {project.sources.map((source, index) => <p key={index}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a> · {source.retrievedAt}</p>)}
        </details>}
        {project.conversation.length > 0 && <details><summary>历史对话</summary>
          {project.conversation.map((entry, index) => <p key={index} style={{ whiteSpace: "pre-wrap" }}>{entry.role === "user" ? "我" : "秘书"}：{entry.content}</p>)}
        </details>}
      </>}
    </> : <>
      {!(view === "active" && intro) && <label>项目列表 <select aria-label="项目列表" value={view} onChange={event => {
        setProjects([]); setLoaded(false); setView(event.target.value as View); setError("");
      }}>
        <option value="active">当前项目</option><option value="archived">已归档</option><option value="deleted">已删除</option>
      </select></label>}
      {view === "active" && loaded && intro}
      {loaded && !projects.length && !error && !(view === "active" && intro) &&
        <p className="muted">{view === "active" ? "暂无当前项目。" : view === "archived" ? "暂无已归档的项目。" : "暂无已删除的项目。"}</p>}
      <div className="project-grid">{projects.map(item => {
        const next = projectJourney(item.journeyTasks ?? [], today).next;
        return <article className="project-card" key={item.id}>
        <button className="text-button" onClick={() => open(item.id)}>{item.title}</button>
        <p>{statuses[item.status]}{item.targetDate ? " · " + displayDate(item.targetDate) : ""}</p>
        <ProjectProgress completed={item.completed} total={item.total}/>
        {view === "active" && item.status === "active" && <p>下一步 · {next?.title ?? nextMessage(item.total, item.completed)}</p>}
      </article>;
      })}</div>
    </>}
    {decision && detail && <WorkspaceDialog variant="modal project-editor" label={decision.kind === "complete" ? "完成项目" : "删除项目"}
      onClose={() => { if (!busy) setDecision(null); }}>
        <h2>{decision.kind === "complete" ? "完成项目？" : "删除项目？"}</h2>
        <p>{decision.kind === "complete" ? `还有 ${detail.tasks.filter(task => !task.completed).length} 项未完成的子任务。`
          : `项目包含 ${detail.tasks.length} 项子任务。`}</p>
        {error && <p role="alert">{error}</p>}
        <div className="project-actions">
          {[false, true].map(include => <button key={String(include)} className={include ? "primary-button" : "text-button"} disabled={busy}
            onClick={() => void run(async () => {
              if (decision.kind === "complete") {
                const result = await mutate(projectPath, "PATCH", { status: "completed", completeTasks: include, requestId: decision.requestId }, include);
                if (result.completed === true) playActionSound();
                setFeedback({
                  text: "项目已完成",
                  celebration: result.celebrate === true,
                  undo: result.completed === true && !include ? async () => {
                    await mutate(projectPath, "PATCH", { status: detail.project.status });
                    setFeedback({ text: "已撤销项目完成" });
                  } : undefined,
                });
              } else {
                await mutate(projectPath, "DELETE", { deleteTasks: include, requestId: decision.requestId }, include);
                open(null);
              }
              setDecision(null);
            })}>
            {decision.kind === "complete" ? include ? "完成项目及全部子任务" : "仅完成项目"
              : include ? "删除项目及全部子任务" : "仅删除项目，保留子任务"}
          </button>)}
          <button className="text-button" data-initial-focus disabled={busy} onClick={() => setDecision(null)}>取消</button>
        </div>
    </WorkspaceDialog>}
    {moving && <WorkspaceDialog variant="modal project-editor" label="调整所属项目"
      onClose={() => { if (!busy) setMoving(null); }}>
        <h2>调整所属项目</h2>
        <label>项目<select aria-label="目标项目" value={destination} onChange={event => setDestination(event.target.value)}>
          <option value="">移出项目</option>
          {destinations.filter(item => item.id !== selected).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        {error && <p role="alert">{error}</p>}
        <button className="primary-button" disabled={busy} onClick={() => void run(() => changeMembership(moving, destination || null))}>确认</button>
        <button className="text-button" disabled={busy} onClick={() => setMoving(null)}>取消</button>
    </WorkspaceDialog>}
    {editor && <ProjectEditor project={editor === "new" ? null : editor} taxonomy={taxonomy} tagPending={tagPending} onCreateTag={onCreateTag}
      onClose={() => setEditor(null)} onSave={async draft => {
        const body = { ...draft, targetDate: draft.targetDate || null };
        if (editor === "new") {
          const id = taskId();
          await mutate("/projects", "POST", { ...body, id });
          setView("active"); open(id);
        } else {
          await mutate("/projects/" + editor.id, "PATCH", {
            ...body, categoryId: draft.categoryId === editor.categoryId ? undefined : draft.categoryId,
            tagIds: draft.tagIds === editor.tagIds ? undefined : draft.tagIds,
          });
        }
        setEditor(null);
      }}/>}
  </section>;
}

function nextMessage(total: number, completed: number) {
  if (total === 0) return "添加第一个子任务";
  return total === completed ? "确认完成项目" : "等待前置任务、等待期或计划日期";
}

function ProjectName({ title }: { title: string }) {
  const [expanded, setExpanded] = useState(false);
  if (title.length <= 24) return <h1>{title}</h1>;
  return <h1><button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
    <span>{title}</span><ChevronDown size={18} aria-hidden="true"/>
  </button></h1>;
}

function ProjectProgress({ completed, total }: { completed: number; total: number }) {
  return <div className="project-progress">
    <span aria-live="polite">子任务已完成 {completed}/{total}</span>
    <progress aria-label="子任务完成进度" max={Math.max(1, total)} value={completed}/>
  </div>;
}

function ProjectEditor({ project, taxonomy, tagPending, onCreateTag, onClose, onSave }: {
  project: Project | null; taxonomy: Taxonomy; tagPending: boolean; onCreateTag: (name: string) => Promise<Tag>;
  onClose: () => void; onSave: (draft: ProjectDraft) => Promise<void>;
}) {
  const [draft, setDraft] = useState<ProjectDraft>({
    title: project?.title ?? "", goal: project?.goal ?? "", targetDate: project?.targetDate ?? "",
    status: project?.status ?? "active", categoryId: project?.categoryId, tagIds: project?.tagIds,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = project ? "编辑项目" : "新建项目";
  return <WorkspaceDialog variant="modal taxonomy-modal project-editor" label={heading}
    onClose={() => { if (!busy && !tagPending) onClose(); }}>
    <form
      onSubmit={async event => {
        event.preventDefault();
        if (busy || tagPending || !draft.title.trim()) return;
        setBusy(true); setError("");
        try { await onSave(draft); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "保存失败"); }
        finally { setBusy(false); }
      }}>
      <h2>{heading}</h2>
      <label>项目名称<input data-initial-focus required maxLength={240} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })}/></label>
      <details>
        <summary>项目详情</summary>
        <label>项目目标<textarea maxLength={12000} value={draft.goal} onChange={event => setDraft({ ...draft, goal: event.target.value })}/></label>
        <label>目标日期<input type="date" value={draft.targetDate} onChange={event => setDraft({ ...draft, targetDate: event.target.value })}/></label>
        <ClassificationFields taxonomy={taxonomy} value={draft} onCreateTag={onCreateTag}
          onChange={value => setDraft(current => ({ ...current, categoryId: value.categoryId, tagIds: value.tagIds }))}/>
      </details>
      {error && <p role="alert">{error}</p>}
      <div className="project-actions">
        <button className="primary-button" disabled={busy || tagPending || !draft.title.trim()}>保存项目</button>
        <button type="button" className="text-button" disabled={busy} onClick={onClose}>取消</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
