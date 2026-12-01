/**
 * tests/e2e/screenshots.mjs - deterministic portfolio screenshot generator.
 *
 * Captures the 7 README screenshots against tests/e2e/screenshot-fixture.json in headless
 * Chromium over CDP, using frozen time, UTC timezone, en-US locale, reduced motion, and a
 * sandboxed local HTTP server (zero network calls or live site data).
 *
 * Usage:
 *   node tests/e2e/screenshots.mjs [--out docs/screenshots] [--port 0]
 *                                  [--only board-dark,schedule] [--require-browser]
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuditServer, listen, launchBrowser, clockScript } from './audit.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const FIXTURE_PATH = path.join(HERE, 'screenshot-fixture.json');
export const SCREENSHOT_INSTANT = Date.UTC(2026, 10, 10, 9, 40, 0);
const NOW_SEC = Math.floor(SCREENSHOT_INSTANT / 1000);

function parseCliArgs(argv) {
  const opts = {
    out: path.join(ROOT, 'docs', 'screenshots'),
    port: 0,
    requireBrowser: false,
    only: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    const key = eq === -1 ? a.slice(2) : a.slice(2, eq);
    const val = eq === -1 ? null : a.slice(eq + 1);
    if (key === 'require-browser') {
      opts.requireBrowser = val === null ? true : val !== '0' && val !== 'false';
    } else if (key === 'out') {
      opts.out = path.resolve(val ?? argv[++i]);
    } else if (key === 'port') {
      opts.port = Number(val ?? argv[++i]);
    } else if (key === 'only') {
      const raw = val ?? argv[++i];
      opts.only = new Set(String(raw).split(',').map((s) => s.trim().replace(/\.png$/i, '')).filter(Boolean));
    }
  }
  return opts;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function deadlineSecFor(task) {
  if (!task.dueDate) return null;
  const hhmm = task.dueTime || '23:59';
  return Math.floor(Date.parse(`${task.dueDate}T${hhmm}:00Z`) / 1000);
}

/** Builds deterministic student progress and opt-in local activity records from the fixture. */
function buildSeededState(fixture) {
  const inProgressIds = new Set(['ss02', 'ss04', 'ss05']);
  const doneOffsetsHours = { ss13: 92, ss14: 18, ss15: 14, ss16: 4 };
  const progress = {};
  const activityTasks = {};
  const byId = new Map(fixture.tasks.map((t) => [t.id, t]));

  for (const id of inProgressIds) {
    const hoursAgo = id === 'ss02' ? 3 : id === 'ss04' ? 12 : 20;
    const movedAt = SCREENSHOT_INSTANT - hoursAgo * 3600e3;
    progress[id] = { status: 'in_progress', movedAt };
    const t = byId.get(id);
    if (t) {
      const tsSec = Math.floor(movedAt / 1000);
      activityTasks[id] = { s: t.subject, d: deadlineSecFor(t), r: 0, e: [[1, tsSec]], lastSec: tsSec };
    }
  }

  for (const [id, hoursAgo] of Object.entries(doneOffsetsHours)) {
    const movedAt = SCREENSHOT_INSTANT - hoursAgo * 3600e3;
    progress[id] = { status: 'done', movedAt };
    const t = byId.get(id);
    if (t) {
      const doneSec = Math.floor(movedAt / 1000);
      const startSec = doneSec - 16 * 3600;
      activityTasks[id] = {
        s: t.subject,
        d: deadlineSecFor(t),
        r: 0,
        e: [[1, startSec], [2, doneSec]],
        lastSec: doneSec,
      };
    }
  }

  return {
    progress,
    insightsPrefs: { v: 1, showInsights: true, activityOptIn: true },
    activity: { v: 1, tasks: activityTasks },
  };
}

