#!/usr/bin/env bash
set -euo pipefail

# Generate a persistent 10-year self-signed macOS Code Signing certificate (.p12)
# for GitHub Actions Releases so macOS TCC permissions (Accessibility & Full Disk Access)
# survive across app updates instead of resetting on every ad-hoc build.
#
# Output stays inside ./.signing/ (gitignored). Never commit .p12 or private keys!

IDENTITY_NAME="${1:-Nalu Release Signing}"
OUT_DIR=".signing"
KEY_FILE="$OUT_DIR/nalu-signing.key"
CERT_FILE="$OUT_DIR/nalu-signing.crt"
P12_FILE="$OUT_DIR/nalu-signing.p12"
EXT_FILE="$OUT_DIR/codesign.cnf"

mkdir -p "$OUT_DIR"

if [ -f "$P12_FILE" ]; then
  echo "ERROR: $P12_FILE already exists. Delete or back it up first so you don't overwrite your persistent signing identity!"
  exit 1
fi

P12_PASSWORD="${P12_PASSWORD:-$(openssl rand -base64 24 | tr -d '/+=' | head -c 24)}"

cat > "$EXT_FILE" <<EOF
[ req ]
default_bits       = 4096
prompt             = no
default_md         = sha256
distinguished_name = dn
x509_extensions    = codesign_ext

[ dn ]
CN = $IDENTITY_NAME
O  = Nalu

[ codesign_ext ]
basicConstraints       = critical,CA:FALSE
keyUsage               = critical,digitalSignature
extendedKeyUsage       = codeSigning
subjectKeyIdentifier   = hash
EOF

openssl req -x509 -newkey rsa:4096 -nodes \
  -keyout "$KEY_FILE" \
  -out "$CERT_FILE" \
  -days 3650 \
  -config "$EXT_FILE"

# Use legacy-compatible PBES2/3DES if OpenSSL 3 is installed so macOS security import always reads it cleanly.
if openssl pkcs12 -help 2>&1 | grep -q -- '-legacy'; then
  openssl pkcs12 -export -legacy \
    -out "$P12_FILE" \
    -inkey "$KEY_FILE" \
    -in "$CERT_FILE" \
    -name "$IDENTITY_NAME" \
    -passout "pass:$P12_PASSWORD"
else
  openssl pkcs12 -export \
    -out "$P12_FILE" \
    -inkey "$KEY_FILE" \
    -in "$CERT_FILE" \
    -name "$IDENTITY_NAME" \
    -passout "pass:$P12_PASSWORD"
fi

rm -f "$KEY_FILE" "$EXT_FILE"
chmod 600 "$P12_FILE"

B64_FILE="$OUT_DIR/APPLE_CERTIFICATE.base64.txt"
base64 < "$P12_FILE" | tr -d '\n' > "$B64_FILE"
chmod 600 "$B64_FILE"

FINGERPRINT="$(openssl x509 -in "$CERT_FILE" -noout -fingerprint -sha1 | sed 's/.*=//')"

echo ""
echo "====================================================================="
echo "Persistent macOS Code Signing certificate generated!"
echo "  File:        $P12_FILE (keep a safe offline backup!)"
echo "  SHA-1:       $FINGERPRINT"
echo "====================================================================="
echo ""
echo "Add these 3 secrets in GitHub -> Settings -> Secrets and variables -> Actions:"
echo ""
echo "1) APPLE_SIGNING_IDENTITY"
echo "   $IDENTITY_NAME"
echo ""
echo "2) APPLE_CERTIFICATE_PASSWORD"
echo "   $P12_PASSWORD"
echo ""
echo "3) APPLE_CERTIFICATE"
echo "   Copy the contents of: $B64_FILE"
echo "   (Quick copy on macOS: pbcopy < $B64_FILE)"
echo ""
