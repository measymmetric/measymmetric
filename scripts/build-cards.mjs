#!/usr/bin/env node
// Builds the profile cards for github.com/measymmetric as animated SVGs.
// Everything is drawn from contribution-style squares, in a dark and a light version.
//
//   node scripts/build-cards.mjs           -> draws from data/stats.json
//   GH_FETCH=1 GITHUB_TOKEN=... node ...   -> refreshes data/stats.json from the GitHub API first
//
// No dependencies. Node 18+.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGIN = process.env.GH_LOGIN || 'measymmetric';

const THEMES = {
  dark: {
    bg: '#0d1117', border: '#30363d', text: '#e6edf3', muted: '#7d8590',
    lv: ['#161b22', '#4a0f12', '#7a1418', '#c41e24', '#ff3b3b'],
  },
  light: {
    bg: '#ffffff', border: '#d0d7de', text: '#1f2328', muted: '#656d76',
    lv: ['#ebedf0', '#ffc9c9', '#ff8a8a', '#e5383b', '#a4161a'],
  },
};
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace";

// ---------- data ----------

async function gh(url, opts = {}) {
  const headers = { 'User-Agent': 'profile-cards', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}

function streaks(days) {
  let longest = 0, run = 0;
  for (const d of days) { run = d.n > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  let current = 0, i = days.length - 1;
  if (i >= 0 && days[i].n === 0) i--; // today may still be empty
  while (i >= 0 && days[i].n > 0) { current++; i--; }
  return { longest, current };
}

async function fetchStats() {
  const user = await gh(`https://api.github.com/users/${LOGIN}`);
  const repos = (await gh(`https://api.github.com/users/${LOGIN}/repos?per_page=100`)).filter(r => !r.fork);
  const languages = {};
  for (const r of repos) {
    const l = await gh(r.languages_url);
    for (const [k, v] of Object.entries(l)) languages[k] = (languages[k] || 0) + v;
  }
  const q = `query($login:String!){user(login:$login){pullRequests{totalCount}
    contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}}}}`;
  const g = await gh('https://api.github.com/graphql', {
    method: 'POST', body: JSON.stringify({ query: q, variables: { login: LOGIN } }),
    headers: { 'Content-Type': 'application/json' },
  });
  const cal = g.data.user.contributionsCollection.contributionCalendar;
  const days = cal.weeks.flatMap(w => w.contributionDays).map(d => ({ d: d.date, n: d.contributionCount }));
  const s = streaks(days);
  return {
    login: LOGIN,
    updated: new Date().toISOString().slice(0, 10),
    contributions: cal.totalContributions,
    activeDays: days.filter(d => d.n > 0).length,
    longestStreak: s.longest,
    currentStreak: s.current,
    pullRequests: g.data.user.pullRequests.totalCount,
    stars: repos.reduce((a, r) => a + r.stargazers_count, 0),
    publicRepos: user.public_repos,
    languages,
  };
}

// ---------- drawing helpers ----------

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// A square that lights up after `delay` seconds. Its resting state is fully lit,
// so anything that ignores animation (and the end of the animation) shows the finished card.
function sq(x, y, size, fill, delay = 0, r = 2) {
  const d = Math.max(0, delay);
  const anim = d > 0
    ? `<animate attributeName="opacity" values="0;0;1" keyTimes="0;${(d / (d + 0.35)).toFixed(3)};1" dur="${(d + 0.35).toFixed(2)}s" fill="freeze"/>`
    : '';
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${r}" fill="${fill}">${anim}</rect>`;
}

function frame(w, h, t, body, title) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="10" fill="${t.bg}" stroke="${t.border}"/>
${body}
</svg>
`;
}

function label(x, y, text, t, size = 13, color = t.muted, weight = 400, anchor = 'start') {
  return `<text x="${x}" y="${y}" font-family="${MONO}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${esc(text)}</text>`;
}

function header(x, y, text, t) {
  return `${sq(x, y - 10, 10, t.lv[4], 0, 2)}${label(x + 18, y, text, t, 14, t.text, 700)}`;
}

// 5x7 pixel font for the name
const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
};

