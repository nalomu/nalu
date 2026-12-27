#!/usr/bin/env bash
set -euo pipefail
target="${1:?Expected path to signed app or binary}"
pin="$(plutil -extract bundle.macOS.signingIdentity raw src-tauri/tauri.conf.json)"
[[ "$pin" =~ ^[A-F0-9]{40}$ ]]
codesign --verify --deep --strict --verbose=2 "$target"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
codesign -d --extract-certificates="$dir/cert" "$target"
actual="$(shasum -a 1 "$dir/cert0" | awk '{print toupper($1)}')"
[[ "$actual" == "$pin" ]] || { echo "Unexpected signing certificate: $actual" >&2; exit 1; }
echo "Verified pinned signing identity $pin"
