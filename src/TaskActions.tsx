import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Ellipsis } from "lucide-react";

export function TaskActions({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !menu.current) return;
    const nav = document.querySelector(".workspace-links");
    const bottom = nav && getComputedStyle(nav).position === "fixed"
      ? nav.getBoundingClientRect().top : window.innerHeight;
    const bounds = menu.current.getBoundingClientRect();
    if (bounds.bottom > bottom && bounds.top >= bounds.height) {
      menu.current.style.insetBlock = "auto 0";
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        setOpen(false);
        if (root.current?.contains(document.activeElement)) trigger.current?.focus();
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  return <div ref={root} className="task-actions">
    <button ref={trigger} type="button" className="task-actions-trigger" aria-expanded={open}
      aria-label={"任务操作 " + title} onClick={() => setOpen(value => !value)}><Ellipsis size={20} /></button>
    {open && <div ref={menu} className="task-row-menu" onClickCapture={() => trigger.current?.focus()}
      onClick={() => setOpen(false)}>{children}</div>}
  </div>;
}
