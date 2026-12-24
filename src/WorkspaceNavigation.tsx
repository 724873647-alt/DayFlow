import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { CalendarDays, CheckCircle2, Ellipsis, House, Plus, Target } from "lucide-react";

export const pages = [
  { id: "today", label: "今日", Icon: House },
  { id: "calendar", label: "日历", Icon: CalendarDays },
  { id: "tasks", label: "任务", Icon: CheckCircle2 },
  { id: "goals", label: "目标", Icon: Target },
  { id: "more", label: "更多", Icon: Ellipsis },
] as const;
export type Page = typeof pages[number]["id"];

function readPage(): Page {
  if(location.hash==="#/inbox")return "more";
  return pages.find(page => location.hash === "#/" + page.id)?.id ?? "today";
}

export function useWorkspacePage() {
  const [page, setPage] = useState(readPage);
  useEffect(() => {
    const update = () => setPage(readPage());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const navigate = useCallback((next: Page) => {
    const hash = "#/" + next;
    if (location.hash !== hash) history.pushState(null, "", hash);
    setPage(next);
  }, []);
  return [page, navigate] as const;
}

export function WorkspaceLinks({ page, navigate }: { page: Page; navigate: (page: Page) => void }) {
  function follow(event: MouseEvent<HTMLAnchorElement>, next: Page) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(next);
  }
  return <nav className="workspace-links" aria-label="主导航">
    {pages.map(({ id, label, Icon }) => <a key={id} href={"#/" + id} title={label}
      aria-label={label} aria-current={page === id ? "page" : undefined} onClick={event => follow(event, id)}>
      <Icon size={21} aria-hidden="true" /><span>{label}</span>
    </a>)}
  </nav>;
}

function preferenceKey(key:string){
  const id=document.documentElement.dataset.cloudAccount;
  return "dayflow."+(id?id+".":"")+key;
}
export function readDevicePreference(key: string) {
  try { return localStorage.getItem(preferenceKey(key)); } catch { return null; }
}

export function writeDevicePreference(key: string, value: string) {
  try { localStorage.setItem(preferenceKey(key), value); } catch { /* The current session still uses the chosen value. */ }
}

export function QuickCreate({ manual, smart, menu }: { manual: () => void; smart: () => void; menu: () => void }) {
  const press = useRef<{ id: number; x: number; y: number; timer?: number } | null>(null);
  const suppressClick = useRef(false);
  function clearPress() {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  }
  useEffect(() => clearPress, []);
  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    clearPress();
    suppressClick.current = false;
    if (!matchMedia("(width < 768px)").matches) return;
    const button = event.currentTarget;
    press.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      timer: window.setTimeout(() => {
        suppressClick.current = true;
        clearPress();
        button.focus({ preventScroll: true });
        smart();
      }, 500),
    };
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const origin = press.current;
    if (origin?.id === event.pointerId && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) {
      suppressClick.current = true;
      clearPress();
    }
  }
  return <button className="quick-create" aria-label="快捷创建" aria-haspopup="dialog" title="快捷创建"
    onPointerDown={start} onPointerMove={move} onPointerUp={clearPress} onPointerCancel={clearPress}
    onPointerLeave={clearPress} onLostPointerCapture={clearPress}
    onContextMenu={event => { if (matchMedia("(width < 768px)").matches) event.preventDefault(); }}
    onClick={event => {
      if (event.detail !== 0 && suppressClick.current) return;
      event.currentTarget.focus({ preventScroll: true });
      if (event.detail === 0) menu();
      else if (matchMedia("(width < 768px)").matches) manual();
      else menu();
    }}><Plus size={26} aria-hidden="true" /></button>;
}

export function WorkspaceDialog({ label, variant = "", onClose, children }: {
  label: string; variant?: string; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const startedInside = useRef(false);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const trigger = document.activeElement;
    element.showModal();
    element.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialog} className={"workspace-dialog " + variant} aria-label={label}
    onPointerDownCapture={()=>{startedInside.current=true;}}
    onClickCapture={event=>{
      // A long press can open a draft under the finger before its synthetic click.
      if(variant.includes("ai-panel") && event.detail>0 && !startedInside.current){
        event.preventDefault();
        event.stopPropagation();
      }
      startedInside.current=false;
    }}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose();
    }}>
    {children}
  </dialog>;
}
