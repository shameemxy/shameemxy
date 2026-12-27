// Draws the profile README artwork: hero and telemetry cards, dark and light.
// Plain Node 20+, no packages. Writes to dist/.
//
// Nothing here uses a font. Labels are a hand-made pixel font drawn as <rect>s,
// and the wordmark is a set of letter outlines drawn for this repo.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DISPLAY_NAME = 'SHAMEEM MUHAMMED'; // one word per wordmark line; letters: A D E H M S U
const LOGIN = 'shameemxy';
const PLACE = 'MANGALORE · IN';
// The live sites the README links to. Each one that answers 200 is counted.
const VERCEL_SITES = ['https://dermaaiapp.vercel.app', 'https://icelog.vercel.app', 'https://shameemxy.vercel.app'];

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist');
const FALLBACK = join(ROOT, 'scripts', 'profile-fallback.json');

/* ------------------------------------------------------------------ data -- */

const istDate = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

async function gql(query, variables) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set');
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'profile-svgs' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`GitHub API answered ${res.status}`);
  const json = await res.json();
  if (json.errors || !json.data?.user) throw new Error(`GitHub API error: ${json.errors?.[0]?.message ?? 'no user'}`);
  return json.data.user;
}

// Languages GitHub Linguist types as markup, data or prose. They are left out,
// and the percentages are shares of the programming-language bytes only.
const NOT_PROGRAMMING = new Set([
  'HTML', 'CSS', 'SCSS', 'Sass', 'Less', 'Stylus', 'Jupyter Notebook', 'Markdown', 'MDX', 'TeX', 'Vue', 'Svelte', 'Astro',
  'EJS', 'Pug', 'Handlebars', 'Mustache', 'Jinja', 'Blade', 'Twig', 'Liquid', 'Haml', 'Slim', 'XSLT', 'Roff', 'Rich Text Format',
  'SVG', 'JSON', 'YAML', 'TOML', 'XML', 'CSV', 'SQL', 'GraphQL', 'Prisma', 'reStructuredText', 'AsciiDoc', 'Text',
]);

// A site that cannot be reached at all is tried twice. If it still cannot, the
// last published count is kept, so a network blip never lowers the number.
async function liveSites() {
  const check = async (url) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'profile-svgs' } });
        return res.status === 200;
      } catch { /* try once more */ }
    }
    return null;
  };
  const results = await Promise.all(VERCEL_SITES.map(check));
  const up = results.filter((r) => r === true).length;
  if (!results.includes(null)) return up;
  const previous = await lastGood();
  if (!previous) throw new Error('a site could not be checked and there is no earlier count');
  return Math.max(up, Math.min(previous.liveApps, VERCEL_SITES.length));
}

// Merged pull requests he opened, in public repositories only.
async function mergedPullRequests() {
  let cursor = null;
  let count = 0;
  do {
    const page = await gql(
      `query($login:String!,$cursor:String){ user(login:$login){
        pullRequests(states:MERGED, first:100, after:$cursor){
          pageInfo{ hasNextPage endCursor } nodes{ repository{ isPrivate } } }
      } }`,
      { login: LOGIN, cursor },
    );
    count += page.pullRequests.nodes.filter((p) => !p.repository.isPrivate).length;
    cursor = page.pullRequests.pageInfo.hasNextPage ? page.pullRequests.pageInfo.endCursor : null;
  } while (cursor);
  return count;
}

