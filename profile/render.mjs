// Draws every profile card twice (light and dark) into profile/cards/ and writes README.md.
// Everything is made of squares, like the GitHub contribution graph.
//
// GitHub loads the cards as images. They use GitHub's own fonts, colours and box style, so they
// sit in the Overview page like GitHub's own sections, and each carries its own CSS animation. Each card builds once when the
// page opens and then stays finished. With no animation (or with reduced motion) it shows the
// finished card.

import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as si from 'simple-icons';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const require = createRequire(import.meta.url);
const FONT_DIR = path.join(path.dirname(require.resolve('@fontsource/jetbrains-mono/package.json')), 'files');

const T = 6;           // seconds the build takes at most
const LAST = 92;       // % of T by which the last element has appeared
const FULL = 1280, HALF = 630;

// ---------- colours ----------

const mix = (a, b) => '#' + [1, 3, 5].map(i => Math.round((parseInt(a.slice(i, i + 2), 16) + parseInt(b.slice(i, i + 2), 16)) / 2).toString(16).padStart(2, '0')).join('');
const THEMES = {
  // GitHub's own colours: its page greys and the contribution graph greens
  dark: { card: '#0d1117', border: '#30363d', text: '#e6edf3', muted: '#7d8590', sq: ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'], accent: '#3fb950', flip: false },
  light: { card: '#ffffff', border: '#d0d7de', text: '#1f2328', muted: '#656d76', sq: ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'], accent: '#1a7f37', flip: true },
};
for (const t of Object.values(THEMES)) {
  t.hot = t.sq[4];
  const s = t.sq;
  t.face = [s[1], mix(s[1], s[2]), s[2], mix(s[2], s[3]), s[3], s[4]]; // 6 shades + empty = 7
}

// ---------- svg helpers ----------

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n2 = v => +(+v).toFixed(2);
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// One card being drawn: collects the letters it uses and the keyframes it needs.
class Card {
  constructor(w, h, t, label) { Object.assign(this, { w, h, t, label }); this.chars = new Set(); this.frames = new Map(); this.extra = ''; this.body = ''; }
  add(s) { this.body += s; return this; }
  // timed build, played once: element appears at `at` seconds and then stays
  anim(kind, at) {
    const a = Math.min(Math.round((at / T) * 1000) / 10, LAST);
    const key = `${kind}${String(a).replace('.', '_')}`;
    if (!this.frames.has(key)) {
      const [from, to] = KINDS[kind];
      this.frames.set(key, `@keyframes ${key}{0%,${a}%{${from}}${n2(Math.min(a + 5, 100))}%,100%{${to}}}.${key}{animation:${key} ${T}s ease-out 1 both}`);
    }
    return key;
  }
  // the opposite: shown from the start, gone at `at` seconds, and stays gone
  off(at) {
    const a = Math.min(Math.round((at / T) * 1000) / 10, LAST);
    const key = `off${String(a).replace('.', '_')}`;
    if (!this.frames.has(key)) this.frames.set(key, `@keyframes ${key}{0%,${a}%{opacity:1}${n2(Math.min(a + 4, 100))}%,100%{opacity:0}}.${key}{animation:${key} ${T}s linear 1 both}`);
    return key;
  }
  text(x, y, s, { size = 20, color = this.t.text, weight = 400, anchor = 'start', cls = '', parts = null, mono = false } = {}) {
    if (mono) cls = (cls + ' m').trim();
    const inner = parts ? parts.map(([str, c, w, m, sz]) => { [...str].forEach(ch => this.chars.add(ch)); return `<tspan fill="${c}"${w ? ` font-weight="${w}"` : ''}${m ? ' class="m"' : ''}${sz ? ` font-size="${sz}"` : ''}>${esc(str)}</tspan>`; }).join('') : esc(s);
    if (!parts) [...String(s)].forEach(ch => this.chars.add(ch));
    return `<text x="${n2(x)}" y="${n2(y)}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}"${cls ? ` class="${cls}"` : ''}>${inner}</text>`;
  }
}

const KINDS = {
  pop: ['opacity:0;transform:scale(.2)', 'opacity:1;transform:scale(1)'],
  fade: ['opacity:0', 'opacity:1'],
  drop: ['opacity:0;transform:translateY(-40px)', 'opacity:1;transform:translateY(0)'],
  rise: ['opacity:0;transform:translateY(14px)', 'opacity:1;transform:translateY(0)'],
  flip: ['opacity:0;transform:scaleX(0)', 'opacity:1;transform:scaleX(1)'],
  grow: ['transform:scaleY(0)', 'transform:scaleY(1)'],
  type: ['clip-path:inset(0 100% 0 0)', 'clip-path:inset(0 0 0 0)'],
};

const rect = (x, y, w, h, fill, r = 3, extra = '') => `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" rx="${r}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;
const frame = c => rect(0.5, 0.5, c.w - 1, c.h - 1, c.t.card, 6, `stroke="${c.t.border}"`);
function title(c, x, y, word, cmd) {
  return rect(x, y - 14, 14, 14, c.t.accent, 3)
    + c.text(x + 24, y, '', { size: 21, weight: 600, parts: [[word, c.t.text, 600], ...(cmd ? [['  ' + cmd, c.t.muted, 400, true, 16]] : [])] });
}
function tag(c, x, y, s) { return c.text(x, y, s, { size: 14, color: c.t.muted, anchor: 'end' }); }

const SANS = `-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif,'Apple Color Emoji','Segoe UI Emoji'`;
const MONO = `ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace`;
async function finish(c) {
  const style = `text{font-family:${SANS}}.m{font-family:${MONO}}`
    + `.a{transform-box:fill-box;transform-origin:center}.top{transform-origin:top}.bot{transform-origin:bottom}`
    + [...c.frames.values()].join('') + c.extra
    + `@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${c.w}" height="${c.h}" viewBox="0 0 ${c.w} ${c.h}" role="img" aria-label="${esc(c.label)}">
<title>${esc(c.label)}</title>
<style>${style}</style>
${c.body}
</svg>
`;
}

// ---------- 1. header ----------

const FONT5x7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'], B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'], D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'], G: ['01111', '10000', '10000', '10011', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'], I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'], N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'], R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'], U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
};

function header(t, cfg, portrait) {
  const c = new Card(FULL, 420, t, `${cfg.fullName}. ${(cfg.bio || [cfg.role]).join(' | ')}. ${cfg.location}.`);
  c.add(frame(c));
  // portrait: 40x40 squares, background squares stay empty, shades flip in light mode
  const cell = 340 / portrait.size, ox = 40, oy = 40;
  // behind the figure: a soft glow around the head and a light code rain, dimmer than the portrait
  const N = portrait.size, bg = Array.from({ length: N }, () => new Array(N).fill(0));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const d = Math.hypot((x - N * 0.45) / N, (y - N * 0.32) / N);
    bg[y][x] = Math.max(0, 0.3 - d * 0.55);
  }
  for (let k = 0; k < Math.round(N * 0.42); k++) {
    const x = Math.floor(rnd() * N), len = 4 + Math.floor(rnd() * N * 0.3), y0 = Math.floor(rnd() * N * 0.8) - 4;
    for (let j = 0; j < len; j++) { const y = y0 + j; if (y >= 0 && y < N) bg[y][x] = Math.max(bg[y][x], 0.12 + 0.38 * (j / len) ** 1.6); }
  }
  portrait.rows.forEach((row, y) => [...row].forEach((v, x) => {
    v = +v;
    const fill = v === 0 ? t.sq[0] : t.face[t.flip ? 6 - v : v - 1];
    if (v === 0) {
      c.add(rect(ox + x * cell, oy + y * cell, cell - 1.3, cell - 1.3, fill, 1.3));
      // keep a one-square gap around the figure so its outline stays clean
      const near = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => +(portrait.rows[y + dy]?.[x + dx] ?? 0) > 0);
      const o = near ? 0 : bg[y][x];
      if (o > 0.06) c.add(rect(ox + x * cell, oy + y * cell, cell - 1.3, cell - 1.3, (t.flip ? t.sq[2] : t.sq[2]), 1.3, `opacity="${n2(t.flip ? o * 0.7 : o)}" class="${c.anim('fade', 0.05 + y * 0.045)}"`));
      return;
    }
    c.add(rect(ox + x * cell, oy + y * cell, cell - 1.3, cell - 1.3, fill, 1.3, `class="a ${c.anim('pop', 0.2 + rnd() * 2.2)}"`));
  }));
  // name grid: starts as a random contribution graph, then the letters light up left to right
  const name = cfg.name.toUpperCase().slice(0, 8);
  const letters = name.length * 6 - 1, cols = Math.max(41, letters + 8), rows = 11;
  const step = Math.min(19.5, 790 / cols), s = step - 3.5;
  const gx = 430 + (790 - cols * step) / 2, gy = 40, lx0 = Math.floor((cols - letters) / 2);
  let noise = '';
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const X = gx + x * step, Y = gy + y * step;
    c.add(rect(X, Y, s, s, t.sq[0], 2.5));
    const r = rnd(), lv = r < 0.45 ? 0 : r < 0.7 ? 1 : r < 0.85 ? 2 : r < 0.95 ? 3 : 4;
    if (lv) noise += rect(X, Y, s, s, t.sq[lv], 2.5, `opacity="0" class="${c.off(1.2 + x * 0.03)}"`);
    const ly = y - 2, lx = x - lx0, li = Math.floor(lx / 6);
    const on = ly >= 0 && ly < 7 && lx >= 0 && lx % 6 < 5 && li < name.length && FONT5x7[name[li]]?.[ly][lx % 6] === '1';
    if (on) c.add(rect(X, Y, s, s, rnd() < 0.2 ? t.sq[3] : t.hot, 2.5, `class="a ${c.anim('pop', 1.4 + x * 0.06 + rnd() * 0.05)}"`));
  }
  c.add(noise);
  // a soft light that sweeps across the name once it is spelled
  c.extra += `@keyframes sweep{0%,55%{transform:translateX(-200px);opacity:0}60%{opacity:.5}88%{transform:translateX(${cols * step + 60}px);opacity:0}100%{transform:translateX(${cols * step + 60}px);opacity:0}}.sw{animation:sweep ${T}s linear 1 both}`;
  c.add(`<defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><clipPath id="cl"><rect x="${n2(gx)}" y="${gy}" width="${n2(cols * step)}" height="${n2(rows * step)}"/></clipPath></defs>`);
  c.add(`<g clip-path="url(#cl)"><rect x="${n2(gx)}" y="${gy}" width="140" height="${n2(rows * step)}" fill="url(#g)" opacity="0" class="sw"/></g>`);
  const bio = cfg.bio || [cfg.role], ty = gy + rows * step + 42;
  bio.forEach((line, i) => {
    const y = ty + (i === 0 ? 0 : 30 + (i - 1) * 26);
    const o = i === 0 ? { size: 24, weight: 600 } : i === 1 ? { size: 18 } : { size: 16, color: t.muted, mono: true };
    c.add(`<g class="a ${c.anim('rise', 3.6 + i * 0.2)}">${c.text(gx, y, line, o)}</g>`);
  });
  const ly = ty + 30 + (bio.length - 1) * 26;
  c.add(`<g class="a ${c.anim('rise', 3.6 + bio.length * 0.2)}">${rect(gx, ly - 13, 14, 14, t.accent, 3)}${c.text(gx + 24, ly, cfg.location, { size: 16, color: t.muted })}</g>`);
  return c;
}

// ---------- 2. about ----------

function about(t, cfg) {
  const items = cfg.about, top = 108, rowH = 50, H = top + (items.length - 1) * rowH + 44;
  const c = new Card(FULL, H, t, `About, as a git log: ${items.map(i => i.msg).join('. ')}`);
  c.add(frame(c) + title(c, 40, 56, 'about', 'git log --graph'));
  const gx = 56, y0 = top - 7, y1 = top + (items.length - 1) * rowH - 7;
  c.add(rect(gx - 2, y0, 4, y1 - y0, t.accent, 1, `class="a top ${c.anim('grow', 0.4)}" style="animation-duration:${T}s"`));
  // make the line draw over the whole build, not in one step
  c.extra += `.lineg{animation:lineg ${T}s linear 1 both}@keyframes lineg{0%,3%{transform:scaleY(0)}${n2(Math.min(((0.4 + items.length * 0.45) / T) * 100, 100))}%,100%{transform:scaleY(1)}}`;
  c.body = c.body.replace(/class="a top [^"]+" style="[^"]+"/, 'class="a top lineg"');
  items.forEach((it, i) => {
    const y = top + i * rowH, at = 0.4 + i * 0.45;
    const hash = createHash('sha1').update(it.msg).digest('hex').slice(0, 7);
    const node = i === 0 ? rect(gx - 9, y - 16, 18, 18, t.card, 4, `stroke="${t.accent}" stroke-width="3"`) : rect(gx - 9, y - 16, 18, 18, t.accent, 4);
    const m = it.msg.match(/^(\w+:)\s(.*)$/);
    const parts = [[hash + ' ', t.muted, 0, true]];
    if (i === 0) parts.push(['(HEAD -> main) ', t.accent, 600, true]);
    if (m) parts.push([m[1] + ' ', t.text, 600], [m[2], t.text]); else parts.push([it.msg, t.text]);
    c.add(`<g class="a ${c.anim('pop', at)}">${node}</g>`);
    c.add(`<g class="${c.anim('type', at + 0.05)}">${c.text(gx + 32, y, '', { size: 19, parts })}</g>`);
    c.add(`<g class="${c.anim('fade', at + 0.3)}">${c.text(FULL - 40, y, it.when, { size: 15, color: t.muted, anchor: 'end' })}</g>`);
  });
  return c;
}

// ---------- 3. stack ----------

const ICON = {
  JavaScript: 'siJavascript', TypeScript: 'siTypescript', React: 'siReact', 'Next.js': 'siNextdotjs', 'Node.js': 'siNodedotjs',
  PostgreSQL: 'siPostgresql', Python: 'siPython', Unity: 'siUnity', HTML: 'siHtml5', CSS: 'siCss', Git: 'siGit',
  'GitHub Actions': 'siGithubactions', Vercel: 'siVercel', Render: 'siRender', 'Claude API': 'siClaude', GitHub: 'siGithub', Instagram: 'siInstagram',
};
const darkish = hex => { const v = parseInt(hex, 16); return (0.3 * (v >> 16) + 0.59 * ((v >> 8) & 255) + 0.11 * (v & 255)) < 70; };
const lightish = hex => { const v = parseInt(hex, 16); return (0.3 * (v >> 16) + 0.59 * ((v >> 8) & 255) + 0.11 * (v & 255)) > 225; };

// a logo at (cx, cy), `size` px. simple-icons where it has one, a simple line icon where it doesn't
function logo(t, name, cx, cy, size) {
  const icon = si[ICON[name]];
  if (icon) {
    const fill = darkish(icon.hex) && !t.flip ? t.text : lightish(icon.hex) && t.flip ? t.text : '#' + icon.hex;
    return `<g transform="translate(${n2(cx - size / 2)} ${n2(cy - size / 2)}) scale(${n2(size / 24)})"><path d="${icon.path}" fill="${fill}"/></g>`;
  }
  const s = size / 2;
  if (name === 'C#') return `<g transform="translate(${cx} ${cy})" fill="none" stroke="#9B4F96" stroke-width="2.4" stroke-linejoin="round"><polygon points="0,${-s} ${s * 0.87},${-s / 2} ${s * 0.87},${s / 2} 0,${s} ${-s * 0.87},${s / 2} ${-s * 0.87},${-s / 2}"/><text x="0" y="${n2(s * 0.35)}" font-size="${n2(s * 0.95)}" font-weight="700" fill="#9B4F96" stroke="none" text-anchor="middle">C#</text></g>`;
  if (name === 'LinkedIn') return `<g transform="translate(${n2(cx - s)} ${n2(cy - s)})">${rect(0, 0, size, size, '#0A66C2', size * 0.15)}<text x="${n2(s)}" y="${n2(size * 0.74)}" font-size="${n2(size * 0.62)}" font-weight="700" fill="#fff" text-anchor="middle">in</text></g>`;
  if (name === 'Website') return `<g transform="translate(${cx} ${cy})" fill="none" stroke="${t.accent}" stroke-width="2.2"><circle r="${n2(s * 0.92)}"/><ellipse rx="${n2(s * 0.4)}" ry="${n2(s * 0.92)}"/><line x1="${n2(-s * 0.92)}" x2="${n2(s * 0.92)}"/><path d="M${n2(-s * 0.8)} ${n2(-s * 0.45)}H${n2(s * 0.8)}M${n2(-s * 0.8)} ${n2(s * 0.45)}H${n2(s * 0.8)}"/></g>`;
  if (name === 'Email') return `<g transform="translate(${n2(cx - s)} ${n2(cy - s * 0.7)})" fill="none" stroke="${t.text}" stroke-width="2.2">${rect(0, 0, size, size * 0.7, 'none', 3, `stroke="${t.text}" stroke-width="2.2"`)}<polyline points="0,0 ${s},${n2(size * 0.4)} ${size},0"/></g>`;
  return rect(cx - s, cy - s, size, size, t.accent, 4);
}

function stack(t, cfg) {
  const names = cfg.stack.slice(0, 16), per = 8, tw = 138, th = 130, gap = 14, rows = Math.ceil(names.length / per);
  const H = 92 + rows * (th + gap) + 26;
  const c = new Card(FULL, H, t, `Stack: ${names.join(', ')}`);
  c.add(frame(c) + title(c, 40, 56, 'stack', `ls ~/stack | wc -l  ${names.length}`));
  const ox = (FULL - (per * tw + (per - 1) * gap)) / 2;
  names.forEach((n, i) => {
    const x = ox + (i % per) * (tw + gap), y = 92 + Math.floor(i / per) * (th + gap);
    if (n === 'C#' || n === 'LinkedIn' || n === 'Email') [...(n === 'C#' ? 'C#' : n === 'LinkedIn' ? 'in' : '')].forEach(ch => c.chars.add(ch));
    c.add(`<g class="a ${c.anim('flip', 0.4 + i * 0.16)}">${rect(x, y, tw, th, t.sq[0], 6, `stroke="${t.border}"`)}${logo(t, n, x + tw / 2, y + 52, 46)}${c.text(x + tw / 2, y + 110, n, { size: n.length > 12 ? 13 : 15, weight: 600, anchor: 'middle' })}</g>`);
  });
  return c;
}

// ---------- 4. stats and 5. languages (half width) ----------

function stats(t, d) {
  const H = 440, est = d.estimated || [];
  const bars = [['commits', d.commits, 'commits'], ['PRs', d.pullRequests, 'pullRequests'], ['issues', d.issues, 'issues'], ['stars', d.stars], ['repos', d.publicRepos]];
  const c = new Card(HALF, H, t, `Stats this year: ${bars.map(b => `${b[1]} ${b[0]}`).join(', ')}${est.length ? ' (commits, PRs and issues estimated)' : ''}`);
  c.add(frame(c) + title(c, 36, 56, 'stats', 'this year'));
  if (est.length) c.add(rect(HALF - 136, 34, 100, 28, t.sq[0], 14, `stroke="${t.border}"`) + c.text(HALF - 86, 53, 'estimate', { size: 13, color: t.muted, anchor: 'middle' }));
  const max = Math.max(...bars.map(b => b[1]), 1), base = 378, blk = 13, gapb = 3, bw = 80, step = 112, ox = 36;
  bars.forEach(([name, v, key], i) => {
    const n = Math.max(1, Math.round(1 + (Math.log10(v + 1) / Math.log10(max + 1)) * 15));
    const x = ox + i * step;
    for (let r = 0; r < n; r++) {
      const fromTop = n - 1 - r;
      const fill = fromTop === 0 ? t.hot : fromTop < 3 ? t.sq[3] : t.sq[2];
      c.add(rect(x, base - (r + 1) * (blk + gapb), bw, blk, fill, 2.5, `class="a ${c.anim('drop', 0.4 + i * 0.25 + r * 0.06)}"`));
    }
    c.add(`<g class="${c.anim('fade', 0.5 + i * 0.25 + n * 0.06)}">${c.text(x + bw / 2, base - n * (blk + gapb) - 12, v.toLocaleString('en-US') + (est.includes(key) ? '~' : ''), { size: 22, weight: 600, anchor: 'middle' })}</g>`);
    c.add(c.text(x + bw / 2, base + 30, name, { size: 15, color: t.muted, anchor: 'middle' }));
  });
  return c;
}

function languages(t, d, cfg) {
  const hide = new Set(cfg.hideLanguages || []);
  const entries = Object.entries(d.languages).filter(([k]) => !hide.has(k)).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((a, e) => a + e[1], 0) || 1;
  const top = entries.slice(0, 4).map(([k, v]) => [k, v / total]);
  const rest = 1 - top.reduce((a, e) => a + e[1], 0);
  if (rest > 0.0005) top.push(['other', rest]);
  const c = new Card(HALF, 440, t, `Languages: ${top.map(([k, p]) => `${k} ${(p * 100).toFixed(1)}%`).join(', ')}`);
  c.add(frame(c) + title(c, 36, 56, 'languages', ''));
  const counts = top.map(([, p]) => Math.max(1, Math.round(p * 100)));
  counts[0] -= counts.reduce((a, b) => a + b, 0) - 100;
  const shades = [t.sq[3], t.text, t.sq[2], t.sq[1], t.muted];
  const cells = counts.flatMap((n, i) => Array(n).fill(i));
  const cs = 26, g = 4, ox = 36, oy = 92;
  cells.forEach((li, k) => {
    const col = k % 10, row = Math.floor(k / 10);
    c.add(rect(ox + col * (cs + g), oy + row * (cs + g), cs, cs, t.sq[0], 4));
    c.add(rect(ox + col * (cs + g), oy + row * (cs + g), cs, cs, shades[li], 4, `class="a ${c.anim('pop', 0.4 + k * 0.035)}"`));
  });
  top.forEach(([name, p], i) => {
    const y = 120 + i * 44, x = 370;
    c.add(`<g class="${c.anim('fade', 0.6 + i * 0.3)}">${rect(x, y - 15, 16, 16, shades[i], 3)}${c.text(x + 28, y, name.length > 11 ? name.slice(0, 10) + '.' : name, { size: 17 })}${c.text(HALF - 36, y, `${(p * 100).toFixed(1)}%`, { size: 16, color: t.muted, anchor: 'end' })}</g>`);
  });
  return c;
}

// ---------- 8. links ----------

function linkButton(t, name, i) {
  const c = new Card(300, 92, t, name);
  c.add(frame(c));
  const tw = name.length * 12 + 40, x0 = (300 - tw) / 2;
  if (name === 'LinkedIn') ['i', 'n'].forEach(ch => c.chars.add(ch));
  c.add(`<g class="a ${c.anim('pop', 0.3 + i * 0.15)}">${logo(t, name, x0 + 14, 40, 28)}</g>`);
  c.add(c.text(x0 + 40, 48, name, { size: 20, weight: 600 }));
  for (let k = 0; k < 10; k++) c.add(rect(x0 + 40 + k * 11, 62, 8, 5, t.accent, 1.5, `class="a ${c.anim('fade', 0.5 + i * 0.15 + k * 0.06)}"`));
  return c;
}

// ---------- 9. footer ----------

function footer(t, d) {
  const c = new Card(FULL, 200, t, 'git push origin main. Everything up-to-date.');
  const total = d.contributions.toLocaleString('en-US');
  c.add(frame(c));
  c.add(`<g class="${c.anim('type', 0.2)}">${c.text(40, 60, '', { size: 22, weight: 600, parts: [['$ ', t.accent, 600], ['git push origin main', t.text, 600]], mono: true })}</g>`);
  c.add(`<g class="${c.anim('fade', 0.8)}">${c.text(40, 96, `Writing objects: 100% (${total}/${total}), done.`, { size: 17, color: t.muted, mono: true })}</g>`);
  const n = 64, step = (FULL - 80) / n;
  for (let i = 0; i < n; i++) {
    c.add(rect(40 + i * step, 116, step - 4, 18, t.sq[0], 3));
    c.add(rect(40 + i * step, 116, step - 4, 18, i > n * 0.85 ? t.hot : t.sq[3], 3, `class="${c.anim('fade', 1.0 + i * 0.045)}"`));
  }
  c.add(`<g class="${c.anim('rise', 1.0 + n * 0.045 + 0.2)}">${c.text(40, 170, 'Everything up-to-date', { size: 18, weight: 600, color: t.text, mono: true })}</g>`);
  return c;
}

// ---------- README ----------

function readme(cfg) {
  const pic = (name, alt, width, link) => {
    const p = `<picture><source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg"><img src="profile/cards/${name}-dark.svg" alt="${esc(alt)}" width="${width}"></picture>`;
    return link ? `<a href="${link}">${p}</a>` : p;
  };
  return [
    '<div align="center">', '',
    pic('header', `${cfg.fullName}. ${(cfg.bio || [cfg.role]).join(' | ')}. ${cfg.location}.`, '100%'), '',
    pic('about', 'About me, as a git log', '100%'), '',
    pic('stack', `My stack: ${cfg.stack.join(', ')}`, '100%'), '',
    pic('stats', 'My GitHub stats this year', '49%') + '\n' + pic('languages', 'The languages in my public repos', '49%'), '',
    cfg.links.map(l => pic(`link-${l.name.toLowerCase()}`, l.name, '23%', l.url)).join('\n'), '',
    pic('footer', 'git push origin main. Everything up-to-date.', '100%'), '',
    '</div>', '',
  ].join('\n');
}

// ---------- main ----------

const exists = p => access(p).then(() => true, () => false);
const cfg = JSON.parse(await readFile(path.join(DIR, 'config.json'), 'utf8'));
const portrait = JSON.parse(await readFile(path.join(DIR, 'portrait.json'), 'utf8'));
const fetched = path.join(DIR, 'data', 'github.json');
const d = JSON.parse(await readFile((await exists(fetched)) ? fetched : path.join(DIR, 'snapshot.json'), 'utf8'));

await mkdir(path.join(DIR, 'cards'), { recursive: true });
for (const [mode, t] of Object.entries(THEMES)) {
  seed = 11;
  const cards = {
    header: header(t, cfg, portrait), about: about(t, cfg), stack: stack(t, cfg),
    stats: stats(t, d), languages: languages(t, d, cfg), footer: footer(t, d),
  };
  cfg.links.forEach((l, i) => { cards[`link-${l.name.toLowerCase()}`] = linkButton(t, l.name, i); });
  for (const [name, c] of Object.entries(cards)) await writeFile(path.join(DIR, 'cards', `${name}-${mode}.svg`), await finish(c));
}
await writeFile(path.join(ROOT, 'README.md'), readme(cfg));
console.log(`Cards drawn for ${cfg.username} from ${(await exists(fetched)) ? 'fetched data' : 'snapshot.json'}.`);
