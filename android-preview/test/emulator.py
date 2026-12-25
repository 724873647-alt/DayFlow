"""Run only on the newly created CI AVD, without real services or user data."""
from contextlib import contextmanager
import json
import os
import re
import subprocess
import threading
import time
import xml.etree.ElementTree as ET

if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("ANDROID_SERIAL") != "emulator-5554":
    raise SystemExit("CI emulator only")
app = "app.dayflow.preview"
activity = app + "/.MainActivity"

def adb(*args):
    return subprocess.check_output(["adb", *args], text=True, timeout=40).strip()

def shell(*args):
    return adb("shell", *args)

def wait(description, read, seconds=45):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        value = read()
        if value:
            print("Passed:", description)
            return value
        time.sleep(1)
    raise AssertionError(description)

def screen():
    xml = shell("uiautomator", "dump", "/sdcard/dayflow.xml")
    if "dumped" not in xml.lower():
        return []
    return [n.attrib for n in ET.fromstring(shell("cat", "/sdcard/dayflow.xml")).iter("node")]

def tap(label, resource=False):
    def locate():
        try:
            nodes = screen()
        except subprocess.CalledProcessError:
            return None
        for attrs in nodes:
            if (attrs["resource-id"].endswith("/" + label) if resource else label in (attrs["text"],attrs["content-desc"])):
                return re.findall(r"\d+", attrs["bounds"])
    x1, y1, x2, y2 = map(int, wait("found " + label, locate))
    shell("input", "tap", str((x1+x2)//2), str((y1+y2)//2))
    time.sleep(0.7)

# Use DayFlow's own session middleware on a disposable loopback HTTP server.
seen = set()

@contextmanager
def fixture():
    proc = subprocess.Popen(["node", "test/usb.mjs"], stdout=subprocess.PIPE, text=True)
    def events():
        for line in proc.stdout:
            seen.add(line.strip())
    threading.Thread(target=events, daemon=True).start()
    try:
        wait("loopback server", lambda: "listening" in seen, 15)
        yield
    finally:
        proc.terminate()
        proc.wait(timeout=10)

def private_address():
    tap("设备设置")
    tap("私网 HTTPS 地址")
    shell("input","text","https://10.0.2.2:5189")
    if "mInputShown=true" in shell("dumpsys","input_method"):
        shell("input","keyevent","KEYCODE_BACK")
    tap("验证私网连接")

def digest_active():
    return ("|"+app+"|401|") in shell("cmd","notification","list")

def upgrade_test(events):
    with open("../shared/android-versions.json",encoding="utf-8") as file:
        release=json.load(file)["personal"]
    personal=release["id"]
    component=personal+"/"+app+".MainActivity"
    def apk(name):
        return os.path.join(os.environ["DAYFLOW_TLS_FIXTURE"],name+".apk")

    def rejected(name,reason):
        result=subprocess.run(["adb","install","-r",apk(name)],text=True,capture_output=True,timeout=45)
        assert result.returncode!=0 and reason in result.stderr+result.stdout, result
        print("Passed: Android rejected", reason)

    assert "Success" in adb("install",apk("old"))
    shell("am","start","-W","-n",component)
    private_address()
    tap("切换")
    wait("personal login and stored WebView preference",lambda: "personal" in events)
    tap("设备设置")
    tap("设备操作触觉反馈")
    tap("开启每日摘要")
    tap("permission_allow_button",resource=True)
    shell("input","keyevent","KEYCODE_HOME")
    time.sleep(2)
    rejected("wrong","INSTALL_FAILED_UPDATE_INCOMPATIBLE")
    assert "Success" in adb("install","-r",apk("update"))
    print("Passed: same signer in-place update")
    rejected("old","INSTALL_FAILED_VERSION_DOWNGRADE")
    assert "package:" in shell("pm","path",app)
    assert "android.permission.POST_NOTIFICATIONS: granted=true" in shell("dumpsys","package",personal)
    shell("am","start","-W","-n",component)
    wait("retained private address, persistent session and WebView storage without another login",lambda: "retained" in events)
    tap("设备设置")
    nodes=screen()
    assert any("个人版 "+release["name"] in node["text"] for node in nodes)
    assert any(node["text"]=="设备操作触觉反馈" and node["checked"]=="true" for node in nodes)
    assert events.count("personal")==1
    print("Passed: version, native preference, notification permission and preview coexistence")

def private_test():
    events = []
    proc = subprocess.Popen(["node","test/private.mjs"], stdout=subprocess.PIPE,
                            stdin=subprocess.PIPE, text=True)
    def read():
        for line in proc.stdout:
            events.append(line.strip())
    reader=threading.Thread(target=read,daemon=True)
    reader.start()

    def check(label):
        count=events.count(label)
        result=shell("cmd","jobscheduler","run","-f",app,"401")
        if "error" in result.lower():
            raise AssertionError(result)
        wait("authenticated digest query: "+label,lambda: events.count(label)>count,30)
        time.sleep(3)

    try:
        wait("private HTTPS fixture",lambda: "listening" in events,25)
        private_address()
        tap("验证未通过。请检查同一私网、地址、证书信任和服务是否运行。")
        print("Passed: original APK rejects the untrusted test CA")

        # Both packages and the CA are confined to this fresh CI emulator.
        test_apk=os.path.join(os.environ["DAYFLOW_TLS_FIXTURE"],"app","out","DayFlow-Android-Preview.apk")
        assert "Success" in adb("uninstall",app)
        assert "Success" in adb("install",test_apk)
        shell("am","start","-W","-n",activity)
        private_address()
        tap("切换")
        wait("trusted private login and protected API",lambda: "connected" in events)
        tap("设备设置")
        tap("开启每日摘要")
        tap("permission_allow_button",resource=True)
        shell("input","keyevent","KEYCODE_HOME")
        time.sleep(2)
        check("quiet")
        assert not digest_active(), "quiet hours should suppress notifications"
        print("Passed: quiet hours suppress the daily notification")
        proc.stdin.write("enable\n")
        proc.stdin.flush()
        wait("quiet hours ended",lambda: "enabled" in events)
        check("eligible")
        wait("background daily notification posted",digest_active)
        shell("cmd","statusbar","expand-notifications")
        tap("DayFlow · 每日摘要")
        wait("notification opens private inbox",lambda: "opened" in events)
        wait("notification consumed",lambda: not digest_active())
        shell("input","keyevent","KEYCODE_HOME")
        check("eligible")
        assert not digest_active(), "a second job must not notify for the same date"
        print("Passed: repeat digest check did not post a duplicate")
        upgrade_test(events)
    finally:
        # EOF ends Node's readline loop and releases its stdin handle.
        proc.stdin.close()
        result=proc.wait(timeout=15)
        reader.join(timeout=3)
        print("Private fixture events:", events)
        assert result==0 and "cleaned" in events, "Private fixture cleanup failed"
        print("Passed: HTTPS stopped and isolated PostgreSQL schema removed")

def beta_test(region):
    beta="app.dayflow.beta."+region
    package=os.path.join(os.environ["DAYFLOW_TLS_FIXTURE"],"beta-"+region+".apk")
    assert "Success" in adb("install",package)
    shell("am","start","-W","-n",beta+"/"+app+".MainActivity")
    wait("regional beta shows retry while the service is offline",lambda: any(n["text"]=="重新连接" for n in screen()))
    events=[]
    proc=subprocess.Popen(["node","../android-cloud/emulator.mjs",region],stdout=subprocess.PIPE,stdin=subprocess.PIPE,text=True)
    def read():
        for line in proc.stdout:
            events.append(line.strip())
    reader=threading.Thread(target=read,daemon=True)
    reader.start()
    try:
        wait("regional HTTPS service started",lambda: "listening" in events)
        tap("重新连接")
        wait("beta reaches its configured regional login over HTTPS",lambda: "regional-session" in events)
        wait("production invitation form rendered",lambda: any("受邀注册" in n["text"] for n in screen()))
        labels=[n["text"] for n in screen()]
        expected="中国大陆区" if region=="cn" else "海外区"
        assert any(expected in label for label in labels) and "设备设置" not in labels
        print("Passed: region label and cloud-only login",region)
        tap("受邀注册")
        wait("registration screen",lambda: any("邀请码" in n["text"] for n in screen()))
    finally:
        proc.stdin.close()
        result=proc.wait(timeout=20)
        reader.join(timeout=3)
        assert result==0 and "cleaned" in events
        print("Passed: isolated regional server stopped and database removed")

assert "1" in (shell("getprop","ro.kernel.qemu"), shell("getprop","ro.boot.qemu"))
assert shell("getprop","ro.build.version.sdk") == "35"
assert "Success" in adb("install", "out/DayFlow-Android-Preview.apk")
print("Passed: clean install")
shell("am", "start", "-W", "-n", activity)
try:
    tap("设备设置")
    tap("验证私网连接")
    tap("地址无效。请填写 HTTPS 地址，不要添加路径或密码。")
    tap("关闭")
    with fixture():
        adb("reverse","tcp:5188","tcp:5188")
        print("USB mapping",adb("reverse","--list"))
        tap("重新连接")
        time.sleep(3)
        if "opened" not in seen and any(item["text"]=="重新连接" for item in screen()):
            tap("重新连接")
        wait("USB reconnect", lambda: "opened" in seen, 15)
        wait("DayFlow login and authenticated API", lambda: "ready" in seen, 15)
        shell("input","keyevent","KEYCODE_BACK")
        wait("system back closes dialog",lambda: "cancel" in seen)
        tap("设备设置")
        tap("稍后发送一条测试通知")
        tap("permission_allow_button",resource=True)
        shell("input","keyevent","KEYCODE_HOME")
        wait("background notification from JobScheduler",
             lambda: ("|"+app+"|402|") in shell("dumpsys","notification"),110)
        shell("am","start","-W","-n",activity,"-a",app+".OPEN_INBOX")
        wait("notification action opens inbox",lambda: "inbox" in seen)
        wait("logout revokes the session",lambda: "revoked" in seen)
    adb("reverse","--remove","tcp:5188")
    private_test()
    for region in ("cn","global"):
        print("Checking Android beta:",region)
        beta_test(region)
    for region in ("cn","global"):
        assert "package:" in shell("pm","path","app.dayflow.beta."+region)
    print("Passed: both regional applications installed independently")

finally:
    print(shell("logcat","-d","-t","100","AndroidRuntime:E","*:S")[-2000:])
    print("Fixture events:", sorted(seen))
    print("Last screen:", [item["text"] for item in screen() if item["text"]][:18])
    print(shell("logcat","-d","-t","50","chromium:W","DayFlow:W","*:S")[-1500:])
