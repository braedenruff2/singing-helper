#!/usr/bin/env bash
# Builds and checks both signed apps (phone + TV) in one go, and puts them in dist/ only if everything is right.
#   BT=<build-tools> ANDROID_JAR=<android-35/android.jar> SH_KEYSTORE=<the key, outside this folder> bash tools/ship-signed.sh
# An app signed with another key can't install over the one on his phone or TV (uninstalling would lose his scores and
# songs), and an update must have a higher version code. So: the key's certificate must be the one the apps have had
# since November, the full test suite must pass, and each new app is checked (certificate, version, package, every
# web file it loads) in a temporary copy before dist/ changes. Then commit dist/ and push (this script doesn't).
#   SHIP_DRY=1: a rehearsal with any key: same steps, no test suite, dist/ never touched.
set -euo pipefail
cd "$(dirname "$0")/.."
CERT=18975267e3788602b2037ef5f6d445c42f473b7ea305f7433ddb25fcbe016997
die() { echo "NOT SHIPPED: $*" >&2; exit 1; }
: "${BT:?set BT to an Android build-tools folder}"; : "${ANDROID_JAR:?set ANDROID_JAR}"; : "${SH_KEYSTORE:?set SH_KEYSTORE to the signing key}"
[ -f "$SH_KEYSTORE" ] || die "no key at $SH_KEYSTORE"
SH_KEYSTORE=$(cd "$(dirname "$SH_KEYSTORE")" && pwd)/$(basename "$SH_KEYSTORE")
case "$SH_KEYSTORE" in "$PWD"/*) [ -n "$(git check-ignore "$SH_KEYSTORE" || true)" ] || die "the key is inside this public repo and not ignored by git";; esac
cert_of() { java -jar "$BT/lib/apksigner.jar" verify --print-certs "$1" 2>/dev/null | sed -n 's/^Signer #1 certificate SHA-256 digest: //p'; }
badge() { "$BT/aapt2" dump badging "$1" | sed -n "s/^package:.* $2='\([^']*\)'.*/\1/p"; }

KEY=$(keytool -list -v -keystore "$SH_KEYSTORE" -storepass singinghelper 2>/dev/null | sed -n 's/.*SHA256: //p' | head -1 | tr -d ': \r' | tr 'A-F' 'a-f' || true)
[ -n "$KEY" ] || die "the key can't be read (wrong file, or a damaged copy)"
if [ "${SHIP_DRY:-}" = 1 ]; then CERT=$KEY; echo "(rehearsal: this key's own certificate, dist/ stays as it is)"
else
  [ "$KEY" = "$CERT" ] || die "this isn't the apps' key (its certificate is ${KEY:0:16}..., the apps have ${CERT:0:16}...)"
  for a in SingingHelper SingingHelperTV; do [ "$(cert_of dist/$a.apk)" = "$CERT" ] || die "dist/$a.apk isn't signed with the expected key: look before shipping"; done
  [ -z "$(git status --porcelain)" ] || die "there are uncommitted changes: commit them first, so the apps match GitHub"
  echo "- full test suite"
  LOG=$(mktemp); node tests/run-all.cjs > "$LOG" 2>&1 || { grep -E '^FAIL' "$LOG" || tail -5 "$LOG"; die "tests failed ($LOG)"; }
  tail -1 "$LOG"
fi

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
git ls-files -z --cached --others --exclude-standard -- . ':!tests' | xargs -0 cp --parents -t "$TMP" 2>/dev/null || die "couldn't copy the project"
export SH_KEYSTORE SH_CODE=$(( 10000000 + ($(date -u +%s) - 1767225600) / 60 )) SH_NAME=0.1.$(date -u +%Y%m%d.%H%M)
echo "- building $SH_NAME ($SH_CODE)"
( cd "$TMP" && bash tools/build-apk.sh && bash tools/build-tv-apk.sh ) > "$TMP/build.log" 2>&1 || { tail -15 "$TMP/build.log"; die "the build failed"; }

check() { # app file, package, start page
  local apk=$TMP/dist/$1.apk old new f x
  [ "$(cert_of "$apk")" = "$CERT" ] || die "$1: signed with the wrong certificate"
  [ "$(badge "$apk" name)" = "$2" ] || die "$1: package is $(badge "$apk" name), not $2"
  old=$(badge "dist/$1.apk" versionCode); new=$(badge "$apk" versionCode)
  [ "$new" -gt "${old:-0}" ] || die "$1: version code $new isn't above the current $old"
  "$BT/zipalign" -c -P 16 4 "$apk" >/dev/null || die "$1: not aligned"
  # every script, worklet and example the app's page loads is inside
  mkdir -p "$TMP/x/$1"; unzip -q -o "$apk" 'assets/www/*' -d "$TMP/x/$1"; x=$TMP/x/$1/assets/www
  [ -s "$x/$3" ] || die "$1: $3 is missing"
  for f in $(cd "$x" && cat "$3" *.js | grep -oE "(from '|src=\"|addModule\(')(\./)?[a-z-]+\.js|examples/[a-z-]+\.txt" | sed -E "s/.*['\"]//; s#^\./##" | sort -u); do
    [ -s "$x/$f" ] || die "$1: it loads $f, which isn't in the app"
  done
  echo "ok $1: $old -> $new, $(stat -c %s "$apk") bytes"
}
check SingingHelper app.singinghelper index.html
check SingingHelperTV app.singinghelper.tv tv.html
if [ "${SHIP_DRY:-}" = 1 ]; then echo "rehearsal passed (nothing changed)"; exit 0; fi
LAST=$(git log -1 --format=%H -- dist/SingingHelper.apk)
cp "$TMP"/dist/{SingingHelper.apk,SingingHelperTV.apk,version.txt,version.json,tv-version.json} dist/
echo; echo "In these apps since $(git log -1 --format=%cs "$LAST"):"
git log --format='  %s' "$LAST"..HEAD -- '*.js' '*.html' android android-tv examples | grep -vi ' claim ' | cut -c1-160
echo; echo "dist/ is ready: git add dist && git commit -m \"[claude] APKs $SH_NAME (real key)\" && git push. Then delete the copy of the key."
echo "The phone updates itself. The TV app does NOT: tell him to install SingingHelperTV.apk over the old one (Downloader, README: Updating the TV app)."
