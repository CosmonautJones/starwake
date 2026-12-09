// Automated playtest: boots the game in a real (headless) browser, lets the autopilot fly,
// watches the race through window.__starwake, takes screenshots at key moments and writes a
// report. The code checks catch crashes, stuck ships and races that never finish; the
// screenshots are for a reviewer (you, or an agent using .claude/skills/playtest-review).
//
// Run:
//   npm run playtest                          title + one race + one battle
//   npm run playtest -- --all                 every course and every arena
//   npm run playtest -- race:veil battle:glacier --laps=2 --timescale=4
//   npm run playtest -- --headed              watch it fly in a visible window
//   npm run playtest -- --url=http://localhost:8080   use a server that's already running
//
// Options: --laps=N (default 1)  --timescale=N (default 6)  --quality=low|medium|high (default medium)
//          --battle-time=SECONDS (default 90)  --out=DIR (default playtest-report)  --timeout=SECONDS per scenario (default 240)
//          --device=desktop|phone|tablet (phone = iPhone sideways in Safari, with touch controls)
//          --chrome=PATH (or env PLAYTEST_CHROME) to use an installed Chrome/Chromium
//
// Needs Playwright once: npm install && npx playwright install chromium
// Exit code: 0 when nothing FAILed (warnings are fine), 1 otherwise.