async function fetchStats() {
  const now = new Date();

  // Commits in the past 12 months, public repositories only, so the number is
  // the same whichever token runs this.
  const base = await gql(
    `query($login:String!){ user(login:$login){
      all: repositories(privacy:PUBLIC, ownerAffiliations:OWNER){ totalCount }
      contributionsCollection{ commitContributionsByRepository(maxRepositories:100){
        repository{ isPrivate } contributions{ totalCount } } }
    } }`,
    { login: LOGIN },
  );
  const commits = base.contributionsCollection.commitContributionsByRepository
    .filter((r) => !r.repository.isPrivate)
    .reduce((sum, r) => sum + r.contributions.totalCount, 0);

  // Languages (by bytes) and the latest push: public, non-fork repositories.
  // The profile repository is left out, or this script would count itself.
  const repos = [];
  let cursor = null;
  do {
    const page = await gql(
      `query($login:String!,$cursor:String){ user(login:$login){
        repositories(first:100, after:$cursor, privacy:PUBLIC, isFork:false, ownerAffiliations:OWNER,
                     orderBy:{field:PUSHED_AT, direction:DESC}){
          pageInfo{ hasNextPage endCursor }
          nodes{ name languages(first:20){ edges{ size node{ name } } } } }
      } }`,
      { login: LOGIN, cursor },
    );
    repos.push(...page.repositories.nodes);
    cursor = page.repositories.pageInfo.hasNextPage ? page.repositories.pageInfo.endCursor : null;
  } while (cursor);

  const own = repos.filter((r) => r.name.toLowerCase() !== LOGIN.toLowerCase());
  const bytes = new Map();
  for (const r of own) for (const e of r.languages.edges) if (!NOT_PROGRAMMING.has(e.node.name)) bytes.set(e.node.name, (bytes.get(e.node.name) ?? 0) + e.size);
  const total = [...bytes.values()].reduce((a, b) => a + b, 0);
  if (!total || !own.length) throw new Error('no public code found');
  const languages = [...bytes]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, size]) => ({ name, percent: Math.round((size / total) * 1000) / 10 }));

  return {
    syncedDate: istDate(now),
    commits,
    publicRepos: base.all.totalCount,
    liveApps: await liveSites(),
    mergedPRs: await mergedPullRequests(),
    languages,
    latestRepo: own[0].name,
  };
}

const usable = (s) =>
  s &&
  /^\d{4}-\d{2}-\d{2}$/.test(s.syncedDate) &&
  ['publicRepos', 'liveApps', 'mergedPRs', 'commits'].every((k) => Number.isInteger(s[k]) && s[k] >= 0) &&
  Array.isArray(s.languages) &&
  s.languages.length > 0 &&
  s.languages.every((l) => typeof l.name === 'string' && Number.isFinite(l.percent)) &&
  typeof s.latestRepo === 'string';

