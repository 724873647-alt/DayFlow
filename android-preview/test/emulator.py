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
            if (attrs["resource-id"].endswith("/" + label) if resource else attrs["text"] == label):
                return re.findall(r"\d+", attrs["bounds"])
    x1, y1, x2, y2 = map(int, wait("found " + label, locate))
    shell("input", "tap", str((x1+x2)//2), str((y1+y2)//2))
    time.sleep(0.7)

# Mirror the USB session's cookie attributes and the dialog/hash hooks of the web client.
seen = set()
authenticated = set()
marker = "__Host-dayflow=ci-fixture"
class Fixture(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length",0)))
        if self.path != "/api/auth/login" or self.headers.get("Origin") != "http://127.0.0.1:5188":
            self.send_error(403)
            return
        seen.add(self.path)
        self.send_response(200)
        self.send_header("Set-Cookie",marker+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600")
        self.send_header("Content-Type","application/json")
        self.end_headers()
        self.wfile.write(b'{"authenticated":true}')

    def do_GET(self):
        seen.add(self.path)
        if marker in self.headers.get("Cookie", ""):
            authenticated.add(self.path)
        self.send_response(200)
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Type","text/html; charset=utf-8")
        self.end_headers()
        if self.path == "/":
            self.wfile.write(b"""<!doctype html><dialog>DayFlow</dialog><script>
            window.onerror=()=>fetch("/script-error");
            fetch("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})
              .then(r=>fetch(r.ok?"/ready":"/login-error"));
            let d=document.querySelector("dialog");
            d.addEventListener("cancel",()=>{d.close();fetch("/cancel")});
            d.showModal();
            onhashchange=()=>{if(location.hash==="#/inbox")fetch("/inbox")};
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
        print("USB mapping",adb("reverse","--list"))
        tap("重新连接")
        time.sleep(3)
        if "/" not in seen and any(item["text"]=="重新连接" for item in screen()):
            tap("重新连接")
        wait("USB reconnect and WebView script", lambda: "/ready" in seen, 15)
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
        assert "/ready" in authenticated and "/inbox" in authenticated, "Secure login cookie missing"
        print("Passed: same-origin login and secure session cookie")
        server.shutdown()
finally:
    print(shell("logcat","-d","-t","100","AndroidRuntime:E","*:S")[-2000:])
    print("Fixture requests:", sorted(seen), "with session:", sorted(authenticated))
    print("Last screen:", [item["text"] for item in screen() if item["text"]][:18])
    print(shell("logcat","-d","-t","50","chromium:W","DayFlow:W","*:S")[-1500:])
