"""Run only on the newly created CI AVD, without real services or user data."""
import http.server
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

def tap(label, resource=False):
    def locate():
        try:
            xml = shell("uiautomator", "dump", "/sdcard/dayflow.xml")
        except subprocess.CalledProcessError:
            return None
        if "dumped" not in xml.lower():
            return None
        for node in ET.fromstring(shell("cat", "/sdcard/dayflow.xml")).iter("node"):
            attrs = node.attrib
            if (attrs["resource-id"].endswith("/" + label) if resource else attrs["text"] == label):
                return re.findall(r"\d+", attrs["bounds"])
    x1, y1, x2, y2 = map(int, wait("found " + label, locate))
    shell("input", "tap", str((x1+x2)//2), str((y1+y2)//2))
    time.sleep(0.7)

# Mirror the USB session's cookie attributes and the dialog/hash hooks of the web client.
seen = set()
marker = "__Host-dayflow=ci-fixture"
class Fixture(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type","text/html; charset=utf-8")
        if self.path == "/":
            self.send_header("Set-Cookie", marker+"; Path=/; Secure; HttpOnly; SameSite=Strict")
        elif marker in self.headers.get("Cookie", ""):
            seen.add(self.path)
        self.end_headers()
        if self.path == "/":
            self.wfile.write(b"""<!doctype html><dialog>DayFlow</dialog><script>
            let d=document.querySelector("dialog");
            d.addEventListener("cancel",()=>{d.close();fetch("/cancel")});
            d.showModal();
            onhashchange=()=>{if(location.hash==="#/inbox")fetch("/inbox")};
            fetch("/ready");
            </script>""")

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
    with http.server.ThreadingHTTPServer(("127.0.0.1",5188),Fixture) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        adb("reverse","tcp:5188","tcp:5188")
        tap("重新连接")
        wait("USB reconnect, WebView script and secure session cookie", lambda: "/ready" in seen)
        shell("input","keyevent","KEYCODE_BACK")
        wait("system back closes dialog",lambda: "/cancel" in seen)
        tap("设备设置")
        tap("稍后发送一条测试通知")
        tap("permission_allow_button",resource=True)
        shell("input","keyevent","KEYCODE_HOME")
        wait("background notification from JobScheduler",
             lambda: ("|"+app+"|402|") in shell("dumpsys","notification"),110)
        shell("am","start","-W","-n",activity,"-a",app+".OPEN_INBOX")
        wait("notification action opens inbox",lambda: "/inbox" in seen)
        server.shutdown()
finally:
    print(shell("logcat","-d","-t","100","AndroidRuntime:E","*:S")[-2000:])
    print("Fixture requests:", sorted(seen))
    xml = shell("cat","/sdcard/dayflow.xml")
    print("Last screen:", re.findall(r'text="([^"]+)"',xml)[:18])
