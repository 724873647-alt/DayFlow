import { workspaceFetch as fetch } from "./workspace-fetch";
import { AndroidVersion } from "./AndroidVersion";
import { AcceptanceChecks } from "./AcceptanceChecks";
import { ReminderCenter, type Reminder } from "./ReminderCenter";
import { useEffect, useState, type ReactNode } from "react";
import type { useDevicePreferences } from "./device-feedback";
import "./more.css";

type NotificationSettings = {
  tasks: boolean; goals: boolean; projects: boolean; quiet: boolean;
  start: string; end: string; timeZone: string; remindAt?:string;
};
type Footprint = {
  kind: "task" | "goal" | "project"; id: string; title: string;
  recordedAt: string | null; periodStart: string | null; cycle: string | null;
  actualMinutes: number | null; count: string | null; target: number | null;
};

const appearance = {
  theme: { label: "主题", choices: { system: "跟随系统", light: "浅色", dark: "深色" } },
  lettering: { label: "字号", choices: { normal: "标准", large: "大字" } },
  density: { label: "信息密度", choices: { standard: "标准", compact: "紧凑" } },
  motion: { label: "动效", choices: { minimal: "精简", standard: "标准", enhanced: "增强" } },
} as const;

export function MoreWorkspace({ api, online, device, onReminder, onSecretary, onCreate, onHelp, taxonomy, trash, capacity, account, onRelated, onSync, syncStatus, syncFailed, refresh }: {
  api: string; online: boolean; device: ReturnType<typeof useDevicePreferences>;
  onReminder: (item: Reminder) => void;
  onSecretary: () => void; onCreate: () => void; onHelp: () => void;
  taxonomy: ReactNode; trash: ReactNode; capacity: ReactNode; account: ReactNode;
  onRelated: (kind: "task" | "goal") => void;
  onSync: () => Promise<void>;
  syncStatus: string; syncFailed: boolean; refresh: number;
}) {
  const [open, setOpen] = useState(location.hash==="#/inbox"?"inbox":"");
  useEffect(()=>{
    const show=()=>{
      if(location.hash==="#/inbox"){
        setOpen("inbox");
        window.scrollTo(0,0);
      }else setOpen(current=>current==="inbox"?"":current);
    };
    window.addEventListener("hashchange",show);
    window.addEventListener("dayflow-inbox",show);
    return ()=>{window.removeEventListener("hashchange",show);window.removeEventListener("dayflow-inbox",show);};
  },[]);
  const [openedNotifications, setOpenedNotifications] = useState(false);
  const { preferences, change } = device;
  function section(id: string, title: string, content: ReactNode, lazy = false) {
    return <details open={open === id}>
      <summary onClick={event => {
        event.preventDefault();
        if (id === "notifications") setOpenedNotifications(true);
        setOpen(open === id ? "" : id);
      }}>{title}</summary>
      {(!lazy || open === id) && <div className="more-detail">{content}</div>}
    </details>;
  }
  const unavailable = <p role="status">任务列表尚未同步。连接后可查看和管理账户数据。</p>;
  return <section className="more-workspace">
    <h1>更多</h1>
    <p className="muted">你好，欢迎回到 DayFlow。</p>
    <section className="more-group" aria-labelledby="more-personal">
      <h2 id="more-personal">个人空间</h2>
      <button className="more-entry" onClick={onSecretary}>个人秘书</button>
      {section("inbox", "通知中心", online?<ReminderCenter api={api} refresh={refresh} onView={onReminder}
        onSettings={()=>{setOpenedNotifications(true);setOpen("notifications");}}/>:unavailable,true)}
      {section("notifications", "通知设置", openedNotifications && <NotificationPreferences api={api} online={online} active={open==="notifications"} refresh={refresh}/>)}
      {section("growth", "成长足迹", online ? <GrowthFootprints api={api} onRelated={onRelated}/> : unavailable, true)}
    </section>
    <section className="more-group" aria-labelledby="more-preferences">
      <h2 id="more-preferences">偏好与整理</h2>
      {section("appearance", "外观与交互", <>
        <p className="muted">这些偏好仅保存在当前浏览器。</p>
        {Object.entries(appearance).map(([key, { label, choices }]) => {
          const preference = key as keyof typeof appearance;
          return <label className="more-field" key={key}>{label}
            <select value={preferences[preference]} onChange={event => change(preference, event.target.value)}>
              {Object.entries(choices).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
            </select>
          </label>;
        })}
        <p className="muted">系统的减少动态效果设置优先。</p>
        <label className="more-check"><input type="checkbox" checked={preferences.celebration === "on"}
          onChange={event => change("celebration", event.target.checked ? "on" : "off")}/>成就庆祝</label>
        <label className="more-check"><input type="checkbox" checked={preferences.sound === "on"}
          onChange={event => change("sound", event.target.checked ? "on" : "off")}/>操作声音</label>
        {document.documentElement.dataset.dayflowMode!=="cloud"&&<p className="muted">Android 预览版的触觉开关位于顶部「设备设置」。</p>}
      </>)}
      {section("taxonomy", "分类与标签", online ? taxonomy : unavailable)}
      {section("capacity", "时间设置", capacity, true)}
    </section>
    <section className="more-group" aria-labelledby="more-system">
      <h2 id="more-system">账户与数据</h2>
      {section("sync", "数据与同步", <>
        <p className="sync-status"><span aria-hidden="true" className={online && !syncFailed ? "status-dot" : "status-dot offline"}/>
          {online && !syncFailed ? "任务服务已连接" : "任务列表尚未同步"}</p>
        <button className="text-button" onClick={() => void onSync()}>刷新连接</button>
        {syncStatus && <p role="status">{syncStatus}</p>}
        {open==="sync"&&document.documentElement.dataset.usbPreview==="true"&&<AcceptanceChecks api={api}/>}
        <AndroidVersion/>
        <ConnectionInfo/>
        {account}
      </>)}
      {section("trash", "回收站", online ? trash : unavailable, true)}
      {section("shortcuts", "快捷操作", <div className="workspace-actions">
        <button className="text-button" onClick={onCreate}>新建选项</button>
        <button className="text-button" onClick={onHelp}>键盘快捷键</button>
      </div>)}
    </section>
  </section>;
}

function NotificationPreferences({ api, online, active, refresh }: {
  api: string; online: boolean; active: boolean; refresh: number;
}) {
  const [dirty, setDirty] = useState(false);
  const [draft, setDraft] = useState<NotificationSettings>();
  const [revision, reload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const url = api + "/notification-settings";
  useEffect(() => {
    if (!online || !active || dirty || saving) return;
    const abort = new AbortController();
    setError("");
    fetch(url, { signal: abort.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw Error();
      const { settings } = await response.json();
      if (abort.signal.aborted) return;
      setDraft(settings ?? {
        tasks: false, goals: false, projects: false, quiet: false, start: "22:00", end: "07:00",
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      });
    }).catch(() => { if (!abort.signal.aborted) setError("无法读取通知设置。"); });
    return () => abort.abort();
  }, [online, active, refresh, dirty, saving, revision, url]);

  async function save(settings: NotificationSettings) {
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const response = await fetch(url, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...settings, start: settings.start || "22:00", end: settings.end || "07:00" }),
      });
      if (!response.ok) throw Error();
      setDraft((await response.json()).settings);
      setDirty(false);
      setSaved(true);
    } catch { setError("保存失败，请重试。"); }
    finally { setSaving(false); }
  }

  return <>
    <p className="muted">设置随账户同步。手机每日摘要需在 Android 私网模式的「设备设置」中开启。</p>
    {error && <p role="alert">{error} {!draft && <button className="text-button" onClick={() => reload(value => value + 1)}>重试</button>}</p>}
    {!online ? <p>连接数据库后可修改通知设置。</p> : !draft ? !error && <p role="status">正在读取通知设置…</p> :
      <form onChange={() => {setDirty(true);setSaved(false);}} onSubmit={event => { event.preventDefault(); void save(draft); }}>
        <fieldset disabled={saving}>
          <legend>通知偏好</legend>
          {(["tasks", "goals", "projects", "quiet"] as const).map((key, index) => <label className="more-check" key={key}>
            <input type="checkbox" checked={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.checked })}/>
            {["任务", "目标", "项目", "启用安静时段"][index]}
          </label>)}
          <label className="more-field">摘要时间<input type="time" required value={draft.remindAt??"09:00"}
            onChange={event=>setDraft({...draft,remindAt:event.target.value})}/></label>
          <p className="muted">时区 {draft.timeZone}。到时有待处理项才提醒，安静时段和系统调度可能推迟送达。</p>
          {draft.timeZone!==Intl.DateTimeFormat().resolvedOptions().timeZone&&
            <button type="button" className="text-button" onClick={()=>{setDraft({...draft,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});setDirty(true);setSaved(false);}}>使用本机时区</button>}
          {draft.quiet && <>
            <label className="more-field">开始时间<input required type="time" value={draft.start}
              onChange={event => setDraft({ ...draft, start: event.target.value })}/></label>
            <label className="more-field">结束时间<input required type="time" value={draft.end}
              onChange={event => setDraft({ ...draft, end: event.target.value })}/></label>
            <p className="muted">结束早于开始时，时段延续至次日。</p>
            {draft.start === draft.end && <p role="alert">开始和结束时间须不同。</p>}
          </>}
          <button className="primary-button" disabled={draft.quiet && draft.start === draft.end}>{saving ? "保存中…" : "保存通知设置"}</button>
        </fieldset>
      </form>}
    {dirty && !saving && <p className="muted">有未保存的修改。
      <button className="text-button" onClick={() => {setDirty(false);setDraft(undefined);}}>放弃修改并重新读取</button>
    </p>}
    {saved && <p role="status">通知设置已保存。</p>}
  </>;
}

