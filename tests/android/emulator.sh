#!/usr/bin/env bash
# Runs the real, signed apps in dist/ on an Android emulator (S38; .github/workflows/emulator.yml starts it):
# the previous shipped app first, today's installed over it (same key, scores kept), then opened and used.
#   APP=phone|tv bash tests/android/emulator.sh        (an emulator or device must be connected with adb)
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

if [ "$APP" = phone ]; then APK=SingingHelper PKG=app.singinghelper ACT=app.singinghelper/.MainActivity; adb shell wm size 1080x2424; adb shell wm density 420
else APK=SingingHelperTV PKG=app.singinghelper.tv ACT=app.singinghelper.tv/app.singinghelper.TvActivity; adb shell wm size 1920x1080; adb shell wm density 320; fi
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

if [ "$APP" = phone ]; then
  # the emulator gives the page's text late (screen waits for it); the mic is also checked in Android's own list
  has 1-open 'Start mic' "the page is there (Start mic)"
  tap 1-open 'Start mic'; sleep 6; shot 2-mic; screen 2-mic; has 2-mic 'Mic on' "the mic starts"
  adb shell dumpsys audio | grep -E "rec (start|update).*|pack:$PKG" | grep -q "$PKG" && ok "Android says the app is recording" || bad "Android doesn't list the app as recording"
  alive "after Start mic"
  adb shell input keyevent KEYCODE_HOME; sleep 3; adb shell am start -n "$ACT" >/dev/null; sleep 4; alive "home and back"
else
  has 1-open 'Auld Lang Syne|Warm-up|Pitch' "the song list is there"
  adb forward tcp:47322 tcp:47322 >/dev/null
  code=$(curl -s -m 10 -o "$OUT/upload.html" -w '%{http_code}' http://127.0.0.1:47322/); echo "      its address page, asked for by another name: HTTP $code (403 expected), $(wc -c < "$OUT/upload.html") bytes"
  [ "$code" = 403 ] && ok "the TV's address page answers" || bad "the TV's address page doesn't answer"
  adb shell input keyevent KEYCODE_DPAD_DOWN; sleep 1; shot 2-remote
  adb shell input keyevent KEYCODE_DPAD_CENTER; sleep 9; shot 3-sing; screen 3-sing; alive "singing a song"
  cmp -s "$OUT/1-open.png" "$OUT/3-sing.png" && bad "OK on the remote does nothing" || ok "OK on the remote changes the screen"
  adb shell input keyevent KEYCODE_BACK; sleep 3; shot 4-back; cmp -s "$OUT/3-sing.png" "$OUT/4-back.png" && bad "Back does nothing during a song" || ok "Back leaves the song"
  adb shell input keyevent KEYCODE_HOME; sleep 3; adb shell am start -n "$ACT" >/dev/null; sleep 5; alive "home and back"

  # a song added from a PC, then sung with the phone's pitch arriving over the network
  code_of() { grep -oE 'type the code [0-9]{4}' "$OUT/$1.txt" | head -1 | grep -oE '[0-9]{4}'; }
  D=$(dirname "$0"); adb emu redir add udp:47321:47321
  C=$(code_of 1-open); echo "      code on the TV: ${C:-none}"
  node "$D/tv-song.mjs" add "$C" && ok "a chart and its sound added through the address page" || bad "adding a song through the address page"
  adb shell am force-stop $PKG; sleep 2; adb shell am start -W -n "$ACT" >/dev/null; sleep 12
  PID=$(adb shell pidof $PKG | tr -d '\r'); shot 5-added; screen 5-added; has 5-added 'Aa Emulator song' "the added song is in the list after a restart"
  node "$D/tv-song.mjs" sing 45 > "$OUT/sing.log" 2>&1 & SING=$!
  sleep 3; shot 6-phone
  adb shell input keyevent KEYCODE_DPAD_CENTER; sleep 8; shot 7-added-sing
  adb shell input keyevent KEYCODE_DPAD_CENTER; sleep 4; shot 8-paused; adb shell input keyevent KEYCODE_DPAD_CENTER # pause, carry on
  sleep 22; shot 9-done
  wait $SING && ok "the TV hears the phone: $(cat "$OUT/sing.log")" || bad "the TV didn't answer the phone: $(cat "$OUT/sing.log")"
  adb shell input keyevent KEYCODE_BACK; sleep 3; screen 10-list
  node "$D/tv-song.mjs" score "$(code_of 5-added)" && ok "sung to the end: best score kept, over 5,000" || bad "no best score of 5,000+ after singing every note"
  alive "after the added song"
fi
adb logcat -d > "$OUT/logcat.txt"
grep -E " E AndroidRuntime|ANR in $PKG" "$OUT/logcat.txt" | head -20 | grep . && bad "a crash in the log" || ok "no crash in the log"
grep -E 'chromium.*(CONSOLE|Uncaught)' "$OUT/logcat.txt" | head -10
grep -E 'chromium.*Uncaught' "$OUT/logcat.txt" >/dev/null && bad "a script error on the page" || ok "no script errors on the page"
grep -E "Killing [0-9]+:$PKG/.*dying proc" "$OUT/logcat.txt" | head -2 | grep . && echo "      (Android closed the app because a system process it used died, usually Google Play services: not the app; run it again)"
[ $fails = 0 ] && echo "emulator $APP: passed" || echo "emulator $APP: $fails FAILED"
exit $((fails > 0))
