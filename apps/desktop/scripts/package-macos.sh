#!/usr/bin/env bash
set -euo pipefail

app="$1"
version="$2"
out="$3"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
entitlements="$here/../Entitlements.plist"
name="Speechify-$version-mac-arm64"
mkdir -p "$out"

import_identity() {
  work="$(mktemp -d)"
  keychain="$work/signing.keychain-db"
  password="$(openssl rand -hex 16)"
  trap 'security delete-keychain "$keychain" 2>/dev/null || true; rm -rf "$work"' EXIT
  printf '%s' "$MACOS_CERTIFICATE_P12" | base64 --decode > "$work/signing.p12"
  security create-keychain -p "$password" "$keychain"
  security set-keychain-settings "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  security import "$work/signing.p12" -k "$keychain" -f pkcs12 -P "${MACOS_CERTIFICATE_PASSWORD:-}" -T /usr/bin/codesign >/dev/null
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
  security list-keychains -d user -s "$keychain" "$HOME/Library/Keychains/login.keychain-db"
  identity="$(security find-identity -p codesigning "$keychain" | awk '/^ *1\)/ { print $2; exit }')"
  if [ -z "$identity" ]; then
    echo "MACOS_CERTIFICATE_P12 holds no code signing identity." >&2
    exit 1
  fi
}

if [ -n "${MACOS_CERTIFICATE_P12:-}" ]; then
  import_identity
  codesign --force --options runtime --sign "$identity" --keychain "$keychain" --entitlements "$entitlements" "$app"
elif [ "${REQUIRE_SIGNING:-}" = 1 ]; then
  echo "MACOS_CERTIFICATE_P12 is not set. An ad hoc signature would make every user grant Accessibility again after each update." >&2
  exit 1
else
  echo "::warning::No signing certificate: signing ad hoc."
  codesign --force --options runtime --sign - --entitlements "$entitlements" "$app"
fi
codesign --verify --deep --strict --verbose=2 "$app"

stage="$(mktemp -d)"
cp -R "$app" "$stage/"
ln -s /Applications "$stage/Applications"
for attempt in 1 2 3 4 5; do
  if hdiutil create -volname Speechify -srcfolder "$stage" -ov -format UDZO "$out/$name.dmg"; then break; fi
  if [ "$attempt" = 5 ]; then exit 1; fi
  echo "hdiutil failed (attempt $attempt), retrying" >&2
  sleep 5
done
rm -rf "$stage"
