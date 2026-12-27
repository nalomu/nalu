#!/usr/bin/env bash
# GitHub-hosted macOS runner only. Do not modify a developer's keychain list.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "$RUNNER_OS" == macOS ]]
: "${APPLE_CERTIFICATE:?Missing APPLE_CERTIFICATE}" "${APPLE_CERTIFICATE_PASSWORD:?Missing password}" "${APPLE_SIGNING_IDENTITY:?Missing identity}"
umask 077
keychain="$RUNNER_TEMP/nalu.keychain-db"
password="$(openssl rand -hex 32)"
p12="$(mktemp "$RUNNER_TEMP/nalu.XXXXXXXX")"
trap 'rm -f "$p12"' EXIT
printf '%s' "$APPLE_CERTIFICATE" | base64 -D > "$p12"
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security list-keychains -d user -s "$keychain" login.keychain-db
security import "$p12" -P "$APPLE_CERTIFICATE_PASSWORD" -f pkcs12 -T /usr/bin/codesign -k "$keychain"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
pin="$(plutil -extract bundle.macOS.signingIdentity raw src-tauri/tauri.conf.json)"
[[ "$pin" =~ ^[A-F0-9]{40}$ ]]
security find-identity -v -p codesigning "$keychain" | grep -Fq "$pin \"$APPLE_SIGNING_IDENTITY\""
echo "APPLE_SIGNING_IDENTITY=$pin" >> "$GITHUB_ENV"
