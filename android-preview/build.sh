#!/usr/bin/env bash
# Build the small dual-mode preview with the SDK installed on the Linux runner.
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
: "${sdk:?Set ANDROID_HOME to the Android SDK directory}"
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
test -x "$tools/aapt2" && test -f "$platform" || { echo "Install Android platform 35 and build-tools 35.0.0"; exit 1; }
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch"/{gen,classes,dex,tests} out
javac --release 8 -encoding UTF-8 -d "$scratch/tests" src/app/dayflow/preview/Endpoint.java test/UsbOriginTest.java
java -cp "$scratch/tests" app.dayflow.preview.UsbOriginTest
"$tools/aapt2" compile --dir res -o "$scratch/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml --java "$scratch/gen" \
  -o "$scratch/raw.apk" "$scratch/resources.zip"
javac --release 8 -encoding UTF-8 -cp "$platform" -d "$scratch/classes" \
  "$scratch/gen/app/dayflow/preview/R.java" src/app/dayflow/preview/*.java
"$tools/d8" --min-api 28 --release --lib "$platform" --output "$scratch/dex" \
  "$scratch"/classes/app/dayflow/preview/*.class
zip -j -q "$scratch/raw.apk" "$scratch/dex/classes.dex"
"$tools/zipalign" -f 4 "$scratch/raw.apk" "$scratch/aligned.apk"
# One per-build test key, never a release keystore or an uploaded artifact.
export DAYFLOW_TEST_STORE_PASS="$(openssl rand -hex 24)"
keytool -genkeypair -keystore "$scratch/test.p12" -storetype PKCS12 \
  -storepass:env DAYFLOW_TEST_STORE_PASS -keypass:env DAYFLOW_TEST_STORE_PASS \
  -alias preview -keyalg RSA -keysize 2048 -validity 365 -dname "CN=DayFlow Android Preview" -noprompt
file="out/DayFlow-Android-Preview.apk"
"$tools/apksigner" sign --ks "$scratch/test.p12" --ks-pass env:DAYFLOW_TEST_STORE_PASS \
  --v4-signing-enabled false --out "$file" "$scratch/aligned.apk"
"$tools/apksigner" verify --verbose "$file"
"$tools/zipalign" -c 4 "$file"
"$tools/aapt" dump badging "$file" > "$scratch/manifest.txt"
grep -F "package: name='app.dayflow.preview'" "$scratch/manifest.txt"
grep -F "launchable-activity: name='app.dayflow.preview.MainActivity'" "$scratch/manifest.txt"
for permission in INTERNET ACCESS_NETWORK_STATE RECEIVE_BOOT_COMPLETED POST_NOTIFICATIONS; do
  grep -F "uses-permission: name='android.permission.$permission'" "$scratch/manifest.txt"
done
test "$(grep -c '^uses-permission:' "$scratch/manifest.txt")" -eq 4
(cd out && sha256sum DayFlow-Android-Preview.apk > DayFlow-Android-Preview.apk.sha256 && cat DayFlow-Android-Preview.apk.sha256)
