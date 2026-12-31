// A PC and a phone for the TV app on an emulator (tests/android/emulator.sh runs it): adds a song through the TV's
// real address page, sings it as the phone would (UDP), and reads the best score back.
//   node tv-song.mjs add <code>          upload a 20 s chart (one long A3 melody) and its sound
//   node tv-song.mjs sing <seconds>      the phone: hello, then A3 50 times a second; says what the TV answered
//   node tv-song.mjs score <code>        the best scores the TV has kept
// The emulator's ports must be forwarded: adb forward tcp:47322 tcp:47322; adb emu redir add udp:47321:47321
import http from 'node:http';
import dgram from 'node:dgram';
const [what, arg] = process.argv.slice(2);
const HOST = '10.0.2.15:47322'; // the emulator's own address: the TV only answers by its address
const ask = (method, path, body) => new Promise((ok, no) => {
  const r = http.request({ host: '127.0.0.1', port: 47322, method, path, timeout: 15000, headers: { Host: HOST, ...(body ? { 'Content-Length': body.length } : {}) } }, (a) => {
    const b = []; a.on('data', (x) => b.push(x)); a.on('end', () => ok({ status: a.statusCode, text: Buffer.concat(b).toString() }));
  });
  r.on('error', no); r.on('timeout', () => r.destroy(new Error('no answer in 15 s'))); r.end(body);
});
const RATE = 16000, SECONDS = 20;
function wav() { // a quiet 220 Hz tone
  const n = RATE * SECONDS, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * 220 * i) / RATE)), 44 + i * 2);
  return b;
}
function chart() { // 50 ms beats, from 1 s to 17 s, all A3 (UltraStar pitch 0 = C4)
  let t = '#TITLE:Aa Emulator song\n#ARTIST:Test\n#MP3:Emulator song.wav\n#BPM:300\n#GAP:1000\n';
  for (let i = 0; i < 26; i++) { t += `: ${i * 12} 10 -3 la${i % 6 === 5 ? '' : ' '}\n`; if (i % 6 === 5) t += `- ${i * 12 + 11}\n`; }
  return Buffer.from(t + 'E\n');
}
if (what === 'add') {
  const page = await ask('GET', '/'); if (page.status !== 200 || !/code/i.test(page.text)) throw new Error('address page: ' + page.status);
  const wrong = await ask('GET', '/files?code=' + (arg === '9999' ? '0000' : '9999')); if (wrong.status !== 403) throw new Error('a wrong code was let in: ' + wrong.status);
  for (const [name, body] of [['Emulator song.wav', wav()], ['Emulator song.txt', chart()]]) {
    const r = await ask('PUT', `/upload?code=${arg}&name=${encodeURIComponent(name)}`, body);
    if (r.status !== 200) throw new Error(`${name}: ${r.status} ${r.text}`);
  }
  console.log((await ask('GET', '/files?code=' + arg)).text);
} else if (what === 'sing') {
  const s = dgram.createSocket('udp4'), t0 = Date.now(); let answers = 0, first = '', seq = 0;
  s.on('message', (m) => { answers++; first = first || m.toString(); });
  const send = (o) => s.send(JSON.stringify({ v: 1, ...o }), 47321, '127.0.0.1');
  send({ type: 'hello', name: 'Emulator phone' });
  const timer = setInterval(() => send({ type: 'pitch', seq: ++seq, hz: 220, conf: 0.95, ms: Date.now() - t0 }), 20);
  setTimeout(() => { clearInterval(timer); console.log(`sent ${seq}, the TV answered ${answers} times, first: ${first}`); s.close(); process.exit(answers ? 0 : 1); }, +arg * 1000);
} else if (what === 'score') {
  const r = await ask('GET', '/progress?code=' + arg); if (r.status !== 200) throw new Error('progress: ' + r.status + ' ' + r.text);
  const best = Object.entries(JSON.parse(r.text)).filter(([k]) => k.startsWith('best_'));
  console.log(JSON.stringify(best)); process.exit(best.some(([, v]) => v >= 5000) ? 0 : 1);
}