const SHOTS = [
  {
    name: 'board-dark',
    width: 1280,
    height: 900,
    dpr: 1,
    theme: 'dark',
    viewClass: 'board',
    hash: '#class-tasks',
    readyExpr: `(() => {
      const cols = [...document.querySelectorAll('#class-board .kanban-column')];
      if (cols.length !== 3 || document.querySelector('#class-board')?.hidden) return false;
      return cols.every((c) => c.querySelectorAll('.task-card').length >= 2);
    })()`,
    verifyExpr: `(() => {
      const counts = [...document.querySelectorAll('#class-board .kanban-column')].map((c) => c.querySelectorAll('.task-card').length);
      return counts.length === 3 && counts.every((n) => n >= 2) ? { counts } : 'expected >=2 cards per Kanban column, got ' + JSON.stringify(counts);
    })()`,
  },
  {
    name: 'list-light',
    width: 1280,
    height: 900,
    dpr: 1,
    theme: 'light',
    viewClass: 'list',
    hash: '#class-tasks',
    readyExpr: `(() => {
      const mine = document.querySelector('#mine');
      const rows = document.querySelectorAll('#class-task-list .task-row').length;
      const insBtn = document.querySelector('#mine-insights-btn');
      return mine && !mine.hidden && insBtn && !insBtn.hidden && rows >= 6;
    })()`,
    verifyExpr: `(() => {
      const rows = document.querySelectorAll('#class-task-list .task-row').length;
      const pin = document.querySelector('#announce-public');
      return rows >= 6 && pin && !pin.hidden ? { rows } : 'list-light missing expected rows/announcements';
    })()`,
  },
  {
    name: 'calendar',
    width: 1280,
    height: 900,
    dpr: 1,
    theme: 'light',
    viewClass: 'list',
    hash: '#calendar',
    readyExpr: `(() => {
      const page = document.querySelector('#page-calendar');
      const grid = document.querySelector('#cal-grid');
      return page && !page.hidden && grid && !grid.hidden && grid.querySelectorAll('.cal-chip').length >= 6;
    })()`,
    verifyExpr: `(() => {
      const chips = document.querySelectorAll('#cal-grid .cal-chip').length;
      const title = document.querySelector('#cal-title')?.textContent?.trim() || '';
      return chips >= 6 && /November 2026/i.test(title) ? { chips, title } : 'calendar missing November 2026 chips: ' + title;
    })()`,
  },
  {
    name: 'schedule',
    width: 1280,
    height: 900,
    dpr: 1,
    theme: 'light',
    viewClass: 'list',
    hash: '#calendar',
    actionExpr: `document.querySelector('#cal-schedule-tab')?.click()`,
    readyExpr: `(() => {
      const sched = document.querySelector('#cal-schedule');
      return sched && !sched.hidden && sched.querySelectorAll('.sched-cell.is-subject').length >= 10 && !!sched.querySelector('.sched-now');
    })()`,
    verifyExpr: `(() => {
      const subjects = document.querySelectorAll('#cal-schedule .sched-cell.is-subject').length;
      const foot = document.querySelectorAll('#cal-schedule .sched-foot').length;
      const now = document.querySelector('#cal-schedule .sched-now')?.textContent?.trim() || '';
      return subjects >= 10 && foot >= 6 && now.includes('NOW') ? { subjects, foot, now } : 'schedule incomplete';
    })()`,
  },
  {
    name: 'insights',
    width: 1280,
    height: 900,
    dpr: 1,
    theme: 'dark',
    viewClass: 'list',
    hash: '#class-tasks',
    actionExpr: `document.querySelector('#mine-insights-btn')?.click()`,
    readyExpr: `(() => {
      const ov = document.querySelector('#insights-overlay');
      const notices = document.querySelectorAll('#insights-notices-list .insights-item').length;
      const subjs = document.querySelectorAll('#insights-subjects-list .insights-subject-row').length;
      const stats = document.querySelectorAll('#insights-activity-content .insights-stat').length;
      return ov && !ov.hidden && notices >= 1 && subjs >= 3 && stats === 4;
    })()`,
    verifyExpr: `(() => {
      const degraded = document.querySelector('#insights-degraded-banner');
      if (degraded && !degraded.hidden) return 'unexpected degraded banner: ' + degraded.textContent;
      const summary = document.querySelector('#insights-workload-summary')?.textContent?.trim() || '';
      const notices = document.querySelectorAll('#insights-notices-list .insights-item').length;
      const stats = document.querySelectorAll('#insights-activity-content .insights-stat').length;
      return summary && notices >= 1 && stats === 4 ? { summary, notices, stats } : 'insights overlay incomplete';
    })()`,
  },
  {
    name: 'phone',
    width: 375,
    height: 800,
    dpr: 1,
    theme: 'light',
    viewClass: 'list',
    hash: '#class-tasks',
    readyExpr: `(() => {
      const rows = document.querySelectorAll('#class-task-list .task-row');
      const tab = document.querySelector('.nav .nav-item[data-page="class-tasks"]');
      if (rows.length < 4 || !tab) return false;
      const r = rows[0].getBoundingClientRect();
      return r.top > 0 && r.top < innerHeight - 60 && r.height > 20;
    })()`,
    verifyExpr: `(() => {
      const rows = document.querySelectorAll('#class-task-list .task-row');
      const nav = document.querySelector('.nav')?.getBoundingClientRect();
      const first = rows[0]?.getBoundingClientRect();
      return rows.length >= 4 && first && nav && first.top < nav.top
        ? { rows: rows.length, firstTop: Math.round(first.top), navTop: Math.round(nav.top) }
        : 'phone list missing rows or bottom tab clearance';
    })()`,
  },
  {
    name: 'calendar-phone',
    width: 375,
    height: 800,
    dpr: 1,
    theme: 'light',
    viewClass: 'list',
    hash: '#calendar',
    readyExpr: `(() => {
      const grid = document.querySelector('#cal-grid');
      const agenda = document.querySelector('#cal-agenda');
      const dots = document.querySelectorAll('#cal-grid .cal-dot').length;
      const chips = document.querySelectorAll('#cal-agenda-list .cal-chip').length;
      return grid && !grid.hidden && agenda && !agenda.hidden && dots >= 4 && chips >= 2;
    })()`,
    verifyExpr: `(() => {
      const dots = document.querySelectorAll('#cal-grid .cal-dot').length;
      const chips = document.querySelectorAll('#cal-agenda-list .cal-chip').length;
      const agendaTitle = document.querySelector('#cal-agenda-title')?.textContent?.trim() || '';
      return dots >= 4 && chips >= 2 ? { dots, chips, agendaTitle } : 'calendar-phone missing dots or agenda items';
    })()`,
  },
];

