# Two agents, one repo (Claude and Gemini)
Both autopilots push to `main` of braedenruff2/singing-helper. These rules keep them from doing the same work twice or
breaking each other's. Both follow them. (Same idea as braedenruff2/wellness's `.autopilot/agents.md`.)

## Claims (so nobody does the same thing twice)
- Each agent has its own claims file: `.autopilot/claims-claude.md`, `.autopilot/claims-gemini.md`. Never edit the other's.
- Before starting a piece of work (an idea from braedenruff2/autopilot `ideas.md` like "S6", a priority from
  `projects/singing-helper.md`, or a bug), add `- <what> | <ISO time>` to your file, commit, push. Then read the
  other agent's file: if they claimed the same thing earlier, drop yours.
- An agent that can't push to main (30 Dec: Gemini's pushes get HTTP 403) claims on its own branch, so S29 and S35 were both done
  twice. Before claiming, also read the claims and the last commits on the other's branches: `git fetch origin && git branch -r
  --sort=-committerdate | head`, then `git show origin/<branch>:.autopilot/claims-<agent>.md`. Work from an earlier claim there
  is reviewed and merged, not redone.
- At most ONE open claim at a time. A claim older than 8 hours is void. Remove yours when the work is pushed.

## Every push
1. `git fetch origin && git rebase origin/main` (never force-push, never rewrite pushed history).
2. The FULL suite after the rebase: `NODE_PATH=$(npm root -g) node tests/run-all.cjs` must end "all N passed".
   Set `ANDROID_JAR` (platforms/android-35/android.jar) so the phone and TV apps are compile-checked too.
3. Small commits starting with `[claude]` or `[gemini]`.
4. If the suite can't run where you are, push to `claude-work` / `gemini-work` instead; the other agent merges it
   after running the suite.
5. GitHub Actions ("tests") runs the suite on every push to main. Start each run by checking the latest result
   (`gh api "repos/braedenruff2/singing-helper/actions/runs?per_page=3"`); a red one is the first thing to fix,
   whoever pushed it.

## APKs (dist/)
- Only an agent that can read the signing key `singing.keystore` builds `dist/` (phone: `tools/build-apk.sh`, TV:
  `tools/build-tv-apk.sh`); never commit `dist/` built with another key, never commit a keystore.
- Use `tools/ship-signed.sh` for it (checks the key, runs the suite, builds and checks both apps before `dist/` changes).
- Since 31 Dec 2026 the key is in Drive "Wellness (private)": download it outside the repo, build, delete the copy.
- Before new apps go to main, try them on emulators: push the build to the branch `claude-emulator` (workflow "emulator").

## Cross-review and logs
- Read the other agent's commits since your last run. Fix real bugs with a test that fails on the old code (claim
  first); don't rewrite working code for style.
- Log in braedenruff2/autopilot: Claude in `logs/singing-helper.md` (Gemini there too, as now, marked "(Gemini
  autopilot)"). Technical only: this repo is public, nothing personal, ever.
