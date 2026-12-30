// theprodkit dashboard. Reads each app's tasks.md, time log, git history and
// Claude Code and Cursor session logs. Monitor only. Listens on 127.0.0.1 only.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const { snapshot } = require('../kit.js');

const PORT = +process.env.TPK_PORT || 8690, HOME = os.homedir();
const DATA = process.env.TPK_DATA || path.join(HOME, '.theprodkit'), PUBLIC = path.join(__dirname, 'public');
const SIZE_DAYS = { S: 0.5, M: 2, L: 7.5 };          // est.: ~½ day / 2 days / 1–2 weeks
const DEFAULT_SIZE = 'M';                             // unsized tasks count as M until sized
const SESSION_WINDOW_MS = 12 * 3600e3;                // "active" = written in the last 12 h
const PACE_DAYS = 21;                                  // speed is measured over the last 3 weeks
const ALLOWED_HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];

const tilde = p => p.replace(/^~(?=$|\/)/, HOME);
const loadApps = () => JSON.parse(fs.readFileSync(path.join(DATA, 'apps.json'), 'utf8'))
  .map(a => ({ tasks: 'tasks.md', log: 'tasks.log', pinned: [], ...a, path: tilde(a.path) }));
const logPath = a => path.resolve(a.path, tilde(a.log));
const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------- tasks.md ----------
// Marks: ✅ 🟡 ⬜, or a checkbox (- [ ] / - [x]). marks 'sections' (set per app in apps.json): plain "- " lines are
// tasks too, marked by their ## section: Done → ✅, Waiting → 🟡 (and listed as waiting), anything else ⬜.
function parseTasks(md, marks) {
  const modules = [], waiting = [], nextUp = [];
  let section = '', mod = null, list = null, m, defPlat = [];   // list: the "Waiting on you" / "Next up" list being read
  for (const line of md.split('\n')) {
    if ((m = line.match(/^##\s+(.*)/)) && !line.startsWith('###')) { section = m[1].trim(); mod = null; list = null; continue; }
    if ((m = line.match(/^Platforms:\s*(.*)/i))) { defPlat = (m[1].match(/[A-Za-z]+/g) || []).map(x => PLATS[x.toLowerCase()]).filter(Boolean); continue; }
    if ((m = line.match(/^###\s+(.*)/))) { mod = { name: m[1].replace(/\s*\[(Web|Android|iOS|iPhone|Mac|Watch)\]/gi, '').trim(), section, tasks: [], plat: platTags(m[1]) }; modules.push(mod); continue; }
    if (/^\s*-\s+\*\*Waiting on/i.test(line)) { list = waiting; continue; }
    if (/^\s*-\s+\*\*Next up/i.test(line)) { list = nextUp; continue; }
    if (list) { if ((m = line.match(/^\s{2,}(?:-|\d+\.)\s+(.*)/))) { list.push(m[1]); continue; } list = null; }
    if ((m = line.match(/^-\s+\[([ xX])\]\s+(.*)/))) m = [m[0], m[1] === ' ' ? '⬜' : '✅', m[2]];
    else if (marks === 'sections' && (m = line.match(/^-\s+(?![✅🟡⬜*])(.*)/u))) {
      const st = /done|✅/i.test(section) ? '✅' : /waiting/i.test(section) ? '🟡' : '⬜';
      if (st === '🟡') waiting.push(m[1]);
      m = [m[0], st, m[1]];
    }
    else if (!(m = line.match(/^-\s+(✅|🟡|⬜)\s*(.*)/))) continue;
    if (!mod) { mod = { name: section || 'Tasks', section, tasks: [], plat: [] }; modules.push(mod); }
    let text = m[2], size = null, backend = false, next = false, own = [], t;
    while ((t = text.match(/^\[(S|M|L|B|Next|Web|Android|iOS|iPhone|Mac|Watch)\]\s*/i))) {
      if (t[1] === 'B') backend = true; else if (t[1] === 'Next') next = true; else if (/^[SML]$/.test(t[1])) size = t[1]; else own.push(PLATS[t[1].toLowerCase()]);
      text = text.slice(t[0].length);
    }
    const delegated = backend || /delegated/i.test(mod.name + ' ' + section);
    // Platform: the task's own tags, else its module's, else the file's Platforms line, else the old name rule
    // (Mac app modules Mac, Watch modules Watch, other app modules (Part A/B) iOS; backend and delegated tasks have none).
    let plat = own.length ? own : mod.plat.length ? [...mod.plat] : defPlat.length && !delegated ? [...defPlat] : null;
    if (!plat) { plat = /Mac app/i.test(mod.name) ? ['mac'] : /Watch/.test(mod.name) ? ['watch'] : (/Part [AB]/.test(section) && !delegated) ? ['ios'] : [];
    if (plat[0] === 'ios' && /\bMac\b/.test(text)) plat.push('mac'); }
    mod.tasks.push({ mark: m[1], text, size, sized: !!size, backend, delegated, next, plat });
  }
  return { modules, waiting, nextUp };
}
// Platform tags: on a task ([Web] right after the mark), on a ### module heading, or a top "Platforms: Web, iOS" line.
const PLATS = { web: 'web', android: 'android', ios: 'ios', iphone: 'ios', mac: 'mac', watch: 'watch' };
const platTags = str => (str.match(/\[(Web|Android|iOS|iPhone|Mac|Watch)\]/gi) || []).map(t => PLATS[t.slice(1, -1).toLowerCase()]);
const LEAD_TAGS = /^(\[(S|M|L|B|Next|Web|Android|iOS|iPhone|Mac|Watch)\]\s*)+/i;
const doneWeight = mark => mark === '✅' ? 1 : mark === '🟡' ? 0.5 : 0;   // 🟡 counts half
function totals(modules) {
  const t = { mine: { total: 0, done: 0 }, delegated: { total: 0, done: 0 }, count: { '✅': 0, '🟡': 0, '⬜': 0 }, unsized: 0 };
  for (const mod of modules) for (const k of mod.tasks) {
    const d = SIZE_DAYS[k.size || DEFAULT_SIZE], part = t[k.delegated ? 'delegated' : 'mine'];
    part.total += d; part.done += d * doneWeight(k.mark); t.count[k.mark]++; if (!k.sized) t.unsized++;
  }
  return t;
}

// ---------- pace from git history of tasks.md (cached 60 s) ----------
const paceCache = {};
function pace(app, now) {
  const c = paceCache[app.path]; if (c && now - c.at < 60e3) return c.v;
  let v = null;
  try {
    // the task file may live in a folder with its own git, so ask from there
    const cwd = path.dirname(path.join(app.path, app.tasks)), base = path.basename(app.tasks);
    const lines = git(cwd, ['log', `--since=${PACE_DAYS}.days`, '--format=%H %ct', '--', base]).trim().split('\n').filter(Boolean);
    if (lines.length) {
      const [hash, ct] = lines[lines.length - 1].split(' ');
      const thenModules = parseTasks(git(cwd, ['show', `${hash}:./${base}`]), app.marks).modules;
      const days = Math.max(1, (now / 1e3 - +ct) / 86400);
      v = { days, thenModules, since: +ct * 1e3 };
    }
  } catch { }
  paceCache[app.path] = { at: now, v };
  return v;
}
function forecast(part, thenPart, days, now) {
  const left = part.total - part.done;
  if (left <= 0) return { left: 0, text: 'done' };
  const perDay = thenPart ? Math.max(0, part.done - thenPart.done) / days : 0;
  if (!perDay) return { left, perDay: 0, text: 'no pace yet' };
  const finish = new Date(now + (left / perDay) * 86400e3);
  return { left, perDay, finish: finish.toISOString().slice(0, 10), text: finish.toDateString().slice(4) };
}

// Progress, counts and finish dates for the tasks `keep` lets through (all, or one platform's).
function stats(modules, p, now, keep = () => true) {
  const only = ms => ms.map(m => ({ ...m, tasks: m.tasks.filter(keep) }));
  const t = totals(only(modules)), then = p && totals(only(p.thenModules));
  const pct = x => x.total ? Math.round(100 * x.done / x.total) : 0;
  return {
    count: t.count, unsized: t.unsized,
    pct: pct({ total: t.mine.total + t.delegated.total, done: t.mine.done + t.delegated.done }),
    pctMine: pct(t.mine), pctDelegated: pct(t.delegated),
    forecastMine: forecast(t.mine, then?.mine, p?.days, now),
    forecastDelegated: forecast(t.delegated, then?.delegated, p?.days, now),
  };
}

// ---------- time log: "YYYY-MM-DD HH:MM | started|paused|done | task text | who" ----------
function parseLog(txt) {
  return txt.split('\n').map(l => l.split(' | ')).filter(p => p.length >= 4)
    .map(p => ({ at: p[0], event: p[1].trim(), task: p.slice(2, -1).join(' | ').trim(), who: p[p.length - 1].trim() }));
}
const sameTask = (a, b) => a === b || (Math.min(a.length, b.length) >= 20 && (a.startsWith(b) || b.startsWith(a)));
const stamp = d => { const z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };

// ---------- docs ----------
// git is the slow part of every 5 s refresh (0.1–0.7 s per project), so its answers are kept for 60 s.
const gitCache = {};
const cachedGit = (cwd, args, now = Date.now()) => {
  const k = cwd + '\0' + args.join('\0'), c = gitCache[k];
  if (c && now - c.at < 60e3) return c.v;
  let v = ''; try { v = git(cwd, args); } catch { }
  gitCache[k] = { at: now, v }; return v;
};
function recentDocs(app) {
  try {
    const out = cachedGit(app.path, ['log', '--format=@%ct', '--name-only', '-n', '300', '--', '*.md']);
    const seen = new Map(); let t = 0;
    for (const l of out.split('\n')) {
      if (l.startsWith('@')) t = +l.slice(1) * 1e3;
      else if (l && !seen.has(l) && fs.existsSync(path.join(app.path, l))) seen.set(l, t);
      if (seen.size >= 10) break;
    }
    return [...seen].map(([p, at]) => ({ path: p, at }));
  } catch { return []; }
}
function docPath(app, rel) {            // only .md files inside the repo
  const p = path.resolve(app.path, rel || '');
  return p.startsWith(app.path + path.sep) && p.endsWith('.md') ? p : null;
}

// ---------- Claude Code and Cursor sessions ----------
const sessCache = new Map();
const clean = s => String(s || '').replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const userQuery = s => { const m = String(s || '').match(/<user_query>\s*([\s\S]*?)\s*<\/user_query>/); return clean(m ? m[1] : s); };
function readTail(file, st) {
  const key = file + st.mtimeMs; if (sessCache.has(key)) return sessCache.get(key);
  const n = Math.min(st.size, 2e6), buf = Buffer.alloc(n), fd = fs.openSync(file, 'r');
  fs.readSync(fd, buf, 0, n, st.size - n); fs.closeSync(fd);
  const lines = buf.toString('utf8').split('\n'); if (st.size > n) lines.shift();
  return { key, lines };
}
function packSession(file, st, harness, title, cwd, ask, lastAsst, msgs, haystack) {
  const endsWithQ = /\?[\s*_`)"'”]*$/.test(lastAsst);
  const question = ask ? ask.text : endsWithQ ? lastAsst.slice(-300) : '';
  const v = {
    id: harness + '--' + path.basename(file, '.jsonl'), harness, title: title || '(untitled)', cwd, mtime: st.mtimeMs, question, haystack,
    last: msgs.slice(-3).map(m => ({ who: m.who, text: m.text.length > 400 ? m.text.slice(0, 400) + '…' : m.text })),
  };
  return v;
}
function readSession(file, st) {
  const tail = readTail(file, st); if (tail.id) return tail;   // cache hit is a finished session
  let title = '', cwd = '', ask = null, lastAsst = '', msgs = [], users = [];
  for (const l of tail.lines) {
    let o; try { o = JSON.parse(l); } catch { continue; }
    if (!o || typeof o !== 'object') continue;
    title = o.customTitle || o.aiTitle || (o.type === 'summary' && o.summary) || title;
    if (typeof o.cwd === 'string') cwd = o.cwd;
    if (o.isSidechain || !o.message || (o.type !== 'user' && o.type !== 'assistant')) continue;
    const c = o.message.content, blocks = Array.isArray(c) ? c : [{ type: 'text', text: String(c ?? '') }];
    const text = clean(blocks.filter(b => b && b.type === 'text').map(b => b.text || '').join('\n'));
    if (o.type === 'user') {
      if (blocks.some(b => b && b.type === 'tool_result')) { if (ask && ask.kind === 'card') ask = null; continue; }
      if (o.isMeta || !text) continue;
      ask = null; lastAsst = ''; users.push(text); msgs.push({ who: 'you', text });
    } else {
      for (const b of blocks) {
        if (!b || b.type !== 'tool_use') continue;
        if (/AskUserQuestion$/.test(b.name || '')) ask = { kind: 'card', text: (b.input?.questions || []).map(q => q.question).join(' / ') };
        if (/wrap_up$/.test(b.name || '') && b.input?.ask) ask = { kind: 'box', text: b.input.ask };
      }
      if (text) { lastAsst = text; msgs.push({ who: 'claude', text }); }
    }
  }
  const v = packSession(file, st, 'claude', title, cwd, ask, lastAsst, msgs, users.join('\n').slice(-8000));
  sessCache.set(tail.key, v); if (sessCache.size > 500) sessCache.delete(sessCache.keys().next().value);
  return v;
}
function readCursorSession(file, st, cwd) {
  const tail = readTail(file, st); if (tail.id) return tail;
  let title = '', ask = null, lastAsst = '', msgs = [], users = [];
  for (const l of tail.lines) {
    let o; try { o = JSON.parse(l); } catch { continue; }
    if (!o || (o.role !== 'user' && o.role !== 'assistant') || !o.message) continue;
    const c = o.message.content, blocks = Array.isArray(c) ? c : [{ type: 'text', text: String(c ?? '') }];
    const raw = blocks.filter(b => b && b.type === 'text').map(b => b.text || '').join('\n');
    const text = o.role === 'user' ? userQuery(raw) : clean(raw);
    if (o.role === 'user') {
      if (!text) continue;
      if (!title) title = text.slice(0, 80);
      ask = null; lastAsst = ''; users.push(text); msgs.push({ who: 'you', text });
    } else {
      for (const b of blocks) {
        if (!b || b.type !== 'tool_use') continue;
        if (b.name === 'AskQuestion') ask = { text: (b.input?.questions || []).map(q => q.prompt || q.question).filter(Boolean).join(' / ') };
      }
      if (text) { lastAsst = text; msgs.push({ who: 'cursor', text }); }
    }
  }
  const v = packSession(file, st, 'cursor', title, cwd || '', ask, lastAsst, msgs, users.join('\n').slice(-8000));
  sessCache.set(tail.key, v); if (sessCache.size > 500) sessCache.delete(sessCache.keys().next().value);
  return v;
}
// A Cursor project folder is the repo path with "/" turned into "-". Longest app path wins.
function cursorCwd(slug, apps) {
  const ranked = [...(apps || [])].sort((a, b) => b.path.length - a.path.length);
  for (const a of ranked) {
    const key = a.path.replace(/^\/+/, '').split(path.sep).join('-');
    if (slug === key || slug.startsWith(key + '-')) return a.path;
  }
  return '';
}
function walkJsonl(dir, visit) {
  let entries = []; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name === 'subagents') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJsonl(p, visit);
    else if (e.name.endsWith('.jsonl')) visit(p);
  }
}
const mentionsTask = (session, text) => sameTask(session.title || '', text)
  || (text.length >= 20 && (session.haystack || '').includes(text.slice(0, 48)));
function sessions(now, apps) {
  const out = [];
  const claudeRoot = path.join(HOME, '.claude', 'projects');
  for (const d of (() => { try { return fs.readdirSync(claudeRoot); } catch { return []; } })()) {
    let files = []; try { files = fs.readdirSync(path.join(claudeRoot, d)); } catch { }
    for (const f of files) {
      if (!f.endsWith('.jsonl')) continue;
      const p = path.join(claudeRoot, d, f);
      try { const st = fs.statSync(p); if (now - st.mtimeMs < SESSION_WINDOW_MS) out.push(readSession(p, st)); } catch { }
    }
  }
  const cursorRoot = path.join(HOME, '.cursor', 'projects');
  for (const d of (() => { try { return fs.readdirSync(cursorRoot); } catch { return []; } })()) {
    const cwd = cursorCwd(d, apps);
    walkJsonl(path.join(cursorRoot, d, 'agent-transcripts'), p => {
      try { const st = fs.statSync(p); if (now - st.mtimeMs < SESSION_WINDOW_MS) out.push(readCursorSession(p, st, cwd)); } catch { }
    });
  }
  // ponytail: untitled one-shot runs (e.g. hook summarisers) are hidden; a real new session gets a title fast
  return out.filter(s => s.title !== '(untitled)' || s.last.length > 2 || now - s.mtime < 60e3)
    .sort((a, b) => b.mtime - a.mtime).slice(0, 40).map(s => ({
    ...s, status: now - s.mtime < 60e3 ? 'working' : s.question ? 'waiting on you' : 'idle',
  }));
}
const publicSession = s => { const { haystack, ...rest } = s; return rest; };

// Mark a 🟡 task ✅ in tasks.md ("Mark done"): only that line changes (its [Next] tag goes too), and the
// "N items: ✅ … · 🟡 … · ⬜ …" counts line is recounted. Returns the new text, or null when no 🟡 line has this text.
function markDone(md, task) {
  const lines = md.split('\n');
  const at = lines.findIndex(line => { const m = line.match(/^-\s+🟡\s*(.*)/); return m && m[1].replace(LEAD_TAGS, '') === task; });
  if (at < 0) return null;
  lines[at] = lines[at].replace('🟡', '✅').replace(/\[Next\]\s*/, '');
  let out = lines.join('\n');
  const n = k => (out.match(new RegExp(`^- ${k}`, 'gmu')) || []).length, a = n('✅'), b = n('🟡'), c = n('⬜');
  return out.replace(/^\*\*\d+ items:\*\* ✅ \d+ built and checked · 🟡 \d+ built, something left · ⬜ \d+ to do/m,
    `**${a + b + c} items:** ✅ ${a} built and checked · 🟡 ${b} built, something left · ⬜ ${c} to do`);
}

// ---------- app summary ----------
function appData(app, i, now, sess) {
  const md = read(path.join(app.path, app.tasks));
  const { modules, waiting, nextUp } = parseTasks(md, app.marks);
  // Apps with no platforms at all skip the platform toggle: plat null = always shown.
  const platforms = ['web', 'android', 'ios', 'mac', 'watch'].filter(p => modules.some(mod => mod.tasks.some(k => k.plat.includes(p))));
  if (!platforms.length) for (const mod of modules) for (const k of mod.tasks) k.plat = null;
  // Next up = tasks tagged [Next] in their modules, with the reason from the top "Next up" list when it names them.
  const next = modules.flatMap((mod, mi) => mod.tasks.map((k, ki) => ({ k, mi, ki, module: mod.name })).filter(x => x.k.next))
    .map(x => {   // top-list items are written "task text — why"
      const parts = nextUp.map(n => n.split(' — ')), at = parts.findIndex(([task]) => sameTask(task.trim().replace(LEAD_TAGS, ''), x.k.text));
      return { ...x, why: at < 0 ? '' : parts[at].slice(1).join(' — '), order: at < 0 ? 99 : at };
    }).sort((a, b) => a.order - b.order);   // Claude's order from the top list
  // Always 5 when 5 are open: if a session left fewer picks, fill with the next open tasks that don't wait on the owner.
  const waits = /with you first|brainstorm|Not discussed|^Decide|^Research and pick/i;
  for (const [mi, mod] of modules.entries()) for (const [ki, k] of mod.tasks.entries()) {
    if (next.length >= 5) break;
    if (k.mark === '⬜' && !k.next && !k.delegated && !waits.test(k.text)) next.push({ k, mi, ki, module: mod.name, why: 'next open task in order (Claude left fewer than 5 picks)', order: 100, auto: true });
  }
  const p = pace(app, now), log = parseLog(read(logPath(app)));
  const here = sess.filter(s => s.cwd && (s.cwd === app.path || (s.cwd + '/').startsWith(app.path + '/')));
  for (const mod of modules) for (const k of mod.tasks) {
    const ev = log.filter(e => sameTask(e.task, k.text)).pop();
    if (ev) k.last = ev;
    k.sessions = here.filter(s => mentionsTask(s, k.text))
      .sort((a, b) => b.mtime - a.mtime).slice(0, 2)
      .map(s => ({ id: s.id, harness: s.harness, status: s.status, title: s.title }));
  }
  // The same numbers per platform, for the page's platform toggle (same filter as the page's platOk).
  const byPlat = Object.fromEntries(platforms.map(pl => [pl, stats(modules, p, now, k => k.plat.includes(pl))]));
  const waitingSessions = sess.filter(s => s.status === 'waiting on you' && s.cwd && (s.cwd + '/').startsWith(app.path + '/'));
  const lastCommit = cachedGit(app.path, ['log', '-1', '--format=%cr · %s']).trim();
  return {
    i, name: app.name, path: app.path, tasksFile: app.tasks, log: app.log, marks: app.marks || '',
    platforms, rules: ['AGENTS.md', 'CLAUDE.md', 'groundrules.md', '.theprodkit/theprodkit.md', '.theprodkit/groundrules.md'].filter(f => fs.existsSync(path.join(app.path, f))), modules, waiting, nextUp, next,
    ...stats(modules, p, now), byPlat,
    paceSince: p?.since, waitingCount: waiting.length + waitingSessions.length, waitingSessions: waitingSessions.length,
    lastCommit, pinned: app.pinned.filter(d => fs.existsSync(path.join(app.path, d))), recent: recentDocs(app),
  };
}

// ---------- project files ----------
const SKIP = /^(node_modules|build|dist|DerivedData|Pods|vendor|target|coverage|venv|__pycache__|stale)$/i;
const TYPES = { md: 'text/plain', txt: 'text/plain', json: 'text/plain', csv: 'text/plain', html: 'text/html', png: 'image/png',
  js: 'text/javascript', mjs: 'text/javascript', jsx: 'text/javascript', css: 'text/css', woff2: 'font/woff2', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf' };
const LISTED = /\.(md|txt|json|csv|html|png|jpe?g|webp|gif|svg|pdf)$/i;   // the rest is served only so prototypes can load it
const SECRET = /secret|credential|token|password|passwords|\.pem$|\.key$/i;
// hidden names are refused, except the project's own .theprodkit folder (never its .git)
const servable = rel => !rel.split('/').some((x, i) => (x.startsWith('.') && !(i === 0 && x === '.theprodkit')) || SKIP.test(x) || SECRET.test(x))
  && Object.hasOwn(TYPES, path.extname(rel).slice(1).toLowerCase());
function safeFile(app, rel) {
  try {
    const root = fs.realpathSync(app.path), p = fs.realpathSync(path.resolve(root, rel || ''));
    const inside = path.relative(root, p);
    return p.startsWith(root + path.sep) && servable(inside.split(path.sep).join('/')) ? p : null;
  } catch { return null; }
}
const fileCache = new Map();
function resources(app, now) {
  const c = fileCache.get(app.path); if (c && now - c.at < 15e3) return c.v;
  const out = [];
  const walk = (dir, depth) => {
    let entries = []; try { entries = fs.readdirSync(path.join(app.path, dir), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= 1500) return;
      const rel = dir ? dir + '/' + e.name : e.name;
      if (e.isDirectory()) { if (depth < 4 && (!e.name.startsWith('.') || rel === '.theprodkit') && !SKIP.test(e.name)) walk(rel, depth + 1); }
      else if (e.isFile() && LISTED.test(rel) && servable(rel)) {
        try { const st = fs.statSync(path.join(app.path, rel)); out.push({ path: rel, at: st.mtimeMs, bytes: st.size }); } catch { }
      }
    }
  };
  walk('', 0); fileCache.set(app.path, { at: now, v: out }); return out;
}
const readJson = p => { try { return JSON.parse(read(p)); } catch { return null; } };
// docs/dashboard.json (or dashboard.json at the root, for projects without docs/) is the record. A studio-style operations/studio.json is read when there is none.
function record(app) {
  const own = readJson(path.join(app.path, '.theprodkit/dashboard.json')) || readJson(path.join(app.path, 'docs/dashboard.json')) || readJson(path.join(app.path, 'dashboard.json'));
  const s = !own && readJson(path.join(app.path, 'operations/studio.json'));
  const d = own || (s && {
    team: (s.vendors || []).map(v => ({ name: v.name, role: v.category, status: v.status })),
    decisions: s.decisions, risks: s.risks, tools: s.integrations,
    designs: (s.designReviews || []).map(r => ({ title: r.title, file: r.preview, status: r.status, revision: r.revision, date: r.date })),
  }) || {};
  const list = k => (Array.isArray(d[k]) ? d[k].filter(x => x && typeof x === 'object') : []);
  return Object.fromEntries(['team', 'decisions', 'risks', 'designs', 'commercial', 'tools'].map(k => [k, list(k)]));
}
// Token use from Claude Code's own transcripts for this folder. Other agents are not recorded here.
const usageCache = new Map();
function claudeTokens(app) {
  const dir = path.join(HOME, '.claude', 'projects', app.path.replace(/[^A-Za-z0-9]/g, '-'));
  let files = []; try { files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')); } catch { return null; }
  const total = { sessions: files.length, input: 0, output: 0, cacheRead: 0 };
  for (const f of files) {
    try {
      const p = path.join(dir, f), st = fs.statSync(p), key = st.mtimeMs + ':' + st.size;
      let c = usageCache.get(p);
      if (!c || c.key !== key) {
        const byId = new Map();
        // ponytail: reads whole transcripts, skips ones over 200 MB; stream them if that ever matters
        if (st.size < 2e8) for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
          if (!l.includes('"usage"')) continue;
          try { const m = JSON.parse(l).message; if (m?.usage) byId.set(m.id, m.usage); } catch { }
        }
        c = { key, input: 0, output: 0, cacheRead: 0 };
        for (const u of byId.values()) {
          c.input += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0);
          c.output += u.output_tokens || 0; c.cacheRead += u.cache_read_input_tokens || 0;
        }
        usageCache.set(p, c);
      }
      total.input += c.input; total.output += c.output; total.cacheRead += c.cacheRead;
    } catch { }
  }
  return total;
}
function details(app, now) {
  const logs = parseLog(read(logPath(app))).slice(-12).reverse();
  return {
    resources: resources(app, now), record: record(app), tokens: claudeTokens(app), activity: logs,
    contributors: cachedGit(app.path, ['shortlog', '-sn', 'HEAD']).trim().split('\n').filter(Boolean)
      .map(l => { const [n, ...name] = l.trim().split('\t'); return { name: name.join(' '), commits: +n }; }),
    branch: cachedGit(app.path, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(),
    changed: cachedGit(app.path, ['status', '--porcelain']).split('\n').filter(Boolean).length,
  };
}

// ---------- http ----------
let snappedAt = 0;
const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const server = http.createServer((req, res) => {
  // Block other websites and DNS-rebinding from reading session logs or writing the log.
  if (!ALLOWED_HOSTS.includes(req.headers.host)) return send(res, 403, { error: 'bad host' });
  if (req.method !== 'GET' && !ALLOWED_HOSTS.some(h => req.headers.origin === 'http://' + h)) return send(res, 403, { error: 'bad origin' });
  const u = new URL(req.url, 'http://x'), now = Date.now();
  try {
    if (u.pathname === '/api/ping') return send(res, 200, { product: 'theprodkit', pid: process.pid });
    const asset = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
    if (/^(index\.html|app\.js|style\.css|assets\/(fonts|icons)\/[\w.-]+)$/.test(asset) && !asset.includes('..')) {
      const type = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' }[asset.split('.').pop()];
      const full = path.join(PUBLIC, asset);
      if (type && fs.existsSync(full)) { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); return res.end(fs.readFileSync(full)); }
    }
    const apps = loadApps(), app = apps[+u.searchParams.get('i')];
    if (u.pathname === '/api/overview' && now - snappedAt > 60e3) { snappedAt = now; for (const a of apps) snapshot(a.path); }   // private history
    if (u.pathname === '/api/overview') {
      const s = sessions(now, apps);
      return send(res, 200, { apps: apps.map((a, i) => { const d = appData(a, i, now, s); delete d.modules; return d; }), sessions: s.map(publicSession) });
    }
    if (u.pathname === '/api/app' && app) {
      const s = sessions(now, apps), here = s.filter(x => x.cwd && (x.cwd + '/').startsWith(app.path + '/'));
      return send(res, 200, { ...appData(app, +u.searchParams.get('i'), now, s), ...details(app, now), sessions: here.map(publicSession) });
    }
    const f = u.pathname.match(/^\/files\/(\d+)\/(.+)$/);   // a path, so a prototype's relative links resolve
    if (f) {
      const p = apps[+f[1]] && safeFile(apps[+f[1]], decodeURIComponent(f[2]));
      if (!p || fs.statSync(p).size > 25e6) return send(res, 404, 'Not found', 'text/plain');
      const type = TYPES[path.extname(p).slice(1).toLowerCase()];
      // sandbox gives the page its own origin: a prototype may run script but can't read or write this dashboard
      res.writeHead(200, { 'content-type': type, 'content-security-policy': type === 'text/html' ? 'sandbox allow-scripts' : 'sandbox', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
      return res.end(fs.readFileSync(p));
    }
    if (u.pathname === '/api/doc' && app) {
      const p = docPath(app, u.searchParams.get('p'));
      return p && fs.existsSync(p) ? send(res, 200, read(p), 'text/plain') : send(res, 404, 'Not found', 'text/plain');
    }
    if (u.pathname === '/api/log' && req.method === 'POST') {
      let body = ''; req.on('data', c => { body += c; if (body.length > 1e4) req.destroy(); });
      return req.on('end', () => {
        try {
          const { i, task, event, who = 'owner' } = JSON.parse(body), a = apps[+i];
          const known = a && parseTasks(read(path.join(a.path, a.tasks)), a.marks).modules.some(m => m.tasks.some(k => k.text === task));
          if (!known || !['started', 'paused', 'done', 'cancelled'].includes(event) || !['owner', 'claude', 'cursor', 'codex', 'antigravity'].includes(who))
            return send(res, 400, { error: 'unknown task, event or who' });
          fs.mkdirSync(path.dirname(logPath(a)), { recursive: true });
          fs.appendFileSync(logPath(a), `${stamp(new Date())} | ${event} | ${task.slice(0, 200)} | ${who}\n`);
          send(res, 200, { ok: true });
        } catch (e) { send(res, 400, { error: String(e.message) }); }
      });
    }
    if (u.pathname === '/api/done' && req.method === 'POST') {   // Mark done: writes tasks.md directly and logs "done" by the owner
      let body = ''; req.on('data', c => { body += c; if (body.length > 1e4) req.destroy(); });
      return req.on('end', () => {
        try {
          const { i, task } = JSON.parse(body), a = apps[+i];
          if (!a || typeof task !== 'string') return send(res, 400, { error: 'unknown app or task' });
          const file = path.join(a.path, a.tasks), md = markDone(read(file), task);
          if (md === null) return send(res, 409, { error: 'That task is no longer 🟡 in tasks.md (someone may have changed it). Refresh and try again.' });
          fs.writeFileSync(file + '.devboard-tmp', md); fs.renameSync(file + '.devboard-tmp', file);   // whole file at once
          fs.mkdirSync(path.dirname(logPath(a)), { recursive: true });
          fs.appendFileSync(logPath(a), `${stamp(new Date())} | done | ${task.slice(0, 200)} | owner\n`);
          send(res, 200, { ok: true });
        } catch (e) { send(res, 400, { error: String(e.message) }); }
      });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 500, { error: String(e.message) }); }
});

if (require.main === module) server.listen(PORT, '127.0.0.1', () => console.log(`Dashboard on http://localhost:${PORT}`));
module.exports = { server, safeFile, record, markDone, parseTasks, totals, parseLog, sameTask, readSession, readCursorSession, mentionsTask, cursorCwd };