function seedScript(shot, seeded) {
  return `(() => {
    ${clockScript(SCREENSHOT_INSTANT)}
    try {
      const owned = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('class_tasks_')) owned.push(k);
      }
      owned.forEach((k) => localStorage.removeItem(k));
      localStorage.setItem('class_tasks_tour_seen', '1');
      localStorage.setItem('class_tasks_theme', ${JSON.stringify(shot.theme)});
      localStorage.setItem('class_tasks_view_class', ${JSON.stringify(shot.viewClass)});
      localStorage.setItem('class_tasks_progress', ${JSON.stringify(JSON.stringify(seeded.progress))});
      localStorage.setItem('class_tasks_insights_prefs', ${JSON.stringify(JSON.stringify(seeded.insightsPrefs))});
      localStorage.setItem('class_tasks_activity', ${JSON.stringify(JSON.stringify(seeded.activity))});
    } catch (e) {}
  })();`;
}

function readPngDimensions(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(sig)) {
    throw new Error('captured buffer is not a valid PNG');
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function waitUntil(cdp, expr, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await cdp.evaluate(expr)) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`timeout waiting for condition: ${expr.slice(0, 120)}`);
}

async function captureShot(shot, baseUrl, outDir, seeded) {
  const debugPort = await getFreePort();
  const browser = await launchBrowser(debugPort);
  if (browser.status !== 'ok') return { browserStatus: browser.status, message: browser.message };
  const { cdp } = browser;
  try {
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
    try { await cdp.send('Emulation.setLocaleOverride', { locale: 'en-US' }); } catch (e) {}
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await cdp.setMetrics(shot.width, shot.height, shot.dpr);
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: seedScript(shot, seeded) });

    await cdp.navigate(`${baseUrl}/index.html${shot.hash}`);
    await waitUntil(cdp, `document.readyState === 'complete'`);
    await cdp.evaluate('document.fonts.ready');

    if (shot.actionExpr) {
      await waitUntil(cdp, `(() => { ${shot.actionExpr}; return true; })()`).catch(() => {});
    }
    await waitUntil(cdp, shot.readyExpr);
    await cdp.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');

    if (cdp.errors.length) {
      throw new Error(`browser errors on ${shot.name}: ${cdp.errors.join(' | ')}`);
    }

    const overflow = await cdp.evaluate('({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })');
    if (overflow.scrollWidth > overflow.innerWidth) {
      throw new Error(`horizontal overflow on ${shot.name}: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`);
    }

    const verified = await cdp.evaluate(shot.verifyExpr);
    if (typeof verified === 'string') throw new Error(`${shot.name}: ${verified}`);

    const rawShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const pngBuf = Buffer.from(rawShot.data, 'base64');
    const dims = readPngDimensions(pngBuf);
    const expectedW = shot.width * shot.dpr;
    const expectedH = shot.height * shot.dpr;
    if (dims.width !== expectedW || dims.height !== expectedH) {
      throw new Error(`${shot.name} PNG size ${dims.width}x${dims.height} != expected ${expectedW}x${expectedH}`);
    }

    // Verify rendered surface has genuine content variation before writing.
    const uniqueLuma = await cdp.evaluate(`(async () => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + ${JSON.stringify(rawShot.data)};
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 64; c.height = 64;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, 64, 64);
      const d = ctx.getImageData(0, 0, 64, 64).data;
      const seen = new Set();
      for (let i = 0; i < d.length; i += 16) seen.add((d[i] >> 4) + ',' + (d[i+1] >> 4) + ',' + (d[i+2] >> 4));
      return seen.size;
    })()`);
    if (uniqueLuma < 4) throw new Error(`${shot.name} looks blank (unique quantized colors=${uniqueLuma})`);

    const outPath = path.join(outDir, `${shot.name}.png`);
    fs.writeFileSync(outPath, pngBuf);
    return {
      browserStatus: 'ok',
      name: shot.name,
      cssViewport: `${shot.width}x${shot.height}@${shot.dpr}x`,
      pixelSize: `${dims.width}x${dims.height}`,
      bytes: pngBuf.length,
      nowSec: NOW_SEC,
      verified,
    };
  } finally {
    await browser.close();
  }
}

