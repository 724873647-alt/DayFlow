import { workspaceFetch as fetch } from "./workspace-fetch";
import { useEffect, useState } from "react";

type Digest = { enabled: boolean; count: number; ready: boolean; quiet?: boolean; remindAt?: string };

export function explainDigest(data: Digest) {
  if (typeof data?.enabled !== "boolean" || typeof data.ready !== "boolean" ||
      !Number.isInteger(data.count) || data.count < 0) throw Error();
  if (!data.enabled) return "还没有开启提醒类别，暂不发送。";
  if (data.count === 0) return "没有待提醒的事项，今天暂时无需发送。";
  if (data.quiet) return "当前是安静时段。结束后会按当时的待办重新检查。";
  if (data.ready) return "服务端条件已满足。手机是否已收到，需在设备上确认。";
  if (typeof data.remindAt !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.remindAt)) throw Error();
  return "还没到摘要时间 " + data.remindAt + "，按通知设置中的时区计算。";
}

export function DigestCheck({ url, snapshot }: { url: string; snapshot: object }) {
  const [open, setOpen] = useState(false);
  const [version, retry] = useState(0);
  const [message, setMessage] = useState("");
  const mode = document.documentElement.dataset.dayflowMode;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setMessage("");
    fetch(url + "?summary=1", {
      cache: "no-store",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    }).then(async response => {
      if (!response.ok) throw Error();
      const result = explainDigest(await response.json());
      if (!controller.signal.aborted) setMessage(result);
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("暂时无法检查，请核对网络和登录状态后重试。");
    });
    return () => controller.abort();
  }, [open, url, snapshot, version]);

  return <details className="digest-check" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>检查每日摘要</summary>
    {open && <>
      <p role="status">{message || "正在检查摘要条件…"}</p>
      <p className="muted">{mode === "cloud"?"内测版可检查提醒条件，暂不发送系统通知。":mode === "private"
        ? "已连接私网。请确认手机「设备设置」已开启每日摘要，并允许通知。系统可能延后投递，同一设备和服务每天最多一次。"
        : mode === "examples" || mode === "acceptance"
          ? "USB 模式不发送每日摘要。请用私网验证投递。"
          : "真实投递需要 Android 预览版登录私网服务并开启每日摘要。"}</p>
      <button className="text-button" disabled={!message} onClick={() => retry(n => n + 1)}>重新检查</button>
      <small>检查不发通知，不占用提醒次数。</small>
    </>}
  </details>;
}