function GrowthFootprints({ api, onRelated }: { api: string; onRelated: (kind: "task" | "goal") => void }) {
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{ entries: Footprint[]; more: boolean }>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setError(false);
    setResult(undefined);
    fetch(api + "/growth-footprints?page=" + page, { signal: abort.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!abort.signal.aborted) setResult(data);
    }).catch(() => { if (!abort.signal.aborted) setError(true); });
    function refresh() {
      if (document.visibilityState === "visible") retry(value => value + 1);
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      abort.abort();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [api, page, attempt]);
  return <>
    {error ? <p role="alert">无法读取成长足迹。 <button className="text-button" onClick={() => retry(value => value + 1)}>重试</button></p>
      : !result ? <p role="status">正在读取成长足迹…</p>
      : result.entries.length === 0 ? <p>{page ? "这一页暂无记录。" : "完成任务、记录目标行动或完成项目后，足迹会在这里出现。"}</p>
      : <ol className="growth-footprints">{result.entries.map(entry => <li key={entry.kind + entry.id}>
        <b>{entry.title}</b>
        <span>{entry.kind === "task" ? "完成任务" : entry.kind === "project" ? "完成项目" : "目标行动"}
          {entry.recordedAt && <> · <time dateTime={entry.recordedAt}>{new Date(entry.recordedAt).toLocaleDateString("zh-CN")}</time></>}
          {!entry.recordedAt && entry.kind === "project" && " · 历史完成日期未记录"}</span>
        {entry.actualMinutes !== null && <small>实际耗时 {entry.actualMinutes} 分钟</small>}
        {entry.kind === "goal" && <small>
          {entry.periodStart} · {entry.cycle === "day" ? "日目标" : entry.cycle === "week" ? "周目标" : entry.cycle === "month" ? "月目标" : "历史周期"}
          {" · "}{entry.count}{entry.target !== null && " / " + entry.target} 次
          {entry.target !== null && Number(entry.count) >= entry.target && " · 已达成"}
        </small>}
      </li>)}</ol>}
    <div className="workspace-actions">
      <button className="text-button" onClick={() => retry(value => value + 1)} disabled={!result}>刷新足迹</button>
      {page > 0 && <button className="text-button" onClick={() => setPage(value => value - 1)}>上一页</button>}
      {result?.more && <button className="text-button" onClick={() => setPage(value => value + 1)}>下一页</button>}
      <button className="text-button" onClick={() => onRelated("task")}>查看任务</button>
      <button className="text-button" onClick={() => onRelated("goal")}>查看项目与目标</button>
    </div>
  </>;
}

