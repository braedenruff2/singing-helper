// tools/ship-signed.sh (signs and checks both apps before dist/ changes): a rehearsal with a throwaway key passes and
// leaves dist/ alone; without the rehearsal flag another key is refused before anything is built.
// Needs an Android build-tools folder (BT) and ANDROID_JAR; skipped without them (GitHub's runner has no BT set).
const { spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
if (!process.env.BT || !process.env.ANDROID_JAR || spawnSync('bash', ['-c', 'command -v keytool unzip zip']).status !== 0) { console.log('ship: skipped (no BT / ANDROID_JAR)'); process.exit(0); }
let fails = 0;
const check = (l, ok, d) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${l}${ok || !d ? '' : '  (' + d + ')'}`); if (!ok) fails++; };
const hash = () => ['SingingHelper.apk', 'SingingHelperTV.apk', 'version.json', 'tv-version.json', 'version.txt'].map((f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'dist', f))).digest('hex')).join();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship-')), ks = path.join(dir, 'k.keystore'), before = hash();
spawnSync('keytool', ['-genkeypair', '-keystore', ks, '-storepass', 'singinghelper', '-keypass', 'singinghelper', '-alias', 'sing', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10', '-dname', 'CN=Test']);
const ship = (env) => { const r = spawnSync('bash', ['tools/ship-signed.sh'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, SH_KEYSTORE: ks, ...env } }); return { code: r.status, out: r.stdout + r.stderr }; };
const wrong = ship({});
check('another key is refused at once', wrong.code === 1 && /NOT SHIPPED: this isn't the apps' key/.test(wrong.out), wrong.out.slice(-300));
fs.writeFileSync(path.join(dir, 'bad'), 'not a key');
const bad = ship({ SH_KEYSTORE: path.join(dir, 'bad') });
check('a damaged key is refused', bad.code === 1 && /can't be read/.test(bad.out), bad.out.slice(-300));
const dry = ship({ SHIP_DRY: '1' });
check('rehearsal: both apps build and pass every check', dry.code === 0 && /ok SingingHelper: /.test(dry.out) && /ok SingingHelperTV: /.test(dry.out) && /rehearsal passed/.test(dry.out), dry.out.slice(-600));
check('dist/ untouched by all three', hash() === before);
fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `ship: ${fails} FAILED` : 'ship: passed');
process.exitCode = fails ? 1 : 0;
