#!/usr/bin/env bash
# Runs the real, signed app in dist/ on an Android emulator (S38; .github/workflows/emulator.yml starts it):
# the previous shipped app first, today's installed over it (same key, scores kept), then opened and used.
#   bash tests/android/emulator.sh        (an emulator or device must be connected with adb)
set -u
OUT=${OUT:-emulator-out}; mkdir -p "$OUT"
fails=0
ok() { echo "ok    $*"; }
bad() { echo "FAIL  $*"; fails=$((fails + 1)); }
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }
# what's on the screen, as text (the WebView gives its page to Android's accessibility tree)
screen() { for _ in 1 2 3 4 5 6; do adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1 && adb shell cat /sdcard/u.xml > "$OUT/$1.xml" && [ "$(grep -oE 'text="[^"]+"' "$OUT/$1.xml" | wc -l)" -gt 5 ] && break; sleep 4; done
  grep -oE '(text|content-desc)="[^"]+"' "$OUT/$1.xml" | sed -E 's/^[a-z-]+="//; s/"$//' | awk '!s[$0]++' > "$OUT/$1.txt"; }
has() { grep -qiE "$2" "$OUT/$1.txt" && ok "$3" || { bad "$3"; echo "      on screen: $(head -c 700 "$OUT/$1.txt" | tr '\n' '|')"; }; }
tap() { # taps the element with this text
  local b; b=$(grep -oE "<node [^>]*(text|content-desc)=\"$2\"[^>]*bounds=\"[^\"]+\"" "$OUT/$1.xml" | head -1 | grep -oE 'bounds="[^"]+"' | grep -oE '[0-9]+' | tr '\n' ' ')
  [ -n "$b" ] || { bad "no \"$2\" on the screen to tap"; return 1; }
  set -- $b; adb shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); }
alive() { local p; p=$(adb shell pidof "$PKG" | tr -d '\r'); [ -n "$p" ] && [ "$p" = "${PID:-$p}" ] && ok "$1: still running" || bad "$1: the app closed or restarted (pid ${PID:-?} -> ${p:-none})"; }

APP=phone APK=SingingHelper PKG=app.singinghelper ACT=app.singinghelper/.MainActivity; adb shell wm size 1080x2424; adb shell wm density 420
echo "== $APP: Android $(adb shell getprop ro.build.version.release | tr -d '\r'), WebView $(adb shell dumpsys package com.google.android.webview | grep -m1 versionName | tr -d ' \r')"
OLD=$(git log -2 --format=%H -- "dist/$APK.apk" | tail -1)
git show "$OLD:dist/$APK.apk" > "$OUT/old.apk"
adb install -g "$OUT/old.apk" && ok "previous app installed" || bad "previous app doesn't install"
adb shell am start -W -n "$ACT" | grep -E 'Status|Error'; sleep 15; shot old
before=$(adb shell dumpsys package $PKG | grep -m1 versionName | tr -d ' \r')
adb logcat -c
adb install -r -g "dist/$APK.apk" && ok "today's app installs over it" || bad "today's app doesn't install over the previous one"
echo "      $before -> $(adb shell dumpsys package $PKG | grep -m1 versionName | tr -d ' \r')"
adb shell am start -W -n "$ACT" | grep -E 'Status|Error'; sleep 15
PID=$(adb shell pidof $PKG | tr -d '\r'); [ -n "$PID" ] && ok "opens" || bad "doesn't stay open"
shot 1-open; screen 1-open

# the emulator gives the page's text late (screen waits for it); the mic is also checked in Android's own list
has 1-open 'Start mic' "the page is there (Start mic)"
tap 1-open 'Start mic'; sleep 6; shot 2-mic; screen 2-mic; has 2-mic 'Mic on' "the mic starts"
adb shell dumpsys audio | grep -E "rec (start|update).*|pack:$PKG" | grep -q "$PKG" && ok "Android says the app is recording" || bad "Android doesn't list the app as recording"
alive "after Start mic"
adb shell input keyevent KEYCODE_HOME; sleep 3; adb shell am start -n "$ACT" >/dev/null; sleep 4; alive "home and back"
adb logcat -d > "$OUT/logcat.txt"
grep -E " E AndroidRuntime|ANR in $PKG" "$OUT/logcat.txt" | head -20 | grep . && bad "a crash in the log" || ok "no crash in the log"
grep -E 'chromium.*(CONSOLE|Uncaught)' "$OUT/logcat.txt" | head -10
grep -E 'chromium.*Uncaught' "$OUT/logcat.txt" >/dev/null && bad "a script error on the page" || ok "no script errors on the page"
grep -E "Killing [0-9]+:$PKG/.*dying proc" "$OUT/logcat.txt" | head -2 | grep . && echo "      (Android closed the app because a system process it used died, usually Google Play services: not the app; run it again)"
[ $fails = 0 ] && echo "emulator $APP: passed" || echo "emulator $APP: $fails FAILED"
exit $((fails > 0))
