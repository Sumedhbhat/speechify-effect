#!/usr/bin/env bash
set -euo pipefail

app="$(cd "$1" && pwd)"
version="$2"
out="${3:-}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
entitlements="$here/../Entitlements.plist"
node="$app/Contents/MacOS/speechify-node"
name="Speechify-Effect-$version-mac-arm64"

import_identity() {
  work="$(mktemp -d)"
  keychain="$work/signing.keychain-db"
  password="$(openssl rand -hex 16)"
  searched=()
  while IFS= read -r known; do searched+=("$known"); done < <(security list-keychains -d user | sed 's/^ *"//; s/"$//')
  trap 'security list-keychains -d user -s "${searched[@]}"; security delete-keychain "$keychain" 2>/dev/null || true; rm -rf "$work"' EXIT
  printf '%s' "$MACOS_CERTIFICATE_P12" | base64 --decode > "$work/signing.p12"
  security create-keychain -p "$password" "$keychain"
  security set-keychain-settings "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  security import "$work/signing.p12" -k "$keychain" -f pkcs12 -P "${MACOS_CERTIFICATE_PASSWORD:-}" -T /usr/bin/codesign >/dev/null
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
  security list-keychains -d user -s "$keychain" "${searched[@]}"
  identity="$(security find-identity -p codesigning "$keychain" | awk '/^ *1\)/ { print $2; exit }')"
  if [ -z "$identity" ]; then
    echo "MACOS_CERTIFICATE_P12 holds no code signing identity." >&2
    exit 1
  fi
}

sign() {
  local target="$1" plist="$2"
  codesign --force --options runtime --sign "$identity" ${keychain:+--keychain "$keychain"} --entitlements "$plist" "$target"
}

if [ -n "${MACOS_CERTIFICATE_P12:-}" ]; then
  import_identity
elif [ "${REQUIRE_SIGNING:-}" = 1 ]; then
  echo "MACOS_CERTIFICATE_P12 is not set. An ad hoc signature would make every user grant Accessibility again after each update." >&2
  exit 1
else
  echo "::warning::No signing certificate: signing ad hoc."
  identity="-"
fi
node_entitlements="$(mktemp)"
codesign -d --entitlements - --xml "$node" > "$node_entitlements"
plutil -replace 'com\.apple\.security\.device\.audio-input' -bool true "$node_entitlements"
sign "$node" "$node_entitlements"
rm "$node_entitlements"
sign "$app" "$entitlements"
codesign --verify --deep --strict --verbose=2 "$app"
if [ -z "$out" ]; then exit 0; fi

mkdir -p "$out"

stage="$(mktemp -d)"
cp -R "$app" "$stage/"
ln -s /Applications "$stage/Applications"
for attempt in 1 2 3 4 5; do
  if hdiutil create -volname "Speechify Effect" -srcfolder "$stage" -ov -format UDZO "$out/$name.dmg"; then break; fi
  if [ "$attempt" = 5 ]; then exit 1; fi
  echo "hdiutil failed (attempt $attempt), retrying" >&2
  sleep 5
done
rm -rf "$stage"