// Last good values: the published stats.json first, then the committed file.
// They keep their own sync date.
async function lastGood() {
  const sources = [
    ['published stats.json', async () => {
      if (process.env.PROFILE_STATS) {
        try { return JSON.parse(readFileSync(process.env.PROFILE_STATS, 'utf8')); } catch { /* try the web copy */ }
      }
      const res = await fetch(`https://raw.githubusercontent.com/${LOGIN}/${LOGIN}/output/stats.json`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    }],
    ['scripts/profile-fallback.json', async () => JSON.parse(readFileSync(FALLBACK, 'utf8'))],
  ];
  for (const [label, read] of sources) {
    try {
      const stats = await read();
      if (usable(stats)) {
        console.log(`Using last good values from ${label} (synced ${stats.syncedDate})`);
        return stats;
      }
    } catch { /* next source */ }
  }
  return null;
}

/* ------------------------------------------------------------ pixel font -- */

// Seven rows per glyph. Width is whatever the rows are.
const GLYPHS = Object.fromEntries(
  Object.entries({
    A: '.##.|#..#|#..#|####|#..#|#..#|#..#', B: '###.|#..#|#..#|###.|#..#|#..#|###.',
    C: '.###|#...|#...|#...|#...|#...|.###', D: '###.|#..#|#..#|#..#|#..#|#..#|###.',
    E: '####|#...|#...|###.|#...|#...|####', F: '####|#...|#...|###.|#...|#...|#...',
    G: '.###|#...|#...|#.##|#..#|#..#|.###', H: '#..#|#..#|#..#|####|#..#|#..#|#..#',
    I: '###|.#.|.#.|.#.|.#.|.#.|###', J: '..##|...#|...#|...#|...#|#..#|.##.',
    K: '#..#|#..#|#.#.|##..|#.#.|#..#|#..#', L: '#...|#...|#...|#...|#...|#...|####',
    M: '#...#|##.##|#.#.#|#.#.#|#...#|#...#|#...#', N: '#..#|##.#|##.#|#.##|#.##|#..#|#..#',
    O: '.##.|#..#|#..#|#..#|#..#|#..#|.##.', P: '###.|#..#|#..#|###.|#...|#...|#...',
    Q: '.##.|#..#|#..#|#..#|#..#|#.#.|.#.#', R: '###.|#..#|#..#|###.|#.#.|#..#|#..#',
    S: '.###|#...|#...|.##.|...#|...#|###.', T: '#####|..#..|..#..|..#..|..#..|..#..|..#..',
    U: '#..#|#..#|#..#|#..#|#..#|#..#|####', V: '#...#|#...#|#...#|#...#|.#.#.|.#.#.|..#..',
    W: '#...#|#...#|#...#|#.#.#|#.#.#|##.##|#...#', X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
    Y: '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..', Z: '####|...#|..#.|.#..|#...|#...|####',
    0: '.##.|#..#|#..#|#..#|#..#|#..#|.##.', 1: '.#.|##.|.#.|.#.|.#.|.#.|###',
    2: '.##.|#..#|...#|..#.|.#..|#...|####', 3: '###.|...#|...#|.##.|...#|...#|###.',
    4: '#..#|#..#|#..#|####|...#|...#|...#', 5: '####|#...|#...|###.|...#|...#|###.',
    6: '.##.|#...|#...|###.|#..#|#..#|.##.', 7: '####|...#|...#|..#.|.#..|.#..|.#..',
    8: '.##.|#..#|#..#|.##.|#..#|#..#|.##.', 9: '.##.|#..#|#..#|.###|...#|...#|.##.',
    ' ': '..|..|..|..|..|..|..', '.': '.|.|.|.|.|.|#', ',': '..|..|..|..|..|.#|#.',
    ':': '.|.|#|.|.|#|.', '·': '.|.|.|#|.|.|.', '-': '...|...|...|###|...|...|...',
    _: '....|....|....|....|....|....|####', '/': '...#|...#|..#.|.##.|.#..|#...|#...',
    '>': '#...|.#..|..#.|...#|..#.|.#..|#...', '<': '...#|..#.|.#..|#...|.#..|..#.|...#',
    '%': '##..#|##.#.|...#.|..#..|.#...|.#.##|#..##', '+': '...|...|.#.|###|.#.|...|...',
    '#': '.....|.#.#.|#####|.#.#.|#####|.#.#.|.....', '?': '.##.|#..#|...#|..#.|.#..|....|.#..',
    '@': '.###.|#...#|#.###|#.#.#|#.###|#....|.####',
      // lowercase, for the handle only; y drops two rows below the line
    a: '....|....|.##.|...#|.###|#..#|.###', e: '....|....|.##.|#..#|####|#...|.###',
    h: '#...|#...|###.|#..#|#..#|#..#|#..#', m: '.....|.....|##.#.|#.#.#|#.#.#|#.#.#|#.#.#',
    s: '....|....|.###|#...|.##.|...#|###.', x: '.....|.....|#...#|.#.#.|..#..|.#.#.|#...#',
    y: '....|....|#..#|#..#|#..#|#..#|.###|...#|.##.',
  }).map(([ch, rows]) => [ch, rows.split('|')]),
);

const n = (v) => Math.round(v * 100) / 100;
const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const glyph = (ch) => GLYPHS[ch] ?? GLYPHS['?'];
const chars = (s, keepCase) => [...(keepCase ? String(s) : String(s).toUpperCase())];
const textWidth = (s, u, keepCase) => chars(s, keepCase).reduce((w, c) => w + (glyph(c)[0].length + 1) * u, 0) - u;

const rect = (x, y, w, h, extra = '') => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${extra}/>`;

// One path for a set of cells; neighbours in a row are merged.
function cells(rows, x, y, u, pick = (c) => c === '#') {
  let d = '';
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c += 1) {
      if (!pick(row[c])) continue;
      let end = c;
      while (end + 1 < row.length && pick(row[end + 1])) end += 1;
      d += `M${n(x + c * u)} ${n(y + r * u)}h${n((end - c + 1) * u)}v${u}h${n(-(end - c + 1) * u)}z`;
      c = end;
    }
  });
  return d;
}

function text(s, x, y, u, fill, keepCase) {
  let d = '';
  let cx = x;
  for (const ch of chars(s, keepCase)) {
    d += cells(glyph(ch), cx, y, u);
    cx += (glyph(ch)[0].length + 1) * u;
  }
  return `<path class="tx" fill="${fill}" shape-rendering="crispEdges" d="${d}"/>`;
}

// LED style: every lit cell is its own dot.
function dots(s, x, y, u, fill) {
  let out = '';
  let cx = x;
  for (const ch of chars(s)) {
    glyph(ch).forEach((row, r) => [...row].forEach((c, i) => {
      if (c === '#') out += `M${cx + i * u} ${y + r * u}h${u - 1}v${u - 1}h${1 - u}z`;
    }));
    cx += (glyph(ch)[0].length + 1) * u;
  }
  return `<path class="tx num" fill="${fill}" shape-rendering="crispEdges" d="${out}"/>`;
}

function fit(s, u, max) {
  if (textWidth(s, u) <= max) return s;
  let t = s;
  while (t.length > 1 && textWidth(`${t}...`, u) > max) t = t.slice(0, -1);
  return `${t}...`;
}

/* -------------------------------------------------------------- wordmark -- */

// Letter outlines on a 100 unit cap height: wide, flat, with cut corners.
const LETTERS = {
  S: { w: 96, d: 'M18 0H96V23H26V38H78L96 56V82L78 100H0V77H70V62H18L0 44V18Z' },
  H: { w: 96, d: 'M0 0H26V38H70V0H96V100H70V62H26V100H0Z' },
  A: { w: 100, d: 'M0 100V22L22 0H78L100 22V100H74V74H26V100ZM26 24V51H74V24Z' },
  M: { w: 116, d: 'M0 100V0H32L58 36L84 0H116V100H91V35L68 67H48L25 35V100Z' },
  E: { w: 86, d: 'M18 0H86V23H26V38H76V62H26V77H86V100H18L0 82V18Z' },
  U: { w: 96, d: 'M0 0H26V76H70V0H96V80L76 100H20L0 80Z' },
  D: { w: 100, d: 'M0 0H72L100 28V72L72 100H0ZM26 24V76H62L74 64V36L62 24Z' },
};
const TRACK = 15;

function wordPath(word) {
  let x = 0;
  const parts = [];
  for (const ch of word) {
    const g = LETTERS[ch];
    if (!g) throw new Error(`no wordmark letter for "${ch}"`);
    parts.push({ x, d: g.d });
    x += g.w + TRACK;
  }
  return { width: x - TRACK, parts };
}

/* ---------------------------------------------------------------- themes -- */

const THEMES = {
  dark: {
    bg: '#090C10', bg2: '#11161D', ink: '#FFFFFF', soft: '#C9D1D9', mute: '#9DA7B1', rule: '#21262D',
    accent: '#7CFF6B', accent2: '#39E58C', pale: '#B8FF9E', grid: '#C9D1D9', gridAlpha: 0.07,
    border: ['#C9D1D9', '#30363D', '#6E7681'],
    // bright sky, hard horizon, dark ground, bounce light
    chrome: [[0, '#FFFFFF'], [0.2, '#F0F3F6'], [0.4, '#9DA7B1'], [0.52, '#6E7681'], [0.52, '#15191F'], [0.64, '#2B323B'], [0.82, '#8B949E'], [0.93, '#FFFFFF'], [1, '#8B949E']],
    edge: [[0, '#FFFFFF'], [0.5, '#8B949E'], [1, '#C9D1D9']],
    depth: '#000000', sweep: '#FFFFFF', reflect: 0.42, glow: 0.34,
    lang: ['#7CFF6B', '#C9D1D9', '#1F9D5B', '#6E7681'],
    rimGlass: [[0, '#FFFFFF'], [0.35, '#8B949E'], [0.55, '#F0F3F6'], [0.75, '#6E7681'], [1, '#C9D1D9']], glassShade: '#6E7681', liquid: '#39E58C', liquid2: '#1FAF63', liquid3: '#7CFF6B', ice: '#DDFFD6',
  },
  light: {
    bg: '#F6F8FA', bg2: '#FFFFFF', ink: '#1F2328', soft: '#424A53', mute: '#3D444D', rule: '#D0D7DE',
    accent: '#15803D', accent2: '#22C55E', pale: '#15803D', grid: '#1F2328', gridAlpha: 0.08,
    border: ['#8C959F', '#D0D7DE', '#8C959F'],
    chrome: [[0, '#8C959F'], [0.14, '#59636E'], [0.4, '#2D333B'], [0.52, '#1F2328'], [0.52, '#07090B'], [0.66, '#1F2328'], [0.83, '#6E7781'], [0.92, '#AFB8C1'], [1, '#424A53']],
    edge: [[0, '#424A53'], [0.5, '#1F2328'], [1, '#59636E']],
    depth: '#AFB8C1', sweep: '#FFFFFF', reflect: 0.5, glow: 0.2,
    lang: ['#0F5C2E', '#1F2328', '#16A34A', '#6E7781'],
    rimGlass: [[0, '#8C959F'], [0.35, '#1F2328'], [0.55, '#8C959F'], [0.75, '#2D333B'], [1, '#59636E']], glassShade: '#AFB8C1', liquid: '#22C55E', liquid2: '#15803D', liquid3: '#4ADE80', ice: '#E9FCEB',
  },
};

const stops = (list) => list.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('');

function frame(w, h, t, title, desc, defs, style, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="t d">
<title id="t">${xml(title)}</title>
<desc id="d">${xml(desc)}</desc>
<defs>
<linearGradient id="panel" x1="0" y1="0" x2="0" y2="1">${stops([[0, t.bg2], [1, t.bg]])}</linearGradient>
<linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">${stops([[0, t.border[0]], [0.45, t.border[1]], [1, t.border[2]]])}</linearGradient>
<pattern id="grid" width="6" height="6" patternUnits="userSpaceOnUse"><rect x="2" y="2" width="2" height="2" fill="${t.grid}" fill-opacity="${t.gridAlpha}"/></pattern>
${defs}
</defs>
<style>${style}</style>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="10" fill="url(#panel)"/>
${body}
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="10" fill="none" stroke="url(#rim)"/>
</svg>
`;
}

