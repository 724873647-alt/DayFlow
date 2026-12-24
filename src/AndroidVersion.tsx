import versions from "../shared/android-versions.json";

export function versionMessage(agent: string) {
  const match = / DayFlowAndroid\/(preview|personal)\/([1-9]\d{0,9})\/([A-Za-z0-9._-]{1,48})$/.exec(agent);
  if (!match) return null;
  const personal = match[1] === "personal";
  const code = Number(match[2]);
  const current = (personal ? "个人版 " : "预览版 ") + match[3] + " · 版本号 " + code;
  const target = personal ? versions.personal : versions.preview;
  if (!personal) return { current, hint: "预览版使用临时签名。需要长期更新时，可另装个人版并重新登录。请保留当前应用。" };
  if (code < target.code) return {
    current, update: "个人版 " + target.name + " 可更新",
    hint: "请在原签名电脑上运行 DayFlow-Android.cmd，生成新版后在手机上选择更新。请勿卸载旧版。",
  };
  if (code > target.code) return { current, hint: "本机版本较新，请先同步电脑项目，无需降级。" };
  if (target.name !== match[3]) return { current, hint: "版本标识不一致，请核对电脑项目和安装来源。" };
  return { current, hint: "已与当前电脑服务的版本一致。" };
}

export function AndroidVersion() {
  const info = versionMessage(navigator.userAgent);
  if (!info) return null;
  return <section className="android-version" aria-label="Android 应用版本">
    <strong>{info.current}</strong>
    {info.update && <p role="status">{info.update}</p>}
    <p className="muted">{info.hint}</p>
  </section>;
}
