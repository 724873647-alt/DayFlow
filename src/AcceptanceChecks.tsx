import { useEffect, useState } from "react";
import messages from "../shared/check-messages.json";

const sections = ["backup", "https", "model"] as const;
type Line = { title: string; state: string; hint: string };
type Report = { when: string; lines: Line[] };

// Only display known statuses. Never copy a raw API response into a support message.
function readReport(value: Record<string, unknown>): Report {
  if (typeof value?.checkedAt !== "string" || !Number.isFinite(Date.parse(value.checkedAt))) throw Error();
  const when = new Date(value.checkedAt).toLocaleString("zh-CN", { hour12: false });
  const lines = sections.map(key => {
    const { title, results } = messages[key];
    const code = value[key];
    if (typeof code !== "string" || !Object.hasOwn(results, code)) throw Error();
    const [state, hint] = (results as Record<string, string[]>)[code];
    return { title, state, hint };
  });
  return { when, lines };
}

export function AcceptanceChecks({ api }: { api: string }) {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const [note, setNote] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    fetch(api + "/preview/checks", {
      cache: "no-store",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    }).then(async response => {
      if (!response.ok) throw Error();
      const result = readReport(await response.json());
      if (!controller.signal.aborted) setReport(result);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [api, attempt]);

  async function copy() {
    if (!report) return;
    const text = ["DayFlow 电脑自检 · " + report.when,
      ...report.lines.map(line => line.title + " · " + line.state + "  " + line.hint),
      "手机私网与每日摘要送达需单独验证。"].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setNote("自检结果已复制。");
    } catch { setNote("请长按或选中上方自检文字复制。"); }
  }

  return <section className="acceptance-checks" aria-label="电脑自检">
    <h3>电脑自检</h3>
    {error ? <p role="alert">无法读取本次自检。请确认验收窗口仍在运行。
      <button className="text-button" onClick={() => retry(n => n + 1)}>重新读取</button></p>
      : !report ? <p role="status">正在读取启动时的结果…</p> : <>
        <small>启动时检查 · {report.when}</small>
        <dl>{report.lines.map(line => <div key={line.title}>
          <dt>{line.title}<strong data-passed={line.state.endsWith("通过")}>{line.state}</strong></dt>
          <dd>{line.hint}</dd>
        </div>)}</dl>
        <p className="muted">手机私网与每日摘要送达需单独验证。</p>
        <button className="text-button" onClick={copy}>复制自检结果</button>
        {note && <p role="status">{note}</p>}
      </>}
  </section>;
}
