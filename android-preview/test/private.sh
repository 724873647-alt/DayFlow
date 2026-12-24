#!/usr/bin/env bash
# Build a disposable test copy after the normal artifact has been uploaded.
# The distributable APK, workspace resources and Android trust store remain unchanged.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
: "${DAYFLOW_TLS_FIXTURE:?}"
cd "$(dirname "$0")/.."
dest="$DAYFLOW_TLS_FIXTURE"
umask 077
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=DayFlow disposable test CA' \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -keyout "$dest/ca.key" -out "$dest/ca.pem" 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=10.0.2.2' \
  -keyout "$dest/server.key" -out "$dest/server.csr" 2>/dev/null
printf '%s\n' 'subjectAltName=IP:10.0.2.2' 'extendedKeyUsage=serverAuth' 'basicConstraints=critical,CA:FALSE' > "$dest/extensions"
openssl x509 -req -days 1 -in "$dest/server.csr" -CA "$dest/ca.pem" -CAkey "$dest/ca.key" \
  -CAcreateserial -extfile "$dest/extensions" -out "$dest/server.pem"
openssl verify -verify_ip 10.0.2.2 -CAfile "$dest/ca.pem" "$dest/server.pem"
mkdir -p "$dest/app/test"
cp -R src res build.sh AndroidManifest.xml "$dest/app"
cp test/UsbOriginTest.java "$dest/app/test/"
mkdir -p "$dest/app/res/raw"
cp "$dest/ca.pem" "$dest/app/res/raw/ci_ca.pem"
# Limit test trust to the emulator's host alias, and only in this isolated build.
sed -i '/<\/network-security-config>/i\    <domain-config cleartextTrafficPermitted="false"><domain includeSubdomains="false">10.0.2.2</domain><trust-anchors><certificates src="@raw/ci_ca"/></trust-anchors></domain-config>' "$dest/app/res/xml/usb_network.xml"
bash "$dest/app/build.sh"
unzip -Z1 "$dest/app/out/DayFlow-Android-Preview.apk" | grep -Fx res/raw/ci_ca.pem
if unzip -Z1 out/DayFlow-Android-Preview.apk | grep -F 'ci_ca'; then exit 1; fi
(cd out && sha256sum -c DayFlow-Android-Preview.apk.sha256)