// ---------- cards ----------

function hero(t, portrait) {
  const W = 900, H = 330;
  let body = '';
  // portrait: each row of squares turns on in turn
  const cell = 7, ox = 28, oy = 25;
  portrait.rows.forEach((row, y) => {
    const d = 0.2 + y * 0.045;
    body += `<g><animate attributeName="opacity" values="0;0;1" keyTimes="0;${(d / (d + 0.35)).toFixed(3)};1" dur="${(d + 0.35).toFixed(2)}s" fill="freeze"/>`;
    [...row].forEach((v, x) => {
      body += `<rect x="${ox + x * cell}" y="${oy + y * cell}" width="${cell - 1}" height="${cell - 1}" rx="1" fill="${t.lv[+v]}"/>`;
    });
    body += '</g>';
  });
  // name: every square lights up one after another
  const name = 'ANKUR', c = 13, nx = 345, ny = 48;
  let k = 0;
  [...name].forEach((ch, i) => {
    FONT[ch].forEach((line, y) => {
      [...line].forEach((bit, x) => {
        const px = nx + (i * 6 + x) * c, py = ny + y * c;
        body += bit === '1' ? sq(px, py, c - 2, t.lv[4], 2.0 + (k++) * 0.018, 2) : sq(px, py, c - 2, t.lv[0], 0, 2);
      });
    });
  });
  body += label(nx, 172, 'Ankur Pratap Singh', t, 18, t.text, 700);
  body += label(nx, 200, 'full-stack developer · delhi, india', t, 14, t.muted);
  body += label(nx, 224, 'react · next.js · typescript · node.js · postgresql', t, 14, t.muted);
  body += label(nx, 262, 'I am > I Was.', t, 16, t.lv[4], 700);
  return frame(W, H, t, body, 'ANKUR spelled out in contribution squares next to a pixel portrait');
}

const STACK = [
  ['TS', 'TypeScript'], ['JS', 'JavaScript'], ['Re', 'React'], ['Nx', 'Next.js'], ['No', 'Node.js'],
  ['PG', 'PostgreSQL'], ['C#', 'C#'], ['Un', 'Unity'], ['Py', 'Python'],
];

function stack(t) {
  const W = 900, H = 150;
  let body = header(24, 32, 'stack', t);
  const tile = 64, step = 96, ox = 34, oy = 50;
  STACK.forEach(([abbr, name], i) => {
    const x = ox + i * step;
    // each tile is a 4x4 block of squares that fills in, then shows its letters
    for (let yy = 0; yy < 4; yy++) for (let xx = 0; xx < 4; xx++) {
      body += sq(x + xx * 16, oy + yy * 16, 14, t.lv[3], 0.3 + i * 0.12 + (yy * 4 + xx) * 0.02, 2);
    }
    body += `<text x="${x + tile / 2}" y="${oy + 39}" font-family="${MONO}" font-size="21" font-weight="700" fill="#ffffff" text-anchor="middle" stroke="${t.lv[3]}" stroke-width="6" paint-order="stroke">${esc(abbr)}</text>`;
    body += label(x + tile / 2, oy + tile + 20, name, t, 11, t.muted, 400, 'middle');
  });
  return frame(W, H, t, body, `Stack: ${STACK.map(s => s[1]).join(', ')}`);
}