/* ------------------------------------------------------------------ hero -- */

// The jar from the avatar. o outline, h highlight, s straw, t straw stripe,
// m mint, n mint shade, i ice, k ice edge, g liquid, d deep liquid, b bright.
const MOJITO = [
  '.................st...',
  '................ts....',
  '...............st.....',
  '......mm......ts......',
  '.....mmnm....st.......',
  '....mnmmm.mmts........',
  '.....mmnmmnmst........',
  '...ooooommnsoooooo....',
  '..oh..n..mts......o...',
  '...oooooostoooooooo...',
  '...oh....ts.......o...',
  '..oh....st.........o..',
  '.oh....ts...........o.',
  '.ohgggstgkkkkgggggggo.',
  '.ohggtsggkiikgggggggo.',
  '.ohggstggkiikggkkkkgo.',
  '.ohgtsgggkkkkggkiikgo.',
  '.ohgstgggggggggkiikgo.',
  '.ohgsggkkkkgggbkkkkgo.',
  '.ohgggbkiikgggggggggo.',
  '.ohggggkiikggggggggdo.',
  '.ohggggkkkkggkkkkggdo.',
  '.ohgggggggggbkiikgddo.',
  '.ohggggkkkggbkiikgddo.',
  '.ohgggbkikgggkkkkdddo.',
  '.ohddggkkkgggggddddoo.',
  '.ohddddddggggdddddddo.',
  '.ooddddddddddddddddoo.',
  '..oooddddddddddddooo..',
  '....oooooooooooooo....',
];
const LEAF = ['.....##', '...####', '..##.##', '.##.###', '.#.###.', '.####..', '#......'];

