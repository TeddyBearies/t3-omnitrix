// Puts real tabs to sleep. It needs its own run: Chrome for Testing crashes if a tab with a debugger attached is
// discarded, and the test driver attaches one to every tab. So this launches Chrome with nothing attached, adds a few
// lines to a copy of the extension that do the steps, and has them report back over HTTP.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../../tools/chrome.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'chromastone-sleep-'));
const extension = join(work, 'extension');
for (const part of ['manifest.json', 'src', 'icons']) cpSync(join(ROOT, part), join(extension, part), { recursive: true });

appendFileSync(
  join(extension, 'src', 'background.js'),
  `
const report = (what) => fetch('http://report.test/?' + encodeURIComponent(JSON.stringify(what)), { mode: 'no-cors' });
setTimeout(async () => {
  try {
    const made = [];
    for (const p of ['a', 'b', 'c', 'd']) made.push((await chrome.tabs.create({ url: 'http://site.example.com/' + p, active: false })).id);
    const mine = async () => (await chrome.tabs.query({})).filter((t) => made.includes(t.id));
    for (let i = 0; i < 40 && (await mine()).some((t) => t.status !== 'complete'); i++) await new Promise((r) => setTimeout(r, 500));
    const group = await chrome.tabs.group({ tabIds: made });
    const slept = await sleepIdleTabs(Date.now() + 2 * 3600e3);
    await new Promise((r) => setTimeout(r, 1000));
    const after = (await mine()).map((t) => ({ asleep: t.discarded, grouped: t.groupId === group }));
    await chrome.tabs.ungroup(made);
    await report({ slept, after, ungrouped: (await mine()).filter((t) => t.groupId === -1).length });
  } catch (e) {
    await report({ error: String(e) });
  }
}, 1000);
`,
);

let answer;
const answered = new Promise((done) => (answer = done));
const server = http.createServer((q, r) => {
  if (q.headers.host.startsWith('report.test')) answer(JSON.parse(decodeURIComponent(q.url.slice(2))));
  r.writeHead(200, { 'content-type': 'text/html' });
  r.end('<title>page</title>x');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const chrome = spawn(
  findChrome(),
  ['--headless=new', `--user-data-dir=${join(work, 'profile')}`, `--load-extension=${extension}`, `--disable-extensions-except=${extension}`, `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`, '--no-first-run', '--no-default-browser-check', 'about:blank'],
  { stdio: 'ignore' },
);
chrome.on('exit', (code, signal) => answer({ error: `Chrome stopped (${signal || code})` }));
const late = setTimeout(() => answer({ error: 'no report within 40s' }), 40000);

const report = await answered;
clearTimeout(late);
chrome.removeAllListeners('exit');
const gone = new Promise((done) => chrome.once('exit', done));
if (chrome.kill()) await gone;
server.close();
rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

assert.deepEqual(report, { slept: 4, after: Array(4).fill({ asleep: true, grouped: true }), ungrouped: 4 });
console.log('  ✔ S   real tabs go to sleep, stay in their group, and can still be moved\n');
process.exit(0);
