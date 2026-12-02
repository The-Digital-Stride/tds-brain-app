#!/bin/zsh
# Creates a self-signed code-signing identity "Cortex Time Dev" in the login keychain. build.sh picks it up
# automatically. The identity is imported with codesign allowed to use its key and is NOT added as a trusted
# certificate: signing works untrusted, and the trust step cost a second password prompt for nothing (plan
# 2026-12-01-cortex-time-app, decision C2-1). The first `codesign` asks for the login password once per Mac
# (answer "Always Allow"); every rebuild after that is silent. "Present" means the certificate and its key
# exist, checked with `security find-identity -p codesigning` without -v (-v hides untrusted identities).
# Re-run once under a clean environment so nothing inherited (SWIFT_EXEC, PATH, ...) can swap the tools.
[ -z "${CT_CLEAN_ENV:-}" ] && exec env -i CT_CLEAN_ENV=1 HOME="$HOME" PATH=/usr/bin:/bin:/usr/sbin:/sbin /bin/zsh "${0:A}" "$@"
set -euo pipefail
if security find-identity -p codesigning | grep -q '"Cortex Time Dev"'; then
  echo "Cortex Time Dev identity already present"; exit 0
fi
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
# A TERM from the server (timeout, shutdown) must clean up too: exit, so the EXIT trap runs.
trap 'exit 143' TERM INT HUP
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
rm -f "$TMP/key.pem"   # the unencrypted key is not needed any more; do not leave it for a SIGKILL
# codesign may use the key (after the one keychain prompt); anything else, including export, asks first.
security import "$TMP/id.p12" -k ~/Library/Keychains/login.keychain-db -P ct -T /usr/bin/codesign
rm -f "$TMP/id.p12"
security find-identity -p codesigning | grep "Cortex Time Dev"