function sprite(map, x, y, u, colors) {
  return Object.entries(colors)
    .map(([key, fill]) => `<path fill="${fill}" d="${cells(map, x, y, u, (c) => c === key)}"/>`)
    .join('');
}

// Fixed pseudo-random specks, like the dust behind the avatar.
function specks(w, h, count) {
  let seed = 7;
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let out = '';
  for (let i = 0; i < count; i += 1) {
    const x = Math.floor(rand() * (w - 24)) + 12;
    const y = Math.floor(rand() * (h - 24)) + 12;
    const size = rand() > 0.85 ? 3 : 2;
    out += rect(x, y, size, size, ` fill="#C9D1D9" fill-opacity="${n(0.12 + rand() * 0.3)}"`);
  }
  return `<g shape-rendering="crispEdges">${out}</g>`;
}

function hero(stats, mode) {
  const t = THEMES[mode];
  const W = 850;
  const H = 326;
  const X = 28;
  const lines = DISPLAY_NAME.split(' ').map(wordPath);
  // Wider than tall: horizontal and vertical scale differ on purpose.
  const sx = Math.min(0.62, 590 / Math.max(...lines.map((l) => l.width)));
  const sy = 0.66;
  const cap = 100 * sy;
  const tops = [22, 22 + cap + 16];

  let defs = '';
  let word = '';
  let clip = '';
  lines.forEach((line, i) => {
    const place = `translate(${X} ${n(tops[i])}) scale(${Math.round(sx * 1000) / 1000} ${sy})`;
    const paths = line.parts.map((p) => `<path transform="translate(${p.x} 0)" d="${p.d}"/>`).join('');
    defs += `<linearGradient id="chrome${i}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">${stops(t.chrome)}</linearGradient>
<linearGradient id="edge${i}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">${stops(t.edge)}</linearGradient>
<g id="line${i}">${paths}</g>`;
    clip += line.parts.map((p) => `<path transform="${place} translate(${p.x} 0)" d="${p.d}" clip-rule="evenodd"/>`).join('');
    word += `<g transform="${place}" fill-rule="evenodd">
<use href="#line${i}" x="3" y="6" fill="${t.depth}"/>
<use href="#line${i}" fill="url(#chrome${i})" stroke="url(#edge${i})" stroke-width="2.2"/>
</g>`;
  });

  // Jar position: whole pixels, unit 6.
  const u = 6;
  const jx = 672;
  const jy = 18;
  defs += `<linearGradient id="glass" gradientUnits="userSpaceOnUse" x1="0" y1="${jy + 42}" x2="0" y2="${jy + 180}">${stops(t.rimGlass)}</linearGradient>`;
  defs += `<clipPath id="word">${clip}</clipPath>
<linearGradient id="shine" x1="0" y1="0" x2="1" y2="0">${stops([[0, t.sweep, 0], [0.32, t.sweep, 0.14], [0.5, t.sweep, 0.34], [0.6, t.sweep, 0.08], [0.68, t.sweep, mode === 'dark' ? 0.72 : 0.5], [0.73, t.sweep, 0.05], [1, t.sweep, 0]])}</linearGradient>
<linearGradient id="bounce" gradientUnits="userSpaceOnUse" x1="250" y1="0" x2="630" y2="0">${stops([[0, t.accent, 0], [1, t.accent, t.reflect]])}</linearGradient>
<radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">${stops([[0, t.accent2, t.glow], [0.55, t.accent2, t.glow * 0.45], [1, t.accent2, 0]])}</radialGradient>`;

  // Green light from the jar on the lower half of the letters.
  const bounce = `<g clip-path="url(#word)">${tops.map((y) => rect(X, y + cap * 0.56, 620, cap * 0.44, ' fill="url(#bounce)"')).join('')}</g>`;
  const sweep = `<g clip-path="url(#word)"><g transform="skewX(-22)"><rect class="sweep" x="-220" y="0" width="160" height="190" fill="url(#shine)"/></g></g>`;

  const jar = `<ellipse cx="${jx + 66}" cy="${jy + 120}" rx="${mode === 'dark' ? 150 : 120}" ry="112" fill="url(#glow)"/>
<g shape-rendering="crispEdges">
${rect(jx + 3 * u, jy + 10 * u, 15 * u, 3 * u, ` fill="${t.liquid}" fill-opacity="0.1"`)}
${sprite(MOJITO, jx, jy, u, { g: t.liquid, d: t.liquid2, b: t.liquid3, i: t.ice, k: t.liquid3, o: 'url(#glass)', h: mode === 'dark' ? '#FFFFFF' : '#8C959F', s: t.ink, t: t.glassShade, m: mode === 'dark' ? t.accent : t.accent2, n: t.accent === t.pale ? t.liquid2 : t.liquid })}
<g fill="${mode === 'dark' ? '#FFFFFF' : '#F0FFF2'}">
${rect(jx + 6 * u, jy + 24 * u, u, u, ' class="bubble b1"')}
${rect(jx + 17 * u, jy + 14 * u, u, u, ' class="bubble b2"')}
${rect(jx + 12 * u, jy + 20 * u, u, u, ' class="bubble b3"')}
</g>
</g>`;

  // Handle row (with the place pill) and the latest push. The smallest letters
  // are 5 units per font pixel, 35 units tall: about 15px on a phone.
  const P = 5;
  const HP = 6;
  const rowY = 208;
  const handle = `@${LOGIN}`;
  const handleX = X + 68;
  const cursorX = handleX + textWidth(handle, HP, true) + 8;
  const pillX = cursorX + 36;
  const pillW = textWidth(PLACE, P) + 24;
  const prompt = `<path shape-rendering="crispEdges" fill="${t.accent2}" d="${cells(LEAF, X, rowY + 7, 4)}"/>
${text('>', X + 36, rowY + 4, P, t.accent)}
${text(handle, handleX, rowY, HP, t.ink, true)}
${rect(cursorX, rowY, 18, 42, ` class="cursor" fill="${t.accent}" shape-rendering="crispEdges"`)}
<rect x="${pillX + 0.5}" y="${rowY - 2.5}" width="${pillW}" height="47" rx="7" fill="${t.bg}" stroke="url(#rim)"/>
${text(PLACE, pillX + 12, rowY + 4, P, t.soft)}`;

  const label = 'LATEST PUSH';
  const tickerY = 270;
  const repoX = X + textWidth(label, P) + 48;
  const ticker = `${text(label, X, tickerY, P, t.mute)}
${text('>', repoX - 30, tickerY, P, t.accent)}
${text(fit(stats.latestRepo, P, W - 24 - repoX), repoX, tickerY, P, t.accent)}`;

  const style = `
@media (prefers-reduced-motion: no-preference) {
  .sweep { animation: sweep 8s cubic-bezier(.35,.25,.65,.75) 1s infinite; }
  .cursor { animation: blink 1.1s steps(1) infinite; }
  .bubble { animation: rise 6s steps(8) infinite; }
  .b2 { animation-delay: -2s; }
  .b3 { animation-delay: -4s; }
}
@keyframes sweep { 0% { transform: translateX(0); } 26%, 100% { transform: translateX(920px); } }
@keyframes blink { 0%, 55% { opacity: 1; } 55.01%, 100% { opacity: 0; } }
@keyframes rise { 0% { transform: translateY(0); opacity: .95; } 80% { opacity: .8; } 100% { transform: translateY(-48px); opacity: 0; } }
`;

  const body = `${mode === 'dark' ? specks(W, H, 60) : ''}
${jar}
${word}
${bounce}
${sweep}
${prompt}
${ticker}`;

  return frame(W, H, t, `${DISPLAY_NAME} (@${LOGIN})`,
    `Chrome wordmark beside a pixel mojito. ${PLACE}. Latest public push: ${stats.latestRepo}.`, defs, style, body);
}