function stats(t, s) {
  const W = 520, H = 280;
  let body = header(24, 32, 'stats', t);
  const bars = [
    ['contributions', s.contributions], ['active days', s.activeDays], ['longest streak', s.longestStreak],
    ['pull requests', s.pullRequests], ['stars', s.stars],
  ];
  const max = Math.max(...bars.map(b => b[1]), 1);
  const cell = 14, cols = 4, base = 228, step = 98, ox = 30;
  bars.forEach(([name, v], i) => {
    const rows = v > 0 ? Math.max(1, Math.round(Math.sqrt(v / max) * 10)) : 0;
    const x = ox + i * step;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      body += sq(x + c * (cell + 2), base - (r + 1) * (cell + 2), cell, t.lv[Math.max(2, 4 - (rows - 1 - r))], 0.3 + i * 0.15 + r * 0.06, 2);
    }
    body += label(x + 31, base - rows * (cell + 2) - 8, v.toLocaleString('en-US'), t, 15, t.text, 700, 'middle');
    body += label(x + 31, base + 22, name, t, 11, t.muted, 400, 'middle');
  });
  body += label(W - 20, H - 12, `updated ${s.updated}`, t, 10, t.muted, 400, 'end');
  return frame(W, H, t, body, `Stats: ${bars.map(b => `${b[0]} ${b[1]}`).join(', ')}`);
}

function languages(t, s) {
  const W = 370, H = 280;
  let body = header(24, 32, 'languages', t);
  const entries = Object.entries(s.languages).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((a, e) => a + e[1], 0) || 1;
  const top = entries.slice(0, 4).map(([k, v]) => [k, v / total]);
  const rest = 1 - top.reduce((a, e) => a + e[1], 0);
  if (rest > 0.0005) top.push(['other', rest]);
  // 10x10 waffle; every language with any share gets at least one square
  let counts = top.map(([, p]) => Math.max(1, Math.round(p * 100)));
  const extra = counts.reduce((a, b) => a + b, 0) - 100;
  counts[0] -= extra;
  const shades = [t.lv[4], t.lv[3], t.lv[2], t.lv[1], t.muted];
  const cells = counts.flatMap((c, i) => Array(c).fill(i));
  const cell = 15, ox = 24, oy = 50;
  cells.forEach((li, idx) => {
    const x = idx % 10, y = Math.floor(idx / 10);
    body += sq(ox + x * (cell + 2), oy + y * (cell + 2), cell, shades[li], 0.3 + idx * 0.012, 2);
  });
  top.forEach(([name, p], i) => {
    const y = 66 + i * 26;
    body += sq(212, y - 10, 10, shades[i], 0, 2);
    body += label(228, y, name, t, 11, t.text);
    body += label(W - 18, y, `${(p * 100).toFixed(1)}%`, t, 11, t.muted, 400, 'end');
  });
  body += label(212, 250, 'by code size,', t, 10, t.muted);
  body += label(212, 264, 'public repos', t, 10, t.muted);
  return frame(W, H, t, body, `Languages: ${top.map(([n, p]) => `${n} ${(p * 100).toFixed(1)}%`).join(', ')}`);
}

// ---------- main ----------

async function main() {
  const statsPath = path.join(ROOT, 'data', 'stats.json');
  let s;
  if (process.env.GH_FETCH === '1') {
    s = await fetchStats();
    await writeFile(statsPath, JSON.stringify(s, null, 2) + '\n');
  } else {
    s = JSON.parse(await readFile(statsPath, 'utf8'));
  }
  const portrait = JSON.parse(await readFile(path.join(ROOT, 'data', 'portrait.json'), 'utf8'));
  await mkdir(path.join(ROOT, 'assets'), { recursive: true });
  for (const [mode, t] of Object.entries(THEMES)) {
    const out = {
      [`hero-${mode}.svg`]: hero(t, portrait),
      [`stack-${mode}.svg`]: stack(t),
      [`stats-${mode}.svg`]: stats(t, s),
      [`languages-${mode}.svg`]: languages(t, s),
    };
    for (const [f, svg] of Object.entries(out)) await writeFile(path.join(ROOT, 'assets', f), svg);
  }
  console.log(`cards written for ${s.login} (${s.contributions} contributions, updated ${s.updated})`);
}

main().catch(e => { console.error(e); process.exit(1); });