import { spawn } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// ------------------------------------------------------------ args
const args = process.argv.slice(2);
const opt = (name, def) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
};
const flag = (name) => args.includes(`--${name}`);
const LAPS = Number(opt('laps', 1));
const TIMESCALE = Number(opt('timescale', 6));
const QUALITY = opt('quality', 'medium');
const BATTLE_TIME = Number(opt('battle-time', 90));
const OUT = path.resolve(ROOT, opt('out', 'playtest-report'));
const TIMEOUT = Number(opt('timeout', 240)) * 1000;
const HEADED = flag('headed');
const EXTERNAL_URL = opt('url', null);
// --device=phone: an iPhone held sideways in Safari with its toolbars showing (touch, coarse pointer).
const DEVICES = {
  desktop: { viewport: { width: 1280, height: 720 } },
  phone: { viewport: { width: 740, height: 300 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  tablet: { viewport: { width: 1180, height: 760 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const DEVICE = opt('device', 'desktop');
if (!DEVICES[DEVICE]) { console.error(`Unknown --device=${DEVICE} (desktop, phone, tablet)`); process.exit(2); }

const COURSE_IDS = ['corona', 'shatter', 'veil', 'braid', 'forks'];
const ARENA_IDS = ['driftyard', 'glacier'];
let scenarios = args.filter((a) => !a.startsWith('--'));
if (flag('all')) scenarios = ['title', ...COURSE_IDS.map((c) => `race:${c}`), ...ARENA_IDS.map((a) => `battle:${a}`)];
if (!scenarios.length) scenarios = ['title', 'race:corona', 'battle:driftyard'];

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm install && npx playwright install chromium');
  process.exit(2);
}

// ------------------------------------------------------------ server
function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

async function startServer() {
  if (EXTERNAL_URL) return { url: EXTERNAL_URL.replace(/\/$/, ''), stop: () => {} };
  const port = await freePort();
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1' };
  delete env.RELAY_ONLY; // the game files must be served
  const proc = spawn(process.execPath, ['server/server.mjs'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode != null) throw new Error(`Server exited early:\n${log}`);
    try { const r = await fetch(`${url}/healthz`); if (r.ok) return { url, stop: () => proc.kill() }; } catch { /* not up yet */ }
    await sleep(100);
  }
  proc.kill();
  throw new Error(`Server did not start on ${url}:\n${log}`);
}

// ------------------------------------------------------------ helpers
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const round = (x, d = 2) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);

/** Settings every scenario starts from: quiet, no pointer lock, short races. */
function seededSettings(extra = {}) {
  return {
    playerName: 'Playtest', masterVol: 0, sfxVol: 0, musicVol: 0,
    quality: QUALITY, showFps: false, lockMouse: false, ghost: false,
    laps: LAPS, aiCount: 5, difficulty: 'normal', hazards: 0.6,
    battleBots: 5, battleTeams: false, battleTarget: 10, battleTime: BATTLE_TIME,
    ...extra,
  };
}

class Scenario {
  constructor(name) {
    this.name = name;
    this.checks = []; // { level: 'pass'|'warn'|'fail', text }
    this.shots = []; // { label, file }
    this.errors = [];
    this.timeline = [];
    this.stats = {};
  }
  pass(text) { this.checks.push({ level: 'pass', text }); }
  warn(text) { this.checks.push({ level: 'warn', text }); }
  fail(text) { this.checks.push({ level: 'fail', text }); }
  get verdict() {
    if (this.checks.some((c) => c.level === 'fail')) return 'FAIL';
    if (this.checks.some((c) => c.level === 'warn')) return 'WARN';
    return 'PASS';
  }
}

async function openPage(browser, baseUrl, query, settings, sc) {
  const context = await browser.newContext(DEVICES[DEVICE]);
  await context.addInitScript((s) => {
    try { localStorage.setItem('starwake.settings.v1', JSON.stringify(s)); } catch { /* ignore */ }
  }, settings);
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') sc.errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => sc.errors.push(`page error: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) sc.errors.push(`HTTP ${r.status()}: ${r.url()}`); });
  await page.goto(`${baseUrl}/${query}`);
  return { context, page };
}

async function shoot(page, sc, label) {
  const file = `${sc.name.replace(/[^a-z0-9]+/gi, '-')}-${String(sc.shots.length + 1).padStart(2, '0')}-${label}.png`;
  await page.screenshot({ path: path.join(OUT, file) });
  sc.shots.push({ label, file });
}

async function waitForBoot(page, sc) {
  try {
    await page.waitForFunction(() => document.querySelector('#boot')?.classList.contains('done') && window.__starwake, null, { timeout: 60000 });
    sc.pass('Game booted (WebGL 2 up, boot screen cleared)');
    return true;
  } catch {
    const fatal = await page.locator('.screen').first().innerText().catch(() => '');
    sc.fail(`Game did not boot within 60s${fatal ? `: ${fatal.slice(0, 200)}` : ''}`);
    await shoot(page, sc, 'boot-failed');
    return false;
  }
}

/** Errors the game showed the player as toasts. */
const readToasts = (page) => page.evaluate(() => [...document.querySelectorAll('#toasts > *')].map((t) => t.textContent.trim()).filter(Boolean));

function judgeErrors(sc, toasts) {
  const bad = [...new Set(toasts.filter((t) => /went wrong|error/i.test(t)))];
  for (const t of bad) sc.errors.push(`toast: ${t}`);
  if (sc.errors.length) sc.fail(`${sc.errors.length} error(s) in the browser (see Errors)`);
  else sc.pass('No console errors, page errors, failed requests or error toasts');
}

/** Results card: is everything (all rows, the buttons) visible without scrolling at this window size? */
async function checkResultsLayout(page, sc) {
  const lay = await page.evaluate(() => {
    const card = document.querySelector('.screen.results .panel');
    if (!card) return null;
    const btns = [...document.querySelectorAll('.screen.results button')];
    const offscreen = btns.filter((b) => { const r = b.getBoundingClientRect(); return r.bottom > window.innerHeight || r.bottom > card.getBoundingClientRect().bottom + 1; }).map((b) => b.textContent.trim());
    return { overflow: card.scrollHeight - card.clientHeight, offscreen, h: window.innerHeight, w: window.innerWidth };
  });
  if (!lay) return;
  if (lay.offscreen.length) sc.warn(`Results buttons out of view at ${lay.w}x${lay.h}: ${lay.offscreen.join(', ')}`);
  else if (lay.overflow > 2) sc.pass(`Results buttons in view at ${lay.w}x${lay.h} (the rest of the card scrolls, ${lay.overflow}px)`);
  else sc.pass(`Results card fits at ${lay.w}x${lay.h}, buttons in view`);
}

// ------------------------------------------------------------ scenarios
async function runTitle(browser, baseUrl) {
  const sc = new Scenario('title');
  const { context, page } = await openPage(browser, baseUrl, '', seededSettings(), sc);
  try {
    if (!(await waitForBoot(page, sc))) return sc;
    await sleep(2500); // let the attract race settle behind the menu
    const shown = await page.locator('.version').first().textContent().catch(() => null);
    if (shown?.trim() === `v${PKG.version}`) sc.pass(`Visible version label matches package.json (v${PKG.version})`);
    else sc.fail(`Version label shows "${shown?.trim() ?? 'nothing'}", package.json says v${PKG.version}`);
    sc.stats.fps = round(await page.evaluate(() => window.__starwake.fps), 1);
    await shoot(page, sc, 'title');
    judgeErrors(sc, await readToasts(page));
  } finally { await context.close(); }
  return sc;
}

async function runRace(browser, baseUrl, courseId) {
  const sc = new Scenario(`race-${courseId}`);
  const query = `?quick=race&track=${courseId}&autopilot=1&timescale=${TIMESCALE}`;
  const { context, page } = await openPage(browser, baseUrl, query, seededSettings({ trackId: courseId }), sc);
  const toasts = new Set();
  try {
    if (!(await waitForBoot(page, sc))) return sc;
    const t0 = Date.now();
    let sawRacing = false, shotStart = false, shotMid = false, shotLast = false, finished = false;
    let lastProgress = -1, stalledSince = null, worstStall = 0, wrongWaySamples = 0, deaths = 0;
    const fps = [];
    while (Date.now() - t0 < TIMEOUT) {
      await sleep(1000);
      const s = await page.evaluate(() => {
        const app = window.__starwake, r = app.race;
        if (!r) return null;
        const h = r.hud();
        return h && {
          state: h.state, rank: h.rank, total: h.total, lap: h.lap, laps: h.laps, lapFrac: h.lapFrac,
          speed: h.speed, topSpeed: h.topSpeed, hull: h.hull, dead: h.dead, finished: h.finished,
          wrongWay: h.wrongWay, scraping: h.scraping, deaths: h.deaths, raceTime: h.raceTime,
          bestLap: h.bestLap, finishTime: r.player?.finishTime ?? null, fps: app.fps, results: !!r.results, resultsShown: !!document.querySelector('.screen.results'),
        };
      });
      for (const t of await readToasts(page)) toasts.add(t);
      if (!s) continue;
      const progress = s.lap - 1 + s.lapFrac;
      sc.timeline.push({ t: round((Date.now() - t0) / 1000, 1), state: s.state, raceTime: round(s.raceTime, 1), lap: s.lap, progress: round(progress, 3), rank: s.rank, speedPct: round(s.speed / s.topSpeed, 2), hull: round(s.hull, 2), wrongWay: s.wrongWay });
      if (s.fps) fps.push(s.fps);
      deaths = s.deaths;
      if (s.state === 'racing') {
        if (!sawRacing) { sawRacing = true; sc.pass('Countdown finished and the race started'); }
        if (!shotStart && s.raceTime > 3) { shotStart = true; await shoot(page, sc, 'race-start'); }
        if (!shotMid && progress >= s.laps * 0.5) { shotMid = true; await shoot(page, sc, 'mid-race'); }
        if (!shotLast && s.laps > 1 && s.lap === s.laps && s.lapFrac > 0.1) { shotLast = true; await shoot(page, sc, 'last-lap'); }
        if (s.wrongWay) wrongWaySamples++;
        if (!s.dead && progress <= lastProgress + 0.002) {
          stalledSince ??= Date.now();
          worstStall = Math.max(worstStall, (Date.now() - stalledSince) / 1000);
        } else stalledSince = null;
        lastProgress = Math.max(lastProgress, progress);
      }
      if (s.resultsShown) {
        finished = true;
        await sleep(600);
        await shoot(page, sc, 'results');
        await checkResultsLayout(page, sc);
        sc.stats = { finalRank: `${s.rank}/${s.total}`, finishTimeSec: round(s.finishTime, 2), bestLapSec: round(s.bestLap, 2), deaths };
        break;
      }
    }
    if (!sawRacing) sc.fail('Race never left the intro/countdown');
    if (worstStall >= 8) sc.fail(`Player ship made no progress for ${round(worstStall, 0)}s (stuck?)`);
    else if (worstStall >= 4) sc.warn(`Player ship stalled for ${round(worstStall, 0)}s at one point`);
    else if (sawRacing) sc.pass('Ship kept moving forward the whole race');
    if (wrongWaySamples >= 3) sc.warn(`"Wrong way" was showing for ~${wrongWaySamples}s`);
    if (finished) sc.pass(`Race finished and results showed (rank ${sc.stats.finalRank})`);
    else {
      sc.fail(`Race did not finish within ${TIMEOUT / 1000}s`);
      await shoot(page, sc, 'timeout');
    }
    if (deaths > 0) sc.warn(`Player ship was wrecked ${deaths} time(s) (demolitions or hazards); fine once in a while, worth a look if it repeats`);
    sc.stats.fpsMedian = round(median(fps), 1);
    judgeErrors(sc, [...toasts]);
  } finally { await context.close(); }
  return sc;
}

async function runBattle(browser, baseUrl, arenaId) {
  const sc = new Scenario(`battle-${arenaId}`);
  const query = `?quick=battle&arena=${arenaId}&autopilot=1&timescale=${TIMESCALE}`;
  const { context, page } = await openPage(browser, baseUrl, query, seededSettings({ arenaId }), sc);
  const toasts = new Set();
  try {
    if (!(await waitForBoot(page, sc))) return sc;
    const t0 = Date.now();
    let sawFighting = false, shotStart = false, shotMid = false, finished = false, last = null;
    const fps = [];
    while (Date.now() - t0 < TIMEOUT) {
      await sleep(1000);
      const s = await page.evaluate(() => {
        const app = window.__starwake, r = app.race;
        if (!r) return null;
        const h = r.hud();
        return h && {
          state: h.state, rank: h.rank, total: h.total, kills: h.kills, deaths: h.deaths, timeLeft: h.timeLeft,
          hull: h.hull, outside: h.outside, leaderKills: h.leaderKills, raceTime: h.raceTime, fps: app.fps,
          resultsShown: !!document.querySelector('.screen.results'),
        };
      });
      for (const t of await readToasts(page)) toasts.add(t);
      if (!s) continue;
      last = s;
      sc.timeline.push({ t: round((Date.now() - t0) / 1000, 1), state: s.state, timeLeft: round(s.timeLeft, 0), rank: s.rank, kills: s.kills, deaths: s.deaths, leaderKills: s.leaderKills, hull: round(s.hull, 2), outside: s.outside });
      if (s.fps) fps.push(s.fps);
      if (s.state === 'racing') {
        if (!sawFighting) { sawFighting = true; sc.pass('Countdown finished and the battle started'); }
        if (!shotStart && s.raceTime > 4) { shotStart = true; await shoot(page, sc, 'battle-start'); }
        if (!shotMid && s.timeLeft <= BATTLE_TIME / 2) { shotMid = true; await shoot(page, sc, 'mid-battle'); }
      }
      if (s.resultsShown) {
        finished = true;
        await sleep(600);
        await shoot(page, sc, 'results');
        await checkResultsLayout(page, sc);
        break;
      }
    }
    if (!sawFighting) sc.fail('Battle never left the intro/countdown');
    if (last && last.leaderKills > 0) sc.pass(`Ships are fighting (leader had ${last.leaderKills} kill(s); player ${last.kills}K/${last.deaths}D)`);
    else if (sawFighting) sc.warn('Nobody scored a kill the whole match');
    const outsideSamples = sc.timeline.filter((x) => x.outside).length;
    if (outsideSamples >= 5) sc.warn(`Player was outside the arena for ~${outsideSamples}s`);
    if (finished) sc.pass(`Match ended and results showed (rank ${last.rank}/${last.total})`);
    else { sc.fail(`Match did not end within ${TIMEOUT / 1000}s`); await shoot(page, sc, 'timeout'); }
    sc.stats = { finalRank: last ? `${last.rank}/${last.total}` : null, kills: last?.kills, deaths: last?.deaths, fpsMedian: round(median(fps), 1) };
    judgeErrors(sc, [...toasts]);
  } finally { await context.close(); }
  return sc;
}

// ------------------------------------------------------------ report
function writeMarkdown(results, meta) {
  const icon = { PASS: '✅', WARN: '⚠️', FAIL: '❌' };
  const lv = { pass: '✅', warn: '⚠️', fail: '❌' };
  const L = [];
  L.push(`# Starwake playtest — v${meta.version}`, '');
  L.push(`${meta.date} · ${meta.device} · laps ${meta.laps} · timescale ${meta.timescale}× · quality ${meta.quality} · ${meta.headless ? 'headless (software WebGL, so fps is not representative)' : 'headed'}`, '');
  L.push('| Scenario | Verdict | Key stats |', '|---|---|---|');
  for (const r of results) {
    const stats = Object.entries(r.stats).filter(([, v]) => v != null).map(([k, v]) => `${k} ${v}`).join(', ');
    L.push(`| ${r.name} | ${icon[r.verdict]} ${r.verdict} | ${stats} |`);
  }
  for (const r of results) {
    L.push('', `## ${r.name} — ${r.verdict}`, '');
    for (const c of r.checks) L.push(`- ${lv[c.level]} ${c.text}`);
    if (r.errors.length) {
      L.push('', '**Errors**', '');
      for (const e of [...new Set(r.errors)].slice(0, 20)) L.push(`- \`${e.slice(0, 300)}\``);
    }
    if (r.shots.length) {
      L.push('', '**Screenshots** (for visual review)', '');
      for (const s of r.shots) L.push(`- ${s.label}: [${s.file}](${s.file})`);
    }
  }
  L.push('', '## Visual review', '', '_Not done yet. Run the playtest-review skill, or look at the screenshots yourself, and fill this in._', '');
  return L.join('\n');
}

// ------------------------------------------------------------ main
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const server = await startServer();
const browser = await chromium.launch({
  headless: !HEADED,
  // Optional: use an installed Chrome instead of Playwright's download (--chrome=PATH or PLAYTEST_CHROME).
  executablePath: opt('chrome', process.env.PLAYTEST_CHROME) || undefined,
  // Headless Chromium has no GPU; SwiftShader gives it software WebGL 2.
  args: HEADED ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const results = [];
try {
  for (const name of scenarios) {
    const [kind, id] = name.split(':');
    process.stdout.write(`▶ ${name} ... `);
    let sc;
    try {
      if (kind === 'title') sc = await runTitle(browser, server.url);
      else if (kind === 'race' && COURSE_IDS.includes(id)) sc = await runRace(browser, server.url, id);
      else if (kind === 'battle' && ARENA_IDS.includes(id)) sc = await runBattle(browser, server.url, id);
      else { sc = new Scenario(name); sc.fail(`Unknown scenario "${name}" (try title, race:${COURSE_IDS.join('|')}, battle:${ARENA_IDS.join('|')})`); }
    } catch (err) {
      sc = new Scenario(name); sc.fail(`Playtest crashed: ${err.message}`);
    }
    results.push(sc);
    console.log(sc.verdict);
  }
} finally {
  await browser.close();
  server.stop();
}

const meta = { version: PKG.version, device: DEVICE, date: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC', laps: LAPS, timescale: TIMESCALE, quality: QUALITY, headless: !HEADED };
await writeFile(path.join(OUT, 'report.json'), JSON.stringify({ meta, results: results.map((r) => ({ name: r.name, verdict: r.verdict, checks: r.checks, stats: r.stats, errors: [...new Set(r.errors)], screenshots: r.shots, timeline: r.timeline })) }, null, 2));
await writeFile(path.join(OUT, 'report.md'), writeMarkdown(results, meta));
const failed = results.filter((r) => r.verdict === 'FAIL').length;
console.log(`\nReport: ${path.relative(process.cwd(), path.join(OUT, 'report.md'))} (${results.length} scenario(s), ${failed} failed)`);
process.exit(failed ? 1 : 0);