/* ------------------------------------------------------------- telemetry -- */

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const niceDate = (iso) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

function telemetry(stats, mode) {
  const t = THEMES[mode];
  const W = 850;
  const H = 500;
  const P = 5; // every label and line: 35 units tall
  const N = 10; // numerals: 70 units tall
  const tiles = [
    { x: 28, y: 18, label: 'PUBLIC REPOS', value: stats.publicRepos },
    { x: 452, y: 18, label: 'LIVE ON VERCEL', value: stats.liveApps },
    { x: 28, y: 150, label: 'MERGED PRS', value: stats.mergedPRs },
    { x: 452, y: 150, label: 'COMMITS, 12 MO', value: stats.commits },
  ];
  let top = '';
  tiles.forEach((c) => {
    top += text(c.label, c.x, c.y, P, t.mute);
    top += dots(String(c.value), c.x, c.y + 47, N, c.label.startsWith('LIVE') ? t.accent : t.ink);
  });
  const hair = (x, y, w, h) => rect(x, y, w, h, ` fill="${t.rule}" shape-rendering="crispEdges"`);
  top += hair(425, 22, 2, 238) + hair(28, 141, 794, 2) + hair(28, 275, 794, 2);

  // Language bar and legend. Every segment is named. Whole percentages are
  // rounded by largest remainder, so they always add up to 100.
  const wholes = (list) => {
    const out = list.map((l) => ({ ...l, whole: Math.floor(l.percent) }));
    let left = 100 - out.reduce((a, l) => a + l.whole, 0);
    [...out].sort((a, b) => (b.percent % 1) - (a.percent % 1)).forEach((l) => { if (left > 0) { l.whole += 1; left -= 1; } });
    return out;
  };
  const top3 = stats.languages;
  const rest = Math.round((100 - top3.reduce((a, l) => a + l.percent, 0)) * 10) / 10;
  const parts = wholes(rest >= 0.5 ? [...top3, { name: 'Other', percent: rest }] : top3);

  const lamps = 80;
  let lamp = 0;
  let acc = 0;
  let bar = '';
  let legend = '';
  parts.forEach((l, i) => {
    const color = l.name === 'Other' ? t.lang[3] : t.lang[i];
    acc += l.percent;
    const end = i === parts.length - 1 ? lamps : Math.min(lamps, Math.max(lamp + 1, Math.round((acc / 100) * lamps)));
    let d = '';
    for (; lamp < end; lamp += 1) d += `M${26 + lamp * 10} 296h8v18h-8z`;
    bar += `<path fill="${color}" d="${d}" shape-rendering="crispEdges"/>`;
    const lx = i % 2 ? 444 : 28;
    const ly = 334 + Math.floor(i / 2) * 49;
    legend += rect(lx, ly + 5, 20, 25, ` fill="${color}" shape-rendering="crispEdges"`);
    legend += text(`${l.name} ${l.whole < 1 ? '<1' : l.whole}%`, lx + 30, ly, P, t.soft);
  });

  const sync = `LAST SYNC ${niceDate(stats.syncedDate)} IST`;
  const foot = `${hair(28, 432, 794, 2)}
${rect(28, 456, 18, 18, ` class="led" fill="${t.accent2}" shape-rendering="crispEdges"`)}
${text(sync, 62, 448, P, t.mute)}`;

  const style = `
@media (prefers-reduced-motion: no-preference) {
  .led { animation: pulse 4s ease-in-out infinite; }
}
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
`;

  const names = parts.map((l) => `${l.name} ${l.whole}%`).join(', ');
  return frame(W, H, t, `GitHub activity of @${LOGIN}`,
    `${stats.publicRepos} public repositories, ${stats.liveApps} sites live on Vercel, ${stats.mergedPRs} merged public pull requests, ${stats.commits} public commits in the past 12 months. Programming languages by bytes of code: ${names}. Synced ${niceDate(stats.syncedDate)} IST.`,
    '', style, `<rect x="1" y="1" width="848" height="498" rx="9" fill="url(#grid)"/>\n${top}\n${bar}\n${legend}\n${foot}`);
}

/* ------------------------------------------------------------------ main -- */

let stats = null;
try {
  stats = await fetchStats();
  console.log('Fetched live values from GitHub');
} catch (error) {
  console.log(`Live fetch failed: ${error.message}`);
  stats = await lastGood();
}

if (!stats) {
  // Better to keep the images already published than to draw made-up numbers.
  console.log('No usable values anywhere. Nothing written.');
} else {
  mkdirSync(OUT, { recursive: true });
  const files = {
    'hero-dark.svg': hero(stats, 'dark'),
    'hero-light.svg': hero(stats, 'light'),
    'telemetry-dark.svg': telemetry(stats, 'dark'),
    'telemetry-light.svg': telemetry(stats, 'light'),
    'stats.json': `${JSON.stringify(stats, null, 2)}\n`,
  };
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(OUT, name), content);
    console.log(`${name} ${Buffer.byteLength(content)} bytes`);
  }
}