function ConnectionInfo(){
  const mode=document.documentElement.dataset.dayflowMode;
  const [note,setNote]=useState("");
  async function copy(){
    try{await navigator.clipboard.writeText(location.origin);setNote("访问地址已复制");}
    catch{setNote("可长按上方地址复制");}
  }
  if(mode==="cloud")return <p>内测数据保存在当前区域，不与个人版或其他区域合并。</p>;
  return <div style={{overflowWrap:"anywhere"}}>
    {mode==="private"?<>
      <p>私网 HTTPS · 在能访问同一私网的设备上打开</p>
      <p>{location.origin}</p>
      <button className="text-button" onClick={copy}>复制访问地址</button>
      {note&&<p role="status">{note}</p>}
    </>:mode==="acceptance"||mode==="examples"?
      <p>临时验收 · 服务关闭后地址失效{mode==="examples"?" · 仅本地 AI 示例":""}</p>:
      <p>当前访问地址 {location.origin}</p>}
    <details><summary>备份与恢复</summary>
      <p>在电脑项目目录用 PowerShell 备份。文件含私人内容，请妥善保管。</p>
      <code>{mode==="acceptance"||mode==="examples"?"npm.cmd run backup -- acceptance":"npm.cmd run backup -- save"}</code>
      <p>恢复仅创建独立数据库，原有数据保持不变。请参阅项目联合验收指南。</p>
    </details>
  </div>;
}
