// Compiles and runs the phone and TV apps' plain-Java tests (Assets.java, TvFiles.java) on the JVM. Skipped without javac.
const { spawnSync } = require('child_process');
const path = require('path'); const fs = require('fs'); const os = require('os');
const root = path.join(__dirname, '..');
if (spawnSync('javac', ['-version'], { stdio: 'ignore' }).status !== 0) { console.log('java: skipped (no javac)'); process.exit(0); }
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'shjava-'));
const src = [path.join(root, 'android/src/app/singinghelper/Assets.java'), path.join(__dirname, 'java/AssetsTest.java'),
  path.join(root, 'android-tv/src/app/singinghelper/TvFiles.java'), path.join(__dirname, 'java/TvFilesTest.java')]; // + the TV app's
let r = spawnSync('javac', ['-encoding', 'UTF-8', '-d', out, ...src], { encoding: 'utf8' });
if (r.status !== 0) { console.log(r.stdout + r.stderr); console.log('java: compile FAILED'); process.exit(1); }
let bad = 0;
for (const cls of ['AssetsTest', 'TvFilesTest']) {
  r = spawnSync('java', ['-cp', out, 'app.singinghelper.' + cls], { encoding: 'utf8' });
  process.stdout.write((r.stdout || '') + (r.stderr || '').split('\n').filter((l) => !/Picked up/.test(l)).join('\n'));
  if (r.status !== 0) bad++;
}
// The whole phone and TV apps compiled against the Android API (as tools/build-apk.sh / build-tv-apk.sh do, without
// aapt2: a small R class is made from the res folders), so a typo or a wrong API in the Activity code fails here and not
// only at the next APK build. Needs ANDROID_JAR (platforms/android-35/android.jar); skipped without it.
const jar = process.env.ANDROID_JAR;
if (!jar || !fs.existsSync(jar)) console.log('android compile: skipped (set ANDROID_JAR to platforms/android-35/android.jar)');
else {
  const rStub = (res) => {
    const types = {};
    for (const d of fs.existsSync(res) ? fs.readdirSync(res) : []) {
      const type = d.split('-')[0];
      for (const f of fs.readdirSync(path.join(res, d))) {
        if (type === 'values') {
          for (const m of fs.readFileSync(path.join(res, d, f), 'utf8').matchAll(/<(color|string|style|dimen|bool|integer)\s+name="([^"]+)"/g)) (types[m[1]] ||= new Set()).add(m[2].replace(/\./g, '_'));
        } else (types[type] ||= new Set()).add(f.replace(/\..*$/, ''));
      }
    }
    let id = 0x7f010000;
    return 'package app.singinghelper;\npublic final class R {\n' + Object.entries(types).map(([t, names]) =>
      `  public static final class ${t} {\n${[...names].map((n) => `    public static final int ${n} = ${id++};\n`).join('')}  }\n`).join('') + '}\n';
  };
  const javaFiles = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.java')).map((f) => path.join(dir, String(f)));
  for (const [name, app, extra] of [['phone', 'android', []], ['TV', 'android-tv', [path.join(root, 'android/src/app/singinghelper/Assets.java')]]]) {
    const gen = fs.mkdtempSync(path.join(os.tmpdir(), 'shR-'));
    fs.writeFileSync(path.join(gen, 'R.java'), rStub(path.join(root, app, 'res')));
    const cls = fs.mkdtempSync(path.join(os.tmpdir(), 'shapp-'));
    r = spawnSync('javac', ['-nowarn', '-Xlint:-options', '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-cp', jar, '-d', cls,
      ...javaFiles(path.join(root, app, 'src')), ...extra, path.join(gen, 'R.java')], { encoding: 'utf8' });
    const errs = (r.stdout + r.stderr).split('\n').filter((l) => l && !/^(Picked up|Note:)/.test(l));
    if (r.status !== 0) { console.log(errs.join('\n')); console.log(`FAIL ${name} app compiles against android.jar`); bad++; }
    else console.log(`ok   ${name} app compiles against android.jar`);
  }
}
process.exit(bad ? 1 : 0);
