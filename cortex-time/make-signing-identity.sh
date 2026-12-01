#!/bin/zsh
# Creates a self-signed code-signing identity "Cortex Time Dev" in the login keychain and trusts it for
# code signing (user trust domain only, no admin rights). build.sh picks it up automatically.
# Re-run once under a clean environment so nothing inherited (SWIFT_EXEC, PATH, ...) can swap the tools.
[ -z "${CT_CLEAN_ENV:-}" ] && exec env -i CT_CLEAN_ENV=1 HOME="$HOME" PATH=/usr/bin:/bin:/usr/sbin:/sbin /bin/zsh "${0:A}" "$@"
set -euo pipefail
if security find-identity -v -p codesigning | grep -q '"Cortex Time Dev"'; then
  echo "Cortex Time Dev identity already present and trusted"; exit 0
fi
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
# A certificate may exist from an earlier run where the trust step was cancelled: trust it, don't duplicate it.
if security find-certificate -c "Cortex Time Dev" -p ~/Library/Keychains/login.keychain-db > "$TMP/existing.pem" 2>/dev/null; then
  security add-trusted-cert -p codeSign -k ~/Library/Keychains/login.keychain-db "$TMP/existing.pem"
  security find-identity -v -p codesigning | grep "Cortex Time Dev"
  exit 0
fi
cat > "$TMP/cert.cnf" <<'CNF'
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = Cortex Time Dev
[ext]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
subjectKeyIdentifier = hash
CNF
openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -config "$TMP/cert.cnf" -keyout "$TMP/key.pem" -out "$TMP/cert.pem" 2>/dev/null
# macOS cannot import OpenSSL 3's default PKCS12 encryption; use the legacy algorithms.
openssl pkcs12 -export -inkey "$TMP/key.pem" -in "$TMP/cert.pem" -name "Cortex Time Dev" -passout pass:ct -out "$TMP/id.p12" \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1
# codesign may use the key without a prompt; anything else (including export) asks first.
security import "$TMP/id.p12" -k ~/Library/Keychains/login.keychain-db -P ct -T /usr/bin/codesign
security add-trusted-cert -p codeSign -k ~/Library/Keychains/login.keychain-db "$TMP/cert.pem"
security find-identity -v -p codesigning | grep "Cortex Time Dev"
