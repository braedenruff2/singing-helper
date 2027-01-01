# Singing Helper

Real-time pitch display for singing practice, with Spotify now-playing, synced lyrics and karaoke-style notes ahead.

## What it is and who it's for

Singing Helper is Braeden's own practice tool. His brief, in his words: *"something that can as fast as possible tell your current pitch for the purposes of singing practice. I noticed there is a very annoying lag with other apps. I want it to track the song that is currently playing's singing pitch maybe a few seconds ahead with lyrics (idk how much) and then do a karaoke. Start with getting it working with Spotify."*

It is a small static web app (HTML + JavaScript, no build step) that runs in Chrome or Edge from a local web server on his computer, plus optional Python tools for making note charts from audio files he owns.

It was built in one day (24 Oct 2026) in 7 rounds. **Nobody has yet tried it with a real voice or a real Spotify account**; everything below was verified with synthetic audio, a fake mic and mocked Spotify/lyrics responses.

## Features that work now (tested in automated tests)

- **Your pitch, fast**: note name, cents needle and a scrolling trace that turns white when you're on the note. New notes register in about 8–11 ms (median).
- **Follows Spotify**: shows what's playing, scrolls synced lyrics (LRCLIB) word by word with a karaoke wipe and countdown dots after long gaps, and stays smooth despite Spotify's position jitter (±150 ms jitter moves the notes by at most ~60 ms, was 300+).
- **Notes ahead**: load an UltraStar `.txt` chart, or make one from your own copy of the song (`tools/server.py`), to see the melody coming ~5 s early with your score (any octave counts). Charts are saved per Spotify track.
- **No chart? Live song pitch**: share the Spotify web player tab and the singer's melody is drawn under yours (16/16 notes correct on a test track with bass and noise).
- **Live song pitch ahead** (added 18 Nov, tested only with synthetic audio): tick "Show the song 2 s ahead" (1–4 s) before starting Live song pitch. The Spotify tab goes quiet and you hear it through the page that many seconds late, so the song's notes scroll in from the right before you sing them, for any song, without a chart. The needle compares with the note you're hearing; auto-sync and Spotify timing allow for the delay. Nothing is recorded (the delay is only in the audio graph's memory).
- **Auto-sync**: matches live song pitch against the chart and sets the offset (within ~40 ms in tests; remembered per song).
- **Loop line**: repeats the current line by seeking Spotify back (Premium; works with Start clock too).
- **Key shift**: move a song's notes up/down by semitones; remembered per song (and one key for all exercises).
- **Headphone / speaker lag calibration**: "Measure (speakers)" times clicks with the mic (measured a simulated 120 ms delay exactly; clicks 0.8 s apart, round trips up to 750 ms, so Bluetooth speakers work); "Tap test (headphones)" (within 5 ms; lags up to 700 ms, taps up to 100 ms early). The drone and guide tone are quiet while it measures, and the guide tone is then played that much early so you hear it with the note.
- **Tuner**: drone reference note, and an optional guide tone that plays the chart melody.
- **Today's practice** (button under the notes, 30 Dec): six steps one after another by themselves, about 3 minutes: scale warm-up, a slide up and down an octave inside his measured range (C3-C4 without one), arpeggios, held notes, one- or two-note pitch matching (every other day) and a song (a different one each day). Skip and Stop; a day counts when more than half was sung; at the end each step's score, days in a row, and this week against last (from 3 days each). Kept in this browser (`daily`, 400 days) and in Back up my progress.
- **Note for autopilot** (autopilot-bar.js): the bar at the bottom (hidden in Stage view and on a phone on its side). Notes stay in the browser and go to the autopilot inbox on the home lab PC once its link code is pasted in; the panel shows the answers and what autopilot did last. The same file is used in other apps: change the master copy in the autopilot-inbox folder, then copy it here. Never put the link code in this repo.
- **What's new** (30 Dec; news.js): after an update, a small bar over the empty notes; the list has buttons to try things and stays under Your progress. Add a line to news.js when a new part should be found.
- **Check my setup** (Microphone panel): starts the mic and shows which mic is used and which are seen (says whether a USB one is there), a live level meter with the peak (too loud / very quiet), the note you hold, Spotify connected or not, the TV's state (phone app), the app version and speaker lag; **Copy report** puts it as plain lines on the clipboard to paste into Notes for the autopilot. Nothing is recorded.
- **Hear my mic** (Microphone panel; off until ticked): plays the mic through the speakers / TV with its own volume and a loudness limit, so a squeal can't get louder than half of full level. It goes quiet by itself while the speaker delay, the TV / room or your range is measured. Use it when the mic doesn't already come out of the speakers; move the mic away from them if it squeals.
- **Find my range** (next to the exercises, about a minute): hold your lowest comfortable note, slide up, hold your highest; only held notes count (350 ms, so a crack or breath doesn't). It names the closest voice type (a rough guide), starts every exercise in a key inside that range (Key +/- during an exercise then shifts all of them by the same amount), and when a loaded song chart has 10%+ of its notes outside the range in every octave it offers the key that fits ("Use key −5"). Kept in the browser (`range`).
- **Practice summary**: % of notes on pitch, flat/sharp tendency, steadiness, vibrato rate and depth on long notes (5.5-5.8 Hz / ±35¢ measured on a 5.5 Hz / ±40¢ test; drift within a note doesn't count), lines to work on. Every summary is saved, and so is a run of 5+ notes when you stop or switch the song or exercise without pressing Y (one record per run); **Progress** shows recent sessions and the trend. An exercise waits while the page is hidden.
- **Make notes from this song** (Song pitch section): with the song playing on Spotify in Chrome's web player, press it and share that tab's audio; Live song pitch follows the singer and the notes are written down by the song's position as it plays (skipping back fills in again), then on **Finish notes**, when the song changes, or when the sharing stops they become an UltraStar chart with the synced lyrics spread over them (note cutting and syllables like `tools/make_chart.py`, in `notes.js`), saved as that song's chart. With synced lyrics, notes far from any sung line (the band in instrumental parts) are left out. Only the pitch numbers are kept, never the sound. Quality is that of Live song pitch (it can pick up an instrument when the voice is quiet); for songs you have as a file, "make notes from your own copy" (Demucs + CREPE) is cleaner. Needs Chrome/Edge on a computer; hidden in the phone app, which can't listen to Spotify's sound. Tests: `notes` (unit), `rec-notes`.
- **Choose the mic** (settings column, top): a Bluetooth headset, an external/USB mic or the default; remembered (by id, and by name if the browser gives it a new id), used on every Start mic and switched at once while the mic is on; ↻ looks again after plugging one in; a missing mic falls back to the default and says so; a Bluetooth mic gets a note that it adds delay (often 0.1–0.2 s). The phone app also asks once for "Nearby devices" (Android 12+), which Android needs before a Bluetooth headset's mic is offered. Test: `mic-pick`.
- **Back up my progress / Restore a backup** (settings column, bottom): one `.json` file with the practice sessions, range, saved charts, keys, offsets, calibration and settings (never the Spotify login). The PC page downloads it; the phone app asks Android where to put it (Drive, Downloads). Restoring adds sessions to the ones already there (never twice) and replaces the rest, all or nothing. The TV has its own backup (below, "Back up this TV"). Code `backup.js`, tests `backup` (unit and e2e).
- **Stage view** (full screen; S or Escape to leave) and **keyboard shortcuts**: M mic, S stage view, L loop line, Y summary, D drone, A auto-sync.
- **Phone layout** (upright and on its side: note, notes roll, both lyric lines and the buttons always fit on the screen; starting an exercise from the settings goes back up to them; test: `screens`), **installable** from Chrome/Edge, works **offline** (Spotify and lyrics still need the internet).
- **Exercises**: pick one from the **Exercise** list (major scale warm-up, arpeggios, long held notes, and **Hear it, sing it back**: the page plays a note, then you sing it back on your own; outlined notes are for listening and aren't scored, so it trains pitch matching rather than singing along; **Hear two notes, sing them back** does the same with intervals): it starts 2 s later on its own clock, also while Spotify is connected (the song's chart, key and offset are left alone and come back when you pick "—"). The files are in `examples/` and also load with **Start clock** and no Spotify.
- **Christmas carols** (in the Exercise list, own group): Silent Night, Jingle Bells (chorus), Deck the Halls, We Wish You a Merry Christmas, Joy to the World and O Come, All Ye Faithful, first verse, public-domain tunes and words written as charts by `tools/make-carols.cjs` (Joy, O Come and Silent Night checked note for note against the Mutopia Project's CC0 engravings) (`#MELODY:yes`). There's no backing track: the guide tone plays the melody, ticked for the carol only (not saved as your setting, unticked again when you leave it, unless you changed it yourself meanwhile); headphones keep the mic from hearing it. Words show like a song's lyrics; scored and summarised like any exercise.
- **Songs all year** (Exercise list, own group; also on the TV): Auld Lang Syne, Amazing Grace, Twinkle, Twinkle, Little Star and Happy Birthday to You, made and played like the carols (`examples/song-*.txt`). The list follows the season (`builtinSongs` in karaoke.js): carols lead from 1 December to 6 January, Auld Lang Syne from 27 December to 2 January, these songs the rest of the year. Tests: `unit`, `carols`, `tv-carols`.
- **Chart generator** `tools/make_chart.py`: Demucs vocal separation → CREPE pitch → notes → LRCLIB lyrics spread over the notes, with syllable splitting (sing-ing, lit-tle, mo-ther). Recovered every note exactly on a test vocal.

## Half-built, untested or limited

- **Never tried for real**: no real voice, no real Spotify account, no real song yet.
- **Lyrics**: the app's lyrics lookup was run against live LRCLIB on 18 Nov with Spotify-style names for three real songs (a "- Remastered 2011" title, a "(with …)" title): all found and shown (`tests/e2e/lyrics-live.cjs`). Spotify itself was still mocked.
- **Vocal separation (Demucs + CREPE)** has run on real singers over a made-up band (over 80% of the sung time on the right note) and, 30 Dec 2026, on 90 s each of eight real produced songs with published lead vocals (`tests/real-song.py`, folk, pop and two rap-like ones): 80-91% on the right note on five; on one with a double and three backing voices 46% plus 23% an octave off (the app scores any octave); on the two rap-like ones, spoken-fast and gliding, only 32% and 49%, mostly for lack of a note. Backing singers mixed to the sides are left out; the ones mixed in the middle like the lead still get notes while it rests. A mono recording, or a duet, keeps every note. Not tried on a big commercial mix. On a 2-core machine without a graphics card, a 35 s clip takes about 2 minutes.
- **Live song pitch** shows notes ahead only with "Show the song … ahead" ticked (you then hear the song late; Chrome's tab muting (`suppressLocalAudioPlayback`) is needed so you don't hear it twice). On busy synthetic mixes (voice + chords + bass + drums) it now follows the voice most of the time (before 18 Nov it drew the bass line instead), and with synced lyrics (LRCLIB or the chart's) it is hidden, and not used as the note to match, where nobody sings (0.3 s before each line to its likely end: the last timed word + 1.5 s, else ~250 ms a letter, at least 4 s; "♪" / "(Instrumental)" lines count as not sung; without lyrics it still shows the band's pitch in instrumental parts), and with a voice much quieter than the band about a quarter of its notes still come out wrong (synthetic test). On eight real songs (30 Dec 2026, `tests/melody-songs.mjs`, 90 s each) it is on the right note 78.5% of the time the lead sings (52% to 95% a song; a stereo song does better than a mono one, because the singer has one place in the mix and the band is spread around it).
- **Duet charts** (P1/P2): a "Duet: sing the part of" picker appears under the chart button (names from #DUETSINGERP1/P2 when the chart has them); the choice is remembered per Spotify track. One-singer charts and exercises hide it.
- **Low notes** still take up to 16–19 ms to lock (the detector needs two periods of the note; a physical limit).
- **Flaky test**: karaoke / sync-loop-summary scores can occasionally miss under load because the fake mic file isn't synced to the app clock; `tests/run-all.cjs` retries a failing browser test once.
- **Spotify loop line** needs the playback-control permission: if you connected before it was added, Disconnect and Connect again.
- **Spotify login lost** (you removed the app's access, or Spotify ended the login): the page now says "Spotify login expired" and shows Connect Spotify again, instead of retrying every 1.5 s. Local files played in Spotify each get their own offset/key/chart (they have no Spotify id).

## Run it (PC)

No build step. Easiest: double-click **`Start Singing Helper.bat`** in this folder (needs Python; it runs `tools/server.py`
and opens the page in your browser; "Make notes from audio" appears once its packages are installed). It first gets
GitHub's newest version (`tools/update.py`: with git installed, a copy of braedenruff2/singing-helper main kept in
`%LOCALAPPDATA%\SingingHelper\app`, updated at each start, a few seconds; offline it runs the copy it has, or this folder
when there's none yet; this folder itself isn't changed) and says which version it runs. Your scores, charts and
settings stay in the browser for http://127.0.0.1:8000/ whichever copy runs. `Start Singing Helper.bat local` runs this
folder as it is. Or by hand,
in this folder (`C:\Users\braed\Desktop\singing-helper`):

```
python tools/server.py
```

(`python3` on macOS/Linux. `python -m http.server 8000 --bind 127.0.0.1` also works, except on Windows PCs whose registry
gives `.js` files the wrong type, which stops the page loading; `tools/server.py` always sends the right type.) To also turn
on "make notes from your own copy of the song": put a song in the songs folder and press **Make pitch bars** on the karaoke screen once (it gets
the parts, for this page too), or install them by hand: `pip install -r tools/requirements.txt`.

Open **http://127.0.0.1:8000/** in Chrome or Edge. Use `127.0.0.1`, not `localhost`: Spotify only accepts loopback IPs for http redirects. Click **Start mic**. Use wired headphones while singing along so the song doesn't leak into the mic.

### Connect Spotify (one-time)

1. Go to https://developer.spotify.com/dashboard → Create app.
2. Redirect URI: `http://127.0.0.1:8000/` (the page shows the exact value). API: Web API.
3. Copy the Client ID into the app and click **Connect Spotify**.

Since Feb 2026, development-mode Spotify apps need the owner to have Premium and allow only a few test users. The app only reads "currently playing" and the playback position, plus seeking for Loop line (scopes: `user-read-currently-playing user-read-playback-state user-modify-playback-state`). Login is PKCE in the browser; there is no server and no client secret.

### Notes ahead

Load an UltraStar `.txt` chart while the song plays on Spotify (a large community library is at usdb.animux.de, free account). Use the offset slider or Auto-sync if it's early or late. Or make a chart:

```
python tools/make_chart.py "song.mp3" --artist "Artist" --title "Title" -o song.txt
```

Add `--device cuda` (NVIDIA) or `--device mps` (Apple Silicon) to speed it up. `--no-separate` skips Demucs when the file is already vocals only. MP3, WAV, FLAC and OGG work as they are; M4A (iTunes) also needs ffmpeg (Windows: `winget install ffmpeg`).

### Live song pitch

Play the song in the Spotify web player (open.spotify.com) in Chrome, click **Live song pitch**, pick that tab and enable "Share tab audio".

### How it's used

Built for Chrome/Edge on a PC, with a phone layout and an installable (PWA) mode. Braeden hasn't said yet which device he practises on. On a phone, the page can't simply be opened from the PC over Wi-Fi (`http://192.168.x.x:8000/`): browsers only allow the microphone on `https://` pages or on `127.0.0.1`/`localhost` of the device itself, so the phone layout needs the app hosted over HTTPS (e.g. GitHub Pages once there's a repo; Spotify's redirect URI then becomes that https address).

## On your phone (Android app)

The same app, packaged for the phone: `dist/SingingHelper.apk` (built by `tools/build-apk.sh`; the Android side is in
`android/`). The PC version keeps working as before; both use the same web files, so every change reaches both.

**Set up once (PC):** double-click **Turn on app updates.bat**. It puts this folder in a public GitHub repository
`singing-helper` you own (nothing personal goes there) and uploads changes every 15 minutes. At the end it shows a
link: open it on the phone to install the app. After that the app **updates itself** like Wellness and Loudbook: it
checks GitHub, downloads a newer version in the background and installs it once you've been out of the app for 10
minutes (so switching to Spotify or locking the screen doesn't restart it; the first time it asks you to "Allow
updates": Settings opens, switch it on, and to allow notifications for "Tap to install"). The side panel shows the
version and has "Check now"; "Update now" there shows Android's install prompt straight away.

**Spotify on the phone:** in your Spotify developer app (developer.spotify.com > your app > Edit), add a second
Redirect URI: `https://appassets.androidplatform.net/index.html` (the app shows it under Spotify). Keep the PC one.
Then Connect Spotify in the app; it uses the Spotify app or web player that's playing on any of your devices.
In the app, log in to Spotify with your email (or username) and password: the "Continue with Google / Apple /
Facebook" buttons open the browser, and the login can't come back to the app from there.

**What's different on the phone:** Live song pitch, "Show the song ahead" and Auto-sync are PC-only (phones don't let
an app listen to another app's audio). Everything else is the same: pitch readout, charts, exercises (including Hear it,
sing it back), lyrics, key shift, tuner, summary and progress. The screen stays on while the app is open, and the mic is
let go when you switch away (tap Start mic when you're back). Headphones help, as on the PC.

**How it's built:** the page is served inside the app from `https://appassets.androidplatform.net/` (never fetched
from the internet; a secure address so the microphone and the audio worklet work). `MainActivity.java` grants the
microphone to that page only. The signing key is `android/singing.keystore`: keep it, never put it in git (it's in
.gitignore); updates only install over the app when signed with the same key.

## Karaoke on the TV (a laptop plugged into the TV)

Braeden, 31 Dec 2026: the Fire TV app is gone ("the long delay is too annoying"); a laptop is attached to the TV instead. The laptop
plays the song, takes the mic and works out the pitch, so nothing goes over Wi-Fi. The screen is the one the Fire TV app
had: big lyrics with a wipe, pitch bars, a score. **Tested on Windows, Linux and with a fake mic only, not yet with his laptop,
TV and mic.**

**Set up (once):**
1. HDMI from the laptop to the TV. In Windows: Settings > System > Sound > Output: the TV. On the TV, set that HDMI input to **Game mode**
   (the TV's own sound and picture delay is the biggest one left).
2. The WOW receiver's 1/4" output into the laptop: a USB audio interface or 1/4"-to-USB cable (a *recording* cable, an input).
   A laptop's headphone socket isn't a microphone input.
3. Save `Start Karaoke on TV.bat` on the laptop and double-click it. That one file is enough: it offers to install Python
   if it's missing, gets the newest Singing Helper from GitHub each time (offline: the last copy; git isn't needed), and opens
   http://127.0.0.1:8000/tv.html. Allow the microphone when the browser asks. Close its window to stop.

**Using it:** arrows and Enter, or the mouse; a small wireless keyboard or presenter works from the sofa. **Full screen** (F during a song).
- **Finding a song**: just start typing on the list; only songs whose title or singer fits stay (accents, punctuation and "the" don't matter:
  "acdc", "dont stop", "beyonce deja"). Enter sings the marked one, Escape shows them all. **Surprise me** picks one: his own songs first,
  not one sung lately, and only from those found if something is typed. Code: `songMatch` in karaoke.js; tests: `karaoke`, e2e `tv-find`.
During a song Enter pauses, Escape stops, left/right move the words 50 ms (kept per song, `shiftChart` in karaoke.js).
- **Singers** (31 Dec 2026): put in names and you take turns. The title says whose turn it is, the song shows the name, and at the end the
  score goes to that singer, with the order so far (best song of each, last 12 hours) and who is next. **Next singer** skips one; a song
  stopped with Escape doesn't use up the turn; **Sing again** is the same singer. Kept in the browser on that laptop only. Not in Sing with
  Spotify. Code: `turnOver` in tv.js, `readSingers` / `ranking` in karaoke.js; tests: `karaoke`, e2e `tv-singers`.
- **Mic**: turns it on, then steps through the laptop's mics (the choice is shared with the practice page). The top line shows the mic's
  name and the note it hears. A mic pulled out comes back by itself when it's plugged in again; if the chosen one is missing
  the default is used, and it says so.
- The first song waits while the browser asks for the microphone (Enter: sing without). During a song the top line says why there's
  no score (mic off, pulled out, not allowed, or nothing heard for the first 10 s of notes).
- **Hear my mic** (Off, 20-100%): the voice through the TV, with a loudness limit. The top line gives the laptop's part of the
  delay as the browser counts it (about 20 ms in tests); the TV adds its own. For no delay at all, run the receiver into a
  powered speaker as well and leave this off.
- **Pitch bars** (gold = golden notes, green once sung right; dots: the voice, white on the note, red off it), a score out of 10,000
  (golden notes count double; any octave counts; rap notes `R` / golden rap `G` count for being heard on time; freestyle
  `F` isn't scored) and **Level** Easy/Normal/Hard = within 1.5 / 0.75 / 0.5 semitones. Best score per song kept in the browser,
  and in the practice page's **Back up my progress**.
- **Mic delay** (default 120 ms) lines the pitch up with the song. After a song the page works out how late the pitch really came and offers
  that delay when it's clearly off ("Use 330 ms from now on").
- **Melody: On/Off**: the built-in songs, carols and warm-ups have no recording; their tune is played as a soft tone.
- The TV's own singer in the mic: practice page > **Check my setup** > **Measure TV / room** sets a gate; this screen uses it too.
- **One singer only** for the score: the receiver mixes every mic into one signal. For duets turn Pitch bars off (lyrics only). Duet
  charts (P1/P2) show both singers' lines, the second in green, overlapping lines as two rows, shared words as "Both:";
  the bars and the score follow singer 1.

**His songs:** UltraStar `.txt` charts with their audio, in `Music/Singing Helper` on the laptop (subfolders are fine; `SH_SONGS_DIR`
changes it). **Add songs** copies files there, or drop files or whole song folders on the page (each folder is kept); **Songs folder** opens it; **Look again** after changing it by
hand. The audio is found by the name in the chart's `#MP3:` / `#AUDIO:` line, else the chart's own name, else the only audio
file beside it. Only songs he owns. `tools/server.py` serves the folder (with Range) and takes files only from its own page, on
this computer only; it never deletes one.

Charts are read and can be written back exactly (`karaoke.js`: `readUltraStar` / `writeUltraStar`, `chartToUltraStar`); mid-song
tempo changes (`B beat bpm`) are kept and followed. A sung line stays up 1 s after its last word; a song with audio waits Mic
delay + 0.3 s after its end before the score, so the last note counts.

**Audio files without a chart** (say, karaoke versions he bought, without the original singer) are on the list too, by the file's name
(`Artist - Title.mp3`): big timed words from an `.lrc` file of the same name beside it, else looked up on LRCLIB by name and length
(more than 10 s longer or shorter than the known recording: none, they'd be at the wrong time). No bars or score. A chart's own folder
doesn't list its extra audio (vocals-only, instrumental). Test: e2e `laptop-audio`.

**Make pitch bars** (1 Jan 2027; button above the list, shown when a song has none; also offered after singing one): the laptop
works out the notes of his own songs itself and writes a chart beside each (`Artist - Title.txt`, never over an existing file), so they
get bars and a score. One song at a time in the background at low priority, the last sung ones first, while the karaoke goes on; a line says
how far it is, **Stop** ends it. A few minutes a song (about as long as the song itself on a 2-core computer without a graphics card).
It works on recordings with the singer in them: a karaoke version has no voice to follow, and says "no singing found" (not tried again).
The first time it asks to download its parts (Demucs, CREPE, torch and an ffmpeg, so M4A works too): about 400 MB, 1.5 GB on the disk, into
`%LOCALAPPDATA%\SingingHelper\notes` and nowhere else; deleting that folder undoes it. A chart made while offline has no words; they're
looked up when it's sung. Words he had moved with left / right go into the chart at those times; the notes come from the sound, so they are on time by themselves. Code: `tools/song_notes.py` (queue and setup), `/api/songs/notes` in `tools/server.py`, "pitch bars for his own songs" in `tv.js`.
Lyric lines no note was found for still show, on freestyle notes (`F`, not scored).
Tests: `song_notes`, e2e `laptop-notes` (chart maker faked), and for real `tests/real-laptop-notes.py` (workflow "laptop-notes", on Windows with
Python 3.13 and 3.14; not with Python from the Microsoft Store).

**Karaoke videos** (`.mp4`, `.m4v`, or `.webm` with a picture) fill the screen; the words are in the picture, so none are looked up, and there's
no score. With an `.lrc` of the same name beside it, those words show over the picture. A chart's own background video (its `#VIDEO:`, or the chart's name) isn't shown or listed; a chart whose `#MP3:` is a video plays its sound. Test: e2e `laptop-video`.

**Sing with Spotify** (button on the song list; or open the karaoke screen from the practice page while Spotify plays): the screen
follows whatever Spotify plays, on this laptop or another of his devices, from song to song: its timed words (LRCLIB) big, with the
wipe. When the practice page has a chart for that song (loaded, or made with "Make notes from this song"), also the bars and a score;
the score is shown for a few seconds when the next song starts, and the best is kept. Enter pauses Spotify (Premium), left/right move
the words (kept per song; a new song starts with the last one's shift, because Spotify's own lateness is much the same each time).
The original singer is still in the song: Spotify has no instrumental-only sound. Connect Spotify once on the practice page **on the
laptop** (same Client ID, same Redirect URI as on the PC). Tested with a made-up Spotify only. Code: "Sing with Spotify" in `tv.js`; test:
e2e `tv-spotify`.

### Shipping the signed phone app
`tools/ship-signed.sh` (with `BT`, `ANDROID_JAR` and `SH_KEYSTORE` set) checks that the key is the one the installed app was signed
with, runs the full suite, builds the app in a temporary copy, checks certificate, version, package and that every file the
page loads is inside, and only then changes `dist/`. `SHIP_DRY=1` rehearses it with any key (test: `ship`). Before the
result goes to main, push it to the branch `claude-emulator`: GitHub Actions ("emulator") installs it over the previous
app on Android 11 and 15, opens it and starts the mic (`tests/android/emulator.sh`). `tests/e2e/upgrade.cjs` goes from the
last shipped app to today's files on the same storage.

**30 Dec 2026**: Start mic pressed before the USB receiver was plugged in: the page changes over to it when it turns up (it
showed as chosen while the phone's own mic was heard).
Phone and PC page (test: `review20`): a run is in Progress as soon as he leaves the app or page (it was lost when Android or the
app's own update ended it); the same Spotify song from the start again is a run of its own; an exercise picked during Find my
range stops the range finder; lyrics are looked up once more when LRCLIB is down; one failed seek doesn't end Loop line; Start
clock works after the Spotify login expired.

## Test it

- Detector accuracy/latency benchmark (Node only, no browser):
  ```
  node tests/bench.cjs
  ```
  Expected: 99.8–100% of frames within 25 cents and no octave errors for clean, vibrato, breathy, weak fundamental, loud 2nd harmonic and rough voices, and real octave leaps (also breathy / weak-fundamental / loud-2nd-harmonic); new notes lock in ~8–11 ms median, 16–19 ms worst case.
- Real singers (40 solo recordings with hand-checked pitch, the Vocadito dataset, CC BY 4.0, 58 MB from
  https://zenodo.org/records/5578807, unzip anywhere): `VOCADITO=path/to/vocadito node tests/real-voice.cjs`
  (skipped when the data isn't there). 19 Nov 2026: the readout is within 50 cents 97.7% of the time it shows a pitch
  (96.2% before octave continuity, 97.4% before the YIN threshold went 0.15 -> 0.1), 1.1% octave/twelfth errors (was 2.5%; still concentrated in a few voices, the worst
  10-11%; with "fold" on, the default, octave errors don't count against you), 2.9% of sung frames shown as no pitch, and a pitch
  shown in 7.6% of breaths/silences (was 11% before the detector stopped showing readings with no clear dip, maxD 0.25).
  Most of those are the fuzzy edges of a note's label: more than 120 ms away from any singing it's 1.2%.
  The synthetic benchmark above is much kinder than real voices; this is the one to watch when changing the detector.
- Karaoke scores on real singers: `VOCADITO=<folder> node tests/real-score.mjs` (the 40 Vocadito voices through the detector and
  the karaoke Scorer, against their own notes). 26 Dec 2026, Normal: median 8,886 points (lowest 7,585); a semitone off 3,493;
  100 ms late 6,455 and 500 ms late 2,125, so a right Mic delay matters; the delay finder was within 10 ms for all 40.
- The page and `tools/make_chart.py` put lyrics on notes by the same rules: `node tests/chart-parity.mjs` runs both on the same input and compares every chart line (in run-all when numpy is installed).
- Rap or singing (chart maker): `python tests/real-rap.py` (optional; `RAP=<folder outside the repo>`).
- Live song pitch on real songs: `python tests/real-song.py`, then `node tests/melody-songs.mjs` (optional; `SONGS=<folder outside the repo>`).
- The chart maker with the real Demucs and CREPE: `VOCADITO=<folder> python tests/real-chart.py` (optional, about 3 minutes a singer; needs `tools/requirements.txt`). 26 Dec 2026, singers 1, 5, 9, 13: right note 82% of the sung time from the voice alone and 81% mixed with a band and separated; 73% of the listener's notes found (start within 0.1 s, right pitch), 87-88% of the chart's notes real; under 0.1 s of notes where only the band plays. Singer 13 is the weak one (57%).
- Live song pitch on real singers: `node tests/melody-real.mjs` (Vocadito voices over a synthetic band in the singer's key,
  ~5 min; `MELODY_REAL=1` adds it to run-all). 18 Nov 2026: the right note 76% of the time while they sing (synthetic
  voices: 85-100%), and while the singer rests it shows the band's pitch almost all the time (99.6%): Live song pitch has
  no way yet to tell that nobody is singing.
- Everything at once (unit tests, benchmark, browser tests; pass/fail per check, exit code 1 on failure):
  ```
  node tests/run-all.cjs
  ```
- Unit tests for lyrics/chart parsing and the LRCLIB lookup (Node only): `node tests/unit.mjs`
- Live song pitch on synthetic song mixes, offline (Node only, ~1 min): `node tests/melody.mjs` (`--verbose` for details)
- Chart maker and its server, with Demucs/CREPE faked (Python + numpy only): `python tools/test_make_chart.py`, `python tools/test_server.py` (run-all runs them when numpy is installed)
- Browser tests in `tests/e2e/` (Node + the `playwright` package with Chromium, fake mic). Each one serves the app itself, so no web server is needed; works on Windows too. See `tests/e2e/README.md`.
  ```
  node tests/e2e/karaoke.cjs
  ```
  Tests: `calibration-tuner-pwa`, `exercise`, `karaoke`, `key-history-clock`, `live-ahead`, `live-busy-mix` (voice over chords, bass and drums), `live-song-pitch`, `make-notes` (needs `tools/server.py` running on port 8124), `phone`, `settings-mic`, `spotify-lyrics`, `spotify-robust` (Spotify gaps, expired token, slow lyrics, loop seek lag, rate limits), `lyrics-live` (real LRCLIB, needs internet; run-all runs it with `LIVE=1`), `sync-loop-summary`, `vibrato-summary`, `bad-storage` (damaged saved data, a failed mic start, the mic unplugged during calibration), `chart-edge-cases` (a chart without lyrics, score reset, dropdown focus). Screenshots go to `tests/out/`.

## How latency is kept low

- Mic opened with echo cancellation, noise suppression and auto-gain **off** (each adds buffering).
- `AudioContext({latencyHint: 0})` and an AudioWorklet (`pitch-worklet.js`) that runs YIN on the audio thread every 128 samples (~2.7–2.9 ms).
- YIN scans lags only until the first confident dip (~10% of one core).
- Adaptive window: once a pitch is known, YIN integrates over ~1.2 periods of the current note, so a new note fills the window sooner.
- A gentle 2.5 kHz low-pass before analysis stops breathy singing jumping octaves (breathy went from 54% to 99.8% correct).
- Octave continuity: if a reading is suddenly an octave away from the last one and YIN also has a good dip at the old
  period (below 0.4, or for an octave up clearly deeper), it keeps the old octave, for at most 150 ms, so a real leap
  is always followed (synthetic leaps: no delay at all). Real singers' octave errors 2.5% -> 1.2%.
- Total felt latency is the detector time plus mic/OS input (~10 ms on most machines) plus one screen frame.

## Files

| File | What it is |
|---|---|
| `index.html` | The page and UI |
| `app.js` | Main app: pitch display, karaoke, Spotify sync smoothing, charts, practice tools, summary/history |
| `pitch-worklet.js` | YIN pitch detector running in an AudioWorklet |
| `spotify.js` | Spotify PKCE login, now-playing, seek |
| `lyrics.js` | LRCLIB synced lyrics, LRC and UltraStar parsing |
| `melody.js` | Live song pitch: the lead melody's pitch from the shared tab's spectrum |
| `tv.html`, `tv.js` | The karaoke screen for the TV (song list, lyrics, pitch bars, score) |
| `mic.js` | The laptop's mic for the karaoke screen, Hear my mic, when each pitch was sung |
| `karaoke.js` | UltraStar read/write, karaoke scoring, lyric line on screen |
| `Start Karaoke on TV.bat` | The laptop's one-file start (Python needed, git not) |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Offline/installable app (network-first cache) |
| `examples/` | Exercise charts: scale warm-up, arpeggios, sustain, echo, and the carols and songs (`carol-*.txt`, `song-*.txt`, made by `tools/make-carols.cjs`) |
| `tools/song_notes.py` | "Make pitch bars" on the karaoke screen: queue in the background, one-time setup of its packages |
| `tools/make_chart.py`, `tools/server.py`, `tools/requirements.txt` | Chart generator and local server with POST `/api/chart` (listens on 127.0.0.1 only) |
| `tests/run-all.cjs`, `tests/unit.mjs`, `tests/bench.cjs`, `tests/e2e/` | Test runner, unit tests, benchmark and browser tests (with WAV fixtures) |

Data the app stores in the browser's localStorage: `chart_<trackId>`, `offset` / `offset_<trackId>`, `key_<trackId>`, `outDelay`, `history` (last 200 summaries).

## Decisions made

- **Web app, no build step, runs locally** on `http://127.0.0.1:8000/` (Spotify rejects `localhost`).
- **Speed first**: browser audio processing turned off, detector on the audio thread with an adaptive window.
- **Spotify via the user's own developer app and PKCE**, no backend, read-only plus seek.
- **Song melody** comes from UltraStar charts (Spotify's API gives no audio and its audio-analysis endpoint is closed to new apps), from charts generated from audio files Braeden owns, or from live tab-audio pitch (harmonic-sum salience; plain YIN failed on full mixes).
- **Lyrics** from LRCLIB (free, no key).
- **Small Spotify position corrections are blended in gradually (20% when under 500 ms)**; real seeks snap.
- Code lives only in this folder and the project's shared files; there's no GitHub repo yet. Braeden was told that if he creates an empty repo, the code can be moved there.
- On 24 Oct Braeden asked for his autonomous projects to work on this when there are credits; on 17 Nov he asked for it to be handed to his Claude autopilot (runs every 5 hours) in this folder.

## What Braeden has said he wants / doesn't want

- Wants the fastest possible pitch readout; the lag in other apps is "very annoying".
- Wants the playing song's sung pitch shown a few seconds ahead, with lyrics, karaoke-style.
- Start with Spotify.
- Asked for continuous improvement (24 Oct) and now autopilot improvement every 5 hours.
- Keep documentation factual: only what's in the project and the chats, nothing invented.

## Next steps (most valuable first)

1. **Try it for real**: real voice, real Spotify account, a real song (double-click `Start Singing Helper.bat`). Note what feels off and fix that first. Braeden was asked to report this and hasn't yet.
2. **Verify the lyrics flow with real Spotify** (live LRCLIB checked 18 Nov with mocked Spotify; see `tests/e2e/lyrics-live.cjs`).
3. **Try `tools/make_chart.py` on a real song he owns** (it works on real singers over a made-up band, see Tests: `real-chart.py`), and tune backing-vocal rejection.
4. ~~Make the browser tests run on Windows~~ (done 18 Nov: portable paths, built-in server, pass/fail checks, `tests/run-all.cjs`).
5. **Live song pitch on real songs**: check it with a real Spotify tab; next ideas are a voicing check (hide it in instrumental parts; a simple "clearly stronger than any other note" check was tried on 18 Nov and dropped too much of the voice on synthetic mixes, so it needs real recordings to tune) and help for voices much quieter than the band.
6. **Desktop/mobile wrapper for lower input latency** (native audio APIs on iOS/macOS beat browsers by several ms).
7. **Move the code to a GitHub repo** once Braeden creates one.

## Rules

From Braeden's handoff request:

- **No paid services** and **no new accounts** to sign up for. (The existing setup already relies on his own Spotify developer app, and Spotify requires Premium for dev-mode apps; the optional usdb.animux.de chart library needs a free account. Don't add more.)
- **Never record anyone but Braeden.** The mic is only for his own voice; tab audio is only analysed live for pitch, not saved.

From how the project was built:

- Only make charts from audio files he owns.
- Keep everything local (`127.0.0.1`), no backend, no secrets in code.
- Keep the README factual; don't invent features or results.

## Changes by the autopilot

- **31 Dec 2026, night (karaoke: finding songs, taking turns; tests `karaoke`, e2e `tv-find`, `tv-singers`)**: Singers (above); typing on the song list finds a song; Surprise me. F on
  the list is now a letter like any other (full screen there: its button). Karaoke videos (test e2e `laptop-video`). Fixed: a readme or plain
  lyrics `.txt` beside a song took that song off the list (now only a `.txt` with a chart's tags counts; test `songs`); with no words, the
  progress bar was full from the start and left/right claimed to move them.
- **31 Dec 2026, evening (karaoke: review and Sing with Spotify; tests `mic`, `songs`, `update`, `karaoke`, e2e `laptop-first`, `laptop-audio`, `tv-spotify`)**: "Sing with
  Spotify" (above). Fixed: the Mic button's first press from the default mic chose the same mic again, and never got past two mics with
  the same name; dropped folders were refused, and songs whose chart is always called `notes.txt` would have replaced each other;
  a download cut off half way stopped the start file instead of running last time's copy, and a new version Windows wouldn't let
  into place (virus scanner) lost that copy; audio files without a chart weren't on the list; the first song ran on while the browser was still asking for the mic.
- **31 Dec 2026 (karaoke on a laptop; his request)**: the Fire TV app, its server, the phone's "Karaoke on TV" panel and the UDP link are
  removed (still in git history). Entries below that mention them are history. New: `mic.js`, the songs
  folder in `tools/server.py`, `Start Karaoke on TV.bat`, updates without git. Tests: `mic`, `songs`, `update`, e2e `laptop`; the workflow
  "windows" runs both start files and the whole screen on Windows.
- **30 Dec 2026 (Live song pitch uses the stereo sound; tests `melody`, e2e `live-song-pitch`, melody-songs.mjs)**: measured
  on real produced songs for the first time: 73.3% of the lead's sung time on the right note in mono. `SongMelody` (melody.js)
  turns down what lies beside the singer's place in the stereo sound, which it learns from the last 15 s (the middle at
  first): 78.5%, octave errors 3.3 -> 2.5%; one song 0.8 points worse, one (mono) unchanged, the others 3 to 11 better.
- **1 Jan 2027 (chart maker, speed; tests/real-quick.py)**: CREPE's pitch tracking is about 7 times faster on a processor (37 -> 254 frames
  a second on 2 cores) with the same numbers out (within 0.000001): its long filters are worked out as a matrix product and
  through the Fourier transform (`quicken` in make_chart.py). A minute of song: 28 s instead of 2 min 45 s.
- **1 Jan 2027 (chart maker, instrumentals; tests `make_chart`, `server`)**: an instrumental, or a karaoke version without its singer,
  now says "no singing found" when the separated voice is 25 dB or more under the song (only what the band leaves there), before the
  slow pitch tracking; it used to become 40-60 notes nobody sings. Measured on 16 instrumentals and 8 songs from ccMixter: ten of
  the instrumentals are caught; a cello, a guitar lead or voice samples still pass for a singer. None of the songs is near the limit.
- **1 Jan 2027 (chart maker, rap; tests `make_chart`, real-rap.py)**: a lyric line that's spoken or rapped gets rap notes
  (`R`): its syllables spread over the time the voice is heard, scored for being on time at any pitch. Before, such a line
  kept a few scraps of pitch with the words crammed on them (on one mixed rap song, a note for 37% of the time the voice is heard). A line counts
  as rap when under 30% of the voice in it holds a pitch. On real voices: 98 of 112 rap lines (one of the seven rappers
  half sings) and 1 of 92 sung ones. An instrumental gets none when the
  separated voice is next to nothing (two of three tried; the third left loud guitars there). It needs synced lyrics; the made-up lines of the test aren't a check of the word
  times themselves, and no real song of his with rap has been tried. "Make notes from this song" on the page doesn't do this.
- **30 Dec 2026 (chart maker, backing singers and fast notes; tests `make_chart`, real-song.py)**: on eight real songs (90 s
  each): notes charted while the lead rests 46.8 -> 29.5 s in all, because the ones off the lead's place in the stereo sound
  are left out (`drop_backing`; not when that would be over a quarter of the singing: a duet). And pieces under 90 ms are no
  longer thrown away when they follow each other (`held`: quick or gliding syllables), and a slide belongs to its note:
  right note 67.1 -> 69.7% on average, no note 22.0 -> 17.6%. Against listeners' notes (Vocadito, 11 singers it wasn't tuned on): right
  85.1 -> 87.4% of the sung time, notes found 77.4 -> 78.9%, real ones among the chart's 82.6 -> 80.7%.
- **30 Dec 2026 (chart maker, backing vocals; tests/real-chart.py)**: CREPE's sureness limit 0.45 -> 0.35: harmonies made it
  drop the lead's notes. Over a band: right note 81.1 -> 82.2% of the sung time, notes found 72.9 -> 74.5%, nothing more
  where nobody sings. On four real songs (tests/real-song.py): right note 72.9 -> 74.6%, no note 15.5 -> 12.7%.
- **30 Dec 2026 (Today's practice; tests `practice`, e2e `daily`)**: practice.js + the `daily` part of app.js run the built-in
  exercises as a routine; see "Today's practice" above.
- **30 Dec 2026 (the big letter without flicker; tests `karaoke`, `real-flicker`)**: on 13.6 minutes of real singing the
  letter showed "–" or another octave for one or two drawings 268 times in the middle of a sung note (not at big leaps:
  2 of those). `Readout` (karaoke.js) keeps the note up through a loss of up to 40 ms and shows a jump of exactly an
  octave (or 19 / 24 semitones) once it has lasted 30 ms: 66 left. Other new notes show at once, as before; scoring, the
  trace and the TV are unchanged.
- **29 Dec 2026 (TV sound in the mic / room-bleed gate; tests `karaoke`, e2e `room-bleed`)**: at the default `0.008`
  gate, living-room TV bleed of the original singer (`-15` to `-25 dB` below a voice, with 20–80 ms delay and echo)
  scored 6,000+ points with nobody singing. Check my setup now has **Measure TV / room (8 s)** and a one-tap
  **Use gate** button (`suggestGate` in karaoke.js): it measures the room level while the TV plays, compares it with
  your singing level, warns if the TV is under 5 dB quieter than your voice, and saves the gate. The mic sensitivity
  gate slider now goes up to `0.15` (was `0.05`, which clamped `-15 dB` room gates) and shows its number. On real singers
  (`tests/real-room.mjs`), TV 18 dB under him: nobody singing scores 4,361 before, 97 with the measured gate, and
  singing keeps 8,703 of 8,999. It listens for 8 s because the loudest moment of 2 s swung 11 dB with the
  part of the song it caught. A gate over `0.02` is offered only after his own voice was measured.
- **29 Dec 2026 (pitch dots between notes; tests e2e `voice-octave`, `karaoke`)**: a note held a little past its end, or
  begun a little early, is drawn by its own bar on the TV and on the page (`foldNear` in karaoke.js). Before, with no
  note due, the pitch was moved to the octave nearest the middle of the screen, so the dot could jump an octave at the
  end of a low or high note, whatever the voice. On the TV a wrong note outside the bars now stays on the screen.
- **26 Dec 2026 (chart maker, first run with the real models; tests `chart-parity`, `test_make_chart`, `test_server`,
  optional `real-chart.py`)**: a note sung again on the same pitch ("la la la") is now its own note (`split_repeats`:
  the voice dips 8 dB or more and comes back). `make_chart.py` got the lyric rules the page has had since 23 Dec: a
  pickup starts its own line, "♪" and "(Instrumental)" aren't sung, Chinese/Japanese/Korean one character per note,
  `[offset:]` read, line breaks never inside a note, titles with `:` `#` or a new line can't break the file. When it
  can't make a chart the page says why (M4A needs ffmpeg, damaged file, no internet on the first run, not enough
  memory) instead of showing a Python command.
- **23 Dec 2026 (afternoon reviews, tests in `notes.mjs`, `unit.mjs`, e2e `review18`, `review19`, `vibrato-summary`)**:
  Make notes: slow lines keep their later notes, a pickup sung up to 0.4 s early after a rest starts its line, line
  breaks never inside a note, Chinese/Japanese/Korean lyrics one character per note. Charts that aren't UTF-8 are
  read in their `#ENCODING` code page (CP1250 etc.; `decodeText` in lyrics.js, PC page and TV). LRC `[offset:]`
  no longer merges the lines before the start. Calibration handles Bluetooth lags (speakers up to 750 ms, taps up to
  700 ms) and the guide tone plays early by the measured delay; Key +/- stops at +-12; a new chart clears the loop.
  Spotify: a 429 keeps Loop line, a token refused twice logs out, Cancel on the consent page says so. Vibrato rate
  steady on short notes and on notes that drift (5.4-5.5 Hz on a 5.5 Hz test at any phase).

- **27 Nov 2026 (TV remote and address)**: the remote's play/pause media keys reach the song once per press (the TV
  app hands them to the page: `SHTV.media`), and the address the TV shows (and tells the phone) is its Wi-Fi or
  Ethernet one, never a Wi-Fi Direct (192.168.49.x) or VPN address the phone and PC can't reach (`TvFiles.pickIp`).
  Find TV on the phone alone now shows "Phone found (name): on the phone, tick Send my pitch to the TV" on the TV's
  list (it said "Phone mic connected" before any pitch came). Tests: Java TvFilesTest, e2e tv.
- **27 Nov 2026 (fixes from a code review)**: Make notes: Finish while Spotify briefly reports nothing shows the notes
  at once and clears the old offset; pitch heard after a seek elsewhere / skip back / repeat-one is no longer saved at
  the wrong time (dropped at the next poll); synced-lyric lines that are only music marks ("♪", "(Instrumental)") count
  as not sung; long held notes no longer slow note-making down. TV: the Mic delay offer appears only when the new
  delay fits clearly better and would have scored more. Tests: notes.mjs, karaoke.mjs, e2e rec-notes-edge.
- **26 Nov 2026 (TV Mic delay)**: after a song the TV measures how late the phone's pitch arrives (`estimateLag` in
  karaoke.js) and offers that Mic delay with the score it would have given. Tests: karaoke.mjs, e2e tv.
- **26 Nov 2026 (karaoke on the TV)**: first version of his TV karaoke request (see "Karaoke on the TV"): the TV page
  and Fire TV app, the phone's "Karaoke on TV" sender, UltraStar read/write, karaoke scoring. Tests: `tests/karaoke.mjs`,
  `tests/e2e/tv.cjs`, `tests/e2e/tv-phone.cjs`, Java `TvFilesTest` (+ `Assets.lanIp`). Also: `tools/build-apk.sh`
  no longer makes a new signing key when `android/singing.keystore` is missing (a new key can't update the installed
  app; `SH_NEW_KEY=1` only for a first-ever build), and takes the key from `SH_KEYSTORE=<path>`.
- **18 Nov 2026**: tests now pass/fail on their own and run on Windows (`node tests/run-all.cjs`); new unit tests for
  lyrics/chart parsing and a Spotify edge-case test. Fixed: a moment of "nothing playing" from Spotify (or an expired
  login) no longer wipes the song's score and loop; lyrics from the previous song can't replace the current song's when
  they arrive late; Loop line no longer seeks twice when Spotify reports the old position just after a seek; polling
  pauses when Spotify says "too many requests"; LRCLIB versions more than 10 s longer/shorter than the Spotify track are
  no longer used (they'd be out of sync); repeated chorus lines with word timings get their own word times; after a
  silence the "Steady needle" smoothing starts fresh on the next note; double-clicking Start mic can't open the mic twice;
  the countdown dots measure the gap from the last sung line.
- **18 Nov 2026 (later)**: Live song pitch (now in `melody.js`) followed the bass line instead of the singer whenever a
  band played (0% right on a synthetic busy mix in Chrome; 39% on average over 8 offline mixes). It now weighs each
  harmonic by how much it stands out, leans toward the top line, avoids the bass range, prefers the octave above when
  it's nearly as strong, and sticks a little to the previous note: 75–85% right in Chrome on the busy mix, ~99% on 13
  of 14 offline mixes (including 6 held out from tuning), and far less flicker. New tests: `tests/melody.mjs`,
  `tests/e2e/live-busy-mix.cjs`.
- **18 Nov 2026 (second review)**: fixes from a second code review of today's changes: a Spotify song change during an
  exercise no longer wipes its score or shifts its timing; leaving an exercise during a Spotify gap brings the song's
  chart back when Spotify does; a chart loaded during an exercise gets the song's key and offset; without Spotify, a
  chart you had loaded comes back after the exercise, and the clock button reads "Stop exercise"; picking "—" while an
  exercise loads cancels it; "Mic disconnected" isn't overwritten when paused audio resumes; Safari's "interrupted"
  audio resumes on a click. Tests: exercise, settings-mic.
- **18 Nov 2026 (layout)**: on a PC the roll grew to the height of the long settings column, so the lyrics and Loop/Summary
  buttons were below the bottom of the window (about 1,600 px down on an 800 px screen). The readout, roll and lyrics now
  fit the window and stay in place while the settings scroll, in stage view too. Test: karaoke.
- **18 Nov 2026 (readout when quiet)**: when you stop singing, the label no longer keeps the last reading ("0¢ vs E");
  it says which note to sing ("sing E") or nothing.
- **18 Nov 2026 (roll view)**: the piano roll now widens to keep your own pitch dot on screen when you're a few notes
  off the chart (it could sit above the top edge, so you couldn't see where you were).
- **18 Nov 2026 (exercises)**: an Exercise list (scale, new arpeggios chart, held notes) that starts with a 2 s count-in,
  even with Spotify on, without touching the song's saved chart/key/offset. Test: `tests/e2e/exercise.cjs`.
- **18 Nov 2026 (Live song pitch tuning)**: 12 equally weighted harmonics instead of 10 decaying ones; on the synthetic
  mix with the voice much quieter than the band, 42% -> 73% right, other mixes unchanged (~99-100%).
- **18 Nov 2026 (code review fixes)**: auto-sync now works with a key shift (it compared the singer with the shifted
  notes and usually found no match); Loop line with a speaker delay or look-ahead now gives the full 1.5 s lead-in (the
  delay was added to the seek, cutting it short); vibrato in the summary is measured on the latest pass of a looped
  note (repeats were counted together and read as "no vibrato"); a double-click on Drone can't leave a second drone
  playing; lyrics with no timed lines no longer stop the loop/guide tone; `#RELATIVE:yes` UltraStar charts load
  correctly; a song file over 200 MB gets a clear message, and the server answers bad upload sizes with 400.
- **18 Nov 2026 (offsets)**: a song without its own saved offset now starts at 0 instead of inheriting the previous
  song's offset (which put it out of sync); each song's offset still comes back with it. Test: spotify-robust.
- **18 Nov 2026 (readout)**: when you're on a different note from the song's, the label says "3 semitones low vs C"
  instead of "-300¢ vs C"; the readout only touches the page when its text changes (it ran every frame).
- **18 Nov 2026 (look-ahead)**: "Show the song N s ahead" for Live song pitch (see Features). Test: `tests/e2e/live-ahead.cjs`
  (2 s delay heard, needle compares with the note heard now, trace drawn ahead, auto-sync finds -2740 ms for an expected
  -2700 ms).
- **18 Nov 2026 (settings, mic)**: the settings panel (match any octave, steady needle, guide tone, mic gate, drone note)
  is remembered between visits; an unplugged or switched mic no longer leaves "Mic on" stuck (Start mic works again);
  when the browser pauses audio (sleep, a call) the page says so and the next click or key resumes it. Test:
  `tests/e2e/settings-mic.cjs`.
- **18 Nov 2026 (starting it)**: `Start Singing Helper.bat` starts the app and opens it in the browser. `tools/server.py`
  now runs without the chart packages (then "Make notes" stays hidden) and always serves `.js` as JavaScript.
- **18 Nov 2026 (chart maker)**: `make_chart.py` now falls back to an LRCLIB search when there's no exact match (it
  only tried the exact lookup), with the same 10 s duration rule as the app; `server.py` deletes each uploaded song and
  Demucs' separated vocals after making the chart (they stayed in the temp folder, up to 200 MB each) and refuses a
  cut-off upload instead of charting half a song. New tests: `tools/test_make_chart.py` (note cutting, syllables,
  lyrics, chart format, LRCLIB fallback) and `tools/test_server.py`. Not yet run with the real Demucs/CREPE.
- **19 Nov 2026 (evening review)**: a chart loaded while Spotify briefly reports nothing (paused a while, an ad, a
  device switch) is saved for the song still shown, not for whatever plays next; a chart loaded with nothing shown
  replaces an older saved chart of the song that then starts; paused Spotify stops the guide tone and doesn't score
  humming; clicking a calibration button twice no longer runs two measurements; Loop line on a line near 0:00 no longer
  puts the clock before the start; LRCLIB lookups time out (8-10 s) instead of hanging on "Looking up…"; Loop line keeps
  jumping back while the browser window is covered. Test: `tests/e2e/review4.cjs`.
- 20 Nov 2026: new exercise **Hear it, sing it back** (`examples/echo.txt`, `#ECHO:yes` charts): the page plays each
  note (outlined), then stays quiet while you sing it back (guide tone on or off); only the sung notes are scored.
  The summary then says how many notes you found, how fast, and which ones to work on (late, flat or sharp).
  Test: `tests/e2e/echo.cjs`, unit (ECHO parsing).
- 20 Nov 2026: **Hear two notes, sing them back** (`examples/echo-intervals.txt`): 10 rounds of two notes (thirds,
  fourths, fifths, sixths, up and down), same listen-then-sing rules. sw.js cache v3.
- 20 Nov 2026 (review): echo summary counts every note to sing that has gone by (silent ones say "not sung"), "found"
  needs 150 ms in tune (a glide through the note doesn't count), off-pitch notes say flat/sharp; the listen tone is
  played early by the calibrated output delay, stops while the page is hidden, and the readout has no target while
  you listen.
- 20 Nov 2026: the Key you set during an exercise is remembered for all exercises (songs keep their own key).
- 20 Nov 2026: **phone app** (his request): `android/` (WebView app, mic, self-updating from GitHub like Wellness),
  `tools/build-apk.sh`, `dist/SingingHelper.apk`, "Turn on app updates.bat" + tools/publish.*. In the app the page
  hides the tab-audio features and shows App updates. Tests: tests/e2e/app-mode.cjs (fake Android bridge),
  tests/java.cjs (Assets: paths, MIME, version.json, which pages stay in the app). Not yet tried on the real phone.