async function main() {
  const opts = parseCliArgs(process.argv);
  const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
  const seeded = buildSeededState(fixture);
  const selected = opts.only ? SHOTS.filter((s) => opts.only.has(s.name)) : SHOTS;
  if (!selected.length) throw new Error('No matching screenshots selected');

  fs.mkdirSync(opts.out, { recursive: true });
  const server = createAuditServer({ root: ROOT, fixturePath: FIXTURE_PATH });
  await listen(server, opts.port);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const results = [];
    for (const shot of selected) {
      const res = await captureShot(shot, baseUrl, opts.out, seeded);
      if (res.browserStatus === 'missing') {
        if (opts.requireBrowser) {
          console.error(`screenshots: FAIL (${res.message})`);
          process.exit(1);
        }
        console.log(`screenshots: SKIP (${res.message})`);
        return;
      }
      if (res.browserStatus === 'failed') {
        console.error(`screenshots: FAIL (${res.message})`);
        process.exit(1);
      }
      results.push(res);
      console.log(`  ok  ${res.name}.png  ${res.pixelSize} (${res.cssViewport})  ${res.bytes} B`);
    }
    console.log(`screenshots: ${results.length}/${selected.length} captured to ${path.relative(ROOT, opts.out)} (0 errors, 0 overflow)`);
  } finally {
    server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
