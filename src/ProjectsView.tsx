import { taskId } from './task-id';
import { TaskPriority } from "./TaskPriority";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Circle, Flag, PartyPopper } from "lucide-react";
import { WorkspaceDialog } from "./WorkspaceNavigation";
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

export function ProjectsView({ createRequest = 0, onCreateRequestHandled, api, online, today, tasks, taxonomy, tagPending, onCreateTag, onReload, onEditTask, renderPlan }: {
  createRequest?: number; onCreateRequestHandled?: () => void;
  api: string; online: boolean; today: string; tasks: Task[]; taxonomy: Taxonomy; tagPending: boolean; onCreateTag: (name: string) => Promise<Tag>;
  onReload: () => Promise<void>; onEditTask: (task: Task) => void;
  renderPlan: (id: string, target: string | null) => ReactNode;
}) {
  const [view, setView] = useState<View>("active");
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [editor, setEditor] = useState<Project | "new" | null>(null);
  const [decision, setDecision] = useState<{ kind: "complete" | "delete"; requestId: string } | null>(null);
  const [moving, setMoving] = useState<Task | null>(null);
  const [destinations, setDestinations] = useState<Project[]>([]);
  const [destination, setDestination] = useState("");
  const [existingTask, setExistingTask] = useState("");
  const [title, setTitle] = useState("");
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<{ text: string; celebration?: boolean; undo?: () => Promise<void> }>();
  const locked = useRef(false);
  useEffect(() => {
    if (createRequest && online) { setEditor("new"); onCreateRequestHandled?.(); }
  }, [createRequest, online, onCreateRequestHandled]);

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
      else setProjects(data.projects);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause.message);
    });
    return () => controller.abort();
  }, [api, online, selected, view, tasks, version]);

  async function mutate(path: string, method: string, body?: object, refreshTasks = false) {
    setBusy(true);
    setError("");
    try {
      const data = await request(path, method, body);
      setVersion(value => value + 1);
      if (refreshTasks) await onReload().catch(() => setError("已保存，请刷新任务列表"));
      return data;
    } finally {
      setBusy(false);
    }
  }

  async function run(operation: () => Promise<unknown>) {
    if (locked.current) return;
    locked.current = true;
    try { await operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "操作失败"); }
    finally { locked.current = false; }
  }

  function open(id: string | null) {
    setSelected(id);
    setDetail(null);
    setTitle("");
    setExistingTask("");
    setMoving(null);
    setError("");
    setFeedback(undefined);
  }

  const project = detail?.project;
  const editable = Boolean(project && !project.deletedAt && !project.archivedAt);
  const projectPath = "/projects/" + selected;
  const journey = projectJourney(detail?.tasks ?? [], today);

  async function setTaskCompleted(task: Task, completed: boolean) {
    await mutate("/lightweight-tasks/" + task.id, "PATCH", { status: completed ? "done" : "pending" }, true);
    setFeedback({
      text: completed ? "已完成「" + task.title + "」" : "已撤销任务完成",
      undo: completed ? async () => {
        await mutate("/lightweight-tasks/" + task.id, "PATCH", { status: task.inProgress ? "active" : "pending" }, true);
        setFeedback({ text: "已撤销任务完成" });
      } : undefined,
    });
  }

  async function changeMembership(task: Task, projectId: string | null) {
    await mutate("/tasks/" + task.id + "/project", "PATCH", { projectId }, true);
    setMoving(null);
    setExistingTask("");
  }

  return <section className="projects-view">
    <div className="page-heading">
      <h1>项目</h1>
      {!selected && <button className="primary-button" disabled={!online || busy} onClick={() => setEditor("new")}>新建项目</button>}
    </div>
    {!online && <p>任务列表尚未同步。</p>}
    {error && <p role="alert">{error}</p>}
    <div className="project-feedback">
      <div role="status" data-celebration={feedback?.celebration || undefined}>
        {feedback?.celebration && <PartyPopper size={20} aria-hidden="true"/>}
        {feedback?.text}
      </div>
      {feedback?.undo && <button className="text-button" disabled={busy}
        onClick={() => void run(feedback.undo!)}>撤销</button>}
    </div>
    {selected ? <>
      <button className="text-button" disabled={busy} onClick={() => open(null)}>返回项目列表</button>
      {project && detail && <>
        <div className="project-heading">
          <h2>{project.title}</h2>
          {editable && <details className="project-menu"><summary>项目操作</summary>
            <button className="text-button" disabled={busy} onClick={() => setEditor(project)}>编辑项目</button>

            {project.status !== "completed" && <button className="text-button" disabled={busy} onClick={() => void run(async () => {
              await mutate(projectPath, "PATCH", { status: project.status === "active" ? "paused" : "active" });
              setFeedback({ text: project.status === "active" ? "项目已暂停" : "项目已恢复" });
            })}>
              {project.status === "active" ? "暂停项目" : "继续项目"}
            </button>}
            <button className="text-button" disabled={busy} onClick={() => void run(async () => {
              await mutate(projectPath, "PATCH", { archived: true });
              setFeedback({ text: "项目已归档" });
            })}>归档项目</button>
            <button className="text-button" disabled={busy}
              onClick={() => setDecision({ kind: "delete", requestId: taskId() })}>删除项目</button>
          </details>}
          {project.deletedAt && <button className="text-button" disabled={busy}
            onClick={() => void run(async () => { await mutate(projectPath + "/restore", "POST", {}, true); open(null); })}>恢复项目</button>}
          {!project.deletedAt && project.archivedAt && <button className="text-button" disabled={busy}
            onClick={() => void run(async () => {
              await mutate(projectPath, "PATCH", { archived: false });
              setFeedback({ text: "已取消归档" });
            })}>取消归档</button>}
        </div>
        {editable && <div className="project-actions">
          {project.status === "completed" ? <button className="primary-button" disabled={busy}
            onClick={() => void run(() => mutate(projectPath, "PATCH", { status: "active" }))}>重新开启项目</button>
            : <button className="primary-button" disabled={busy}
              onClick={() => setDecision({ kind: "complete", requestId: taskId() })}>完成项目</button>}
        </div>}
        {project.goal && <p>{project.goal}</p>}
        <p>{project.deletedAt ? "已删除" : project.archivedAt ? "已归档 · " + statuses[project.status] : statuses[project.status]}
          {" · "}{project.targetDate ?? "未设置目标日期"}
        </p>
        <section className="project-journey" aria-labelledby="project-journey-title">
          <h3 id="project-journey-title">项目旅程</h3>
          <ProjectProgress completed={journey.completed} total={detail.tasks.length}/>
          {editable && project.status === "active" && <div className="project-next">
            <strong>下一步</strong>
            {journey.next ? <button type="button" className="text-button" disabled={busy} onClick={() => {
              const step = document.getElementById("project-step-" + journey.next?.id);
              step?.focus({ preventScroll: true });
              step?.closest(".project-task")?.scrollIntoView({ block: "center" });
            }}>{journey.next.title}</button>
              : <span>{nextMessage(detail.tasks.length, journey.completed)}</span>}
          </div>}
          {journey.steps.length > 0 && <ol className="project-stages">
            {journey.steps.map(({ task, dependencies, reason }) => <li key={task.id}>
              {task.completed ? <Check aria-hidden="true"/> : <Circle aria-hidden="true"/>}
              <div>
                <strong>{task.title}</strong> <TaskPriority priority={task.priority} />
                <small>{task.completed ? "已完成" : reason ?? "待完成"}
                  {dependencies.length > 0 && " · 前置：" + dependencies.map(prior => prior?.title ?? "已删除或不可用的任务").join("、")}
                  {task.waitDays ? " · 完成后等待 " + task.waitDays + " 天" : ""}</small>
              </div>
            </li>)}
            <li><Flag aria-hidden="true"/><div><strong>项目完成</strong><small>{project.status === "completed" ? "已完成" : "待确认"}</small></div></li>
          </ol>}
        </section>
        <h3>项目任务</h3>
        {editable && <form className="project-actions" onSubmit={event => {
          event.preventDefault();
          if (!title.trim() || busy) return;
          void run(async () => {
            await mutate(projectPath + "/tasks", "POST", { id: taskId(), title }, true);
            setTitle("");
          });
        }}>
          <input aria-label="子任务名称" placeholder="添加任务" maxLength={240} value={title} onChange={event => setTitle(event.target.value)}/>
          <button className="primary-button" disabled={busy || !title.trim()}>添加子任务</button>
        </form>}
        {editable && <details><summary>关联已有任务</summary>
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
        </details>}
        {detail.tasks.map(task => <div key={task.id} className="project-task">
          <label>
            <input id={"project-step-" + task.id} type="checkbox" checked={task.completed} disabled={!editable || busy}
              onChange={event => {
                const completed = event.currentTarget.checked;
                void run(() => setTaskCompleted(task, completed));
              }}/>
            {task.title}
          </label>
          <TaskPriority priority={task.priority} />
          {task.category && task.category !== "收件箱" && <small>{task.category}</small>}
          {editable && <>
            <button className="text-button" disabled={busy} onClick={() => onEditTask(task)}>编辑任务</button>
            <button className="text-button" disabled={busy} onClick={() => void run(async () => {
              const { projects: available } = await request("/projects");
              setDestinations(available);
              setDestination("");
              setMoving(task);
            })}>调整所属项目</button>
            <button className="text-button" disabled={busy} onClick={() => void run(() => mutate("/tasks/" + task.id, "DELETE", undefined, true))}>删除子任务</button>
          </>}
        </div>)}
        {detail.deletedTasks.length > 0 && <details>
          <summary>已删除的子任务</summary>
          {detail.deletedTasks.map(task => <div className="project-task" key={task.id}>
            <span>{task.title}</span>
            {editable && !task.deletedWithProject && <button className="text-button" disabled={busy}
              onClick={() => void run(() => mutate("/tasks/" + task.id + "/restore", "POST", {}, true))}>恢复子任务</button>}
          </div>)}
        </details>}
        {editable && project.status === "active" && renderPlan(project.id, project.targetDate)}
        {project.sources.length > 0 && <details><summary>调查资料</summary>
          {project.sources.map((source, index) => <p key={index}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a> · {source.retrievedAt}</p>)}
        </details>}
        {project.conversation.length > 0 && <details><summary>历史对话</summary>
          {project.conversation.map((entry, index) => <p key={index} style={{ whiteSpace: "pre-wrap" }}>{entry.role === "user" ? "我" : "秘书"}：{entry.content}</p>)}
        </details>}
      </>}
    </> : <>
      <label>项目列表 <select aria-label="项目列表" value={view} onChange={event => {
        setProjects([]); setView(event.target.value as View); setError("");
      }}>
        <option value="active">当前项目</option><option value="archived">已归档</option><option value="deleted">已删除</option>
      </select></label>
      <div className="project-grid">{projects.map(item => {
        const next = projectJourney(item.journeyTasks ?? [], today).next;
        return <article className="project-card" key={item.id}>
        <button className="text-button" onClick={() => open(item.id)}>{item.title}</button>
        <p>{statuses[item.status]}{item.targetDate ? " · " + item.targetDate : ""}</p>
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

function ProjectProgress({ completed, total }: { completed: number; total: number }) {
  return <div className="project-progress">
    <span>子任务已完成 {completed}/{total}</span>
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
