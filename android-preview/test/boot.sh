#!/usr/bin/env bash
# Disposable GitHub-hosted emulator only. Never install or change settings on a connected phone.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
cd "$(dirname "$0")/.."
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
test -c /dev/kvm
if [[ ! -w /dev/kvm ]]; then
  sudo setfacl -m "u:$(id -un):rw" /dev/kvm
fi
package='system-images;android-35;google_apis;x86_64'
sdkmanager --install "emulator" "$package" > "$RUNNER_TEMP/dayflow-sdk.log" || { tail -12 "$RUNNER_TEMP/dayflow-sdk.log"; exit 1; }
# SDK tools and the emulator can use different default AVD roots on Linux.
export ANDROID_AVD_HOME="$RUNNER_TEMP/dayflow-avd"
mkdir -p "$ANDROID_AVD_HOME"
device="$ANDROID_AVD_HOME/dayflow_ci.avd"
echo no | avdmanager create avd --name dayflow_ci --package "$package" --device pixel --path "$device"
test -f "$device/config.ini"
printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=android-35\n' "$device" > "$ANDROID_AVD_HOME/dayflow_ci.ini"
emulator -list-avds | grep -Fx dayflow_ci
adb start-server
emulator @dayflow_ci -port 5554 -no-window -no-snapshot -no-boot-anim -noaudio -gpu swiftshader -camera-back none -camera-front none > "$RUNNER_TEMP/dayflow-emulator.log" 2>&1 &
pid=$!
export DAYFLOW_TLS_FIXTURE
DAYFLOW_TLS_FIXTURE="$(mktemp -d "$RUNNER_TEMP/dayflow-https-XXXXXX")"
trap 'kill "$pid" 2>/dev/null || true; rm -rf -- "$DAYFLOW_TLS_FIXTURE"' EXIT
bash test/private.sh
node test/personal.mjs --emulator
node ../android-cloud/hosted-test.mjs
export ANDROID_SERIAL=emulator-5554
for attempt in {1..120}; do
  if ! kill -0 "$pid"; then tail -25 "$RUNNER_TEMP/dayflow-emulator.log"; exit 1; fi
  if [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; then
    echo "Android 35 booted"
    adb shell input keyevent KEYCODE_WAKEUP
    adb shell wm dismiss-keyguard
    adb shell wm size 1080x2160
    adb shell wm density 360
    python3 -u test/emulator.py
    exit 0
  fi
  sleep 2
done
tail -25 "$RUNNER_TEMP/dayflow-emulator.log"
exit 1
