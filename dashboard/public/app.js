const $ = id => document.getElementById(id);
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = n => `<img class="icon" src="./assets/icons/${n}.svg" alt="">`;
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };

let apps = [], sessions = [], project = null, data = null, designs = [], designAt = 0;
const picked = new Set();

// [id, label, icon, has something to show in this project]
const VIEWS = [
  ['overview', 'Overview', 'house', () => true],
  ['modules', 'Modules', 'squares-four', d => d.modules.length],
  ['designs', 'Designs', 'images', d => designList(d).length],
  ['tasks', 'Tasks', 'list-checks', d => d.modules.some(m => m.tasks.length)],
  ['team', 'Team & agents', 'users', d => d.record.team.length || d.contributors.length || d.sessions.length || d.tokens],
  ['resources', 'Resources', 'folder-open', d => d.resources.length],
  ['decisions', 'Decisions', 'diamond', d => d.record.decisions.length],
  ['risks', 'Risks', 'warning', d => d.record.risks.length],
  ['commercial', 'Commercial', 'chart-bar', d => d.record.commercial.length],
  ['tools', 'Tools', 'plugs-connected', d => d.record.tools.length],
];
const view = () => { const v = location.hash.slice(1); return VIEWS.some(x => x[0] === v) ? v : 'overview'; };
const visible = () => project === null ? [VIEWS[0]] : VIEWS.filter(v => data && v[3](data));

// ---------- small pieces ----------
const badge = s => { const t = String(s || 'Not recorded'); return `<span class="badge ${/high|progress|proposed|waiting|draft|configured|🟡/i.test(t) ? 'warn' : /medium|to do|idle|low|not recorded/i.test(t) ? 'neutral' : ''}">${esc(t)}</span>`; };
const STATE = { '✅': 'Done', '🟡': 'Needs your check', '⬜': 'To do' };
const metric = (tone, label, value, symbol, href, tag, detail = '') => `<a class="metric feature-metric ${tone}" href="#${href}"><div class="metric-top"><span class="metric-icon">${icon(symbol)}</span><span class="metric-label">${esc(label)}</span></div><div class="metric-value">${esc(value)}</div><span class="metric-tag">${esc(tag)}</span><div class="metric-detail">${detail}</div></a>`;
const table = (head, rows) => rows.length ? `<div class="table-wrap"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<div class="empty">Nothing matches.</div>';
const panel = (title, body, link = '') => `<section class="overview-panel"><div class="section-head"><h2>${esc(title)}</h2>${link}</div>${body}</section>`;
const all = d => d.modules.flatMap((m, mi) => m.tasks.map((k, ki) => ({ k, mi, ki, module: m.name })));
const fileUrl = p => `/files/${project}/${p.split('/').map(encodeURIComponent).join('/')}`;
const docButton = (p, label) => `<button class="text-link resource-title" data-doc="${esc(p)}">${esc(label || p)}</button>`;
const doing = k => k.last && k.last.event === 'started' && k.mark !== '✅';
const match = x => !$('search').value || JSON.stringify(x).toLowerCase().includes($('search').value.toLowerCase());
const eta = f => !f ? 'Not recorded' : f.text === 'done' ? 'Done' : f.text === 'no pace yet' ? 'No pace yet' : f.text;
const count = n => n > 999999 ? (n / 1e6).toFixed(1) + 'M' : n > 999 ? (n / 1e3).toFixed(1) + 'k' : String(n);

function designList(d) {
  const image = p => /\.(png|jpe?g|webp|gif|svg|html)$/i.test(p);
  const known = d.record.designs.filter(x => x.file && image(x.file));
  const seen = new Set(known.map(x => x.file));
  const found = d.resources.filter(r => !seen.has(r.path) && image(r.path) && /(^|\/)(design|designs|mockups?|prototypes?|wireframes?|screenshots?)\//i.test(r.path))
    .map(r => ({ title: r.path.split('/').pop(), file: r.path }));
  return [...known, ...found];
}

// ---------- task copy prompts (tracking rules travel with the task) ----------
const AGENTS = { claude: 'Claude', cursor: 'Cursor', codex: 'Codex', antigravity: 'Antigravity' };
function trackRules(a, who) {
  const rules = a.rules.length ? `${a.rules.join(', ')} (in ${a.path})` : 'the project docs';
  return `Work in the folder ${a.path}. Read ${rules} and ${a.tasksFile} first, and follow them. Tracking, for each task: when you start, append one line to ${a.log}: \`YYYY-MM-DD HH:MM | started | <task text exactly as in ${a.tasksFile}> | ${who}\`. When it is committed, append the same line with \`done\` and change its mark in ${a.tasksFile}: ✅ only if you ran a check, 🟡 if a screen, device or judgment check is left for the owner. If you stop part-way, write \`paused\`. Before finishing, update Next up in ${a.tasksFile}: 5 unfinished tasks with a short reason, the same lines tagged [Next]. If one is blocked or needs a decision, say so.`;
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { }
  const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select();
  const ok = document.execCommand('copy'); t.remove(); return ok;
}
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ i: project, ...body }) });
  if (!r.ok) alert((await r.json().catch(() => ({}))).error || 'That did not work.');
}
async function copyTasks(who, list) {
  const text = `Build ${list.length > 1 ? `these ${list.length} tasks` : 'this task'} from ${data.name}'s ${data.tasksFile}, in this order:\n${list.map(x => `- "${x.k.text}" (module: ${x.module}${x.k.size ? `, size ${x.k.size}` : ''})`).join('\n')}\n\n${trackRules(data, who)}`;
  if (!await copy(text)) return alert('Could not copy to the clipboard, so nothing was marked in progress.');
  for (const x of list) await post('/api/log', { task: x.k.text, event: 'started', who });
  picked.clear(); $('sync').textContent = `Copied. Paste into ${AGENTS[who]}.`; refresh();
}
const taskActions = x => {
  const id = `data-t="${x.mi}.${x.ki}"`;
  if (x.k.mark === '✅') return '';
  return `<div class="task-actions">${x.k.mark === '🟡' ? `<button data-act="done" ${id}>Mark done</button>` : ''}${doing(x.k) ? `<button data-act="paused" ${id}>Stop</button>` : `<button data-act="started" ${id}>Start</button>`}<select data-copy ${id} aria-label="Copy this task for an agent"><option value="">Copy for…</option>${Object.entries(AGENTS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>`;
};
const taskRows = list => list.map(x => `<tr><td><input type="checkbox" data-pick="${x.mi}.${x.ki}" aria-label="Select task" ${x.k.mark === '✅' ? 'disabled' : picked.has(x.k.text) ? 'checked' : ''}></td><td>${esc(x.k.text)} ${x.k.next ? badge('Next up') : ''}${doing(x.k) ? `<small>In progress since ${esc(x.k.last.at)} · ${esc(x.k.last.who)}</small>` : ''}</td><td>${esc(x.module)}</td><td>${badge(STATE[x.k.mark])}</td><td>${esc(x.k.size || '–')}</td><td>${taskActions(x)}</td></tr>`);

// ---------- views ----------
function progressRows(c) {
  const total = c['✅'] + c['🟡'] + c['⬜'];
  return `<div class="progress-rows">${[['Done', c['✅'], 'green'], ['Needs check', c['🟡'], 'blue'], ['To do', c['⬜'], 'purple']].map(([l, n, tone]) => `<div class="progress-row ${tone}"><span>${l}</span><meter min="0" max="${total || 1}" value="${n}" aria-label="${l}: ${n}">${n}</meter><strong>${n}</strong></div>`).join('')}</div>`;
}
function allProjects() {
  const list = apps.filter(match);
  return `<div class="project-grid">${list.map(a => `<button class="overview-panel project-card" data-open="${a.i}"><div class="section-head"><h2>${esc(a.name)}</h2><strong>${a.pct}%</strong></div><meter min="0" max="100" value="${a.pct}">${a.pct}%</meter><p>✅ ${a.count['✅']} · 🟡 ${a.count['🟡']} · ⬜ ${a.count['⬜']}</p><p class="small">${a.waitingCount ? `${a.waitingCount} waiting on you · ` : ''}${esc(a.lastCommit || 'No commits')}</p></button>`).join('') || '<div class="empty">No projects yet. Run <code>theprodkit init &lt;folder&gt;</code>.</div>'}</div>`;
}
const VIEW = {
  overview(d) {
    const c = d.count, total = c['✅'] + c['🟡'] + c['⬜'], latest = designList(d).filter(x => !/\.html$/i.test(x.file)).slice(0, 2);
    const docs = d.resources.filter(r => r.path.endsWith('.md')).length;
    designs = latest;
    return `<div class="metrics overview-metrics">
      ${metric('emerald', 'Modules', String(d.modules.length).padStart(2, '0'), 'squares-four', 'modules', d.platforms.join(' · ') || 'From tasks.md', `<p>${total} tasks recorded</p>`)}
      ${metric('cobalt', 'Waiting on you', String(d.waitingCount).padStart(2, '0'), 'clock', 'tasks', d.waitingCount ? 'Needs your input' : 'Nothing waiting', `<p>${c['🟡']} tasks need a check</p>`)}
      ${metric('orchid', 'Task progress', d.pct + '%', 'check-circle', 'tasks', `${c['✅']} of ${total} done`, `<meter min="0" max="100" value="${d.pct}">${d.pct}%</meter><p>Finish: ${esc(eta(d.forecastMine))}</p>`)}
      ${metric('pearl', 'Resources', d.resources.length, 'folder-open', 'resources', 'Project library', `<p>${docs} documents</p><span class="metric-explore">Explore ${icon('arrow-up-right')}</span>`)}
    </div>
    ${latest.length ? panel('Latest designs', `<div class="overview-design-grid">${latest.map((x, n) => `<article class="overview-design-card"><button class="overview-design-preview" data-design="${n}" aria-label="View ${esc(x.title)}"><img src="${fileUrl(x.file)}" alt="${esc(x.title)}"></button><div class="overview-design-copy">${x.status ? badge(x.status) : ''}<h3>${esc(x.title)}</h3></div></article>`).join('')}</div>`, `<a href="#designs">All designs ${icon('arrow-up-right')}</a>`) : ''}
    <div class="dashboard-grid">
      ${panel('Progress', `<div class="progress-summary"><strong>${c['✅']}<span> / ${total}</span></strong><p>tasks done<span>Finish estimate: ${esc(eta(d.forecastMine))}</span></p></div>${progressRows(c)}`, `<a href="#tasks">All tasks ${icon('arrow-up-right')}</a>`)}
      ${panel('Next up', d.next.map(x => `<div class="signal-note"><span class="status-dot"></span><p><strong>${esc(x.k.text)}</strong><br><span class="small">${esc(x.why || x.module)}</span></p></div>`).join('') || '<p>No next tasks recorded.</p>')}
      ${panel('Waiting on you', d.waiting.map(w => `<div class="signal-note"><span class="status-dot"></span><p>${esc(w)}</p></div>`).join('') || '<p>Nothing right now.</p>')}
      ${panel('Engineering', `<dl class="facts"><dt>Branch</dt><dd>${esc(d.branch || 'Not recorded')}</dd><dt>Uncommitted files</dt><dd>${d.branch ? d.changed : 'Not recorded'}</dd><dt>Last commit</dt><dd>${esc(d.lastCommit || 'Not recorded')}</dd><dt>Folder</dt><dd>${esc(d.path)}</dd></dl>`)}
      ${d.activity.length ? panel('Recent activity', d.activity.slice(0, 6).map(e => `<div class="signal-note"><span class="status-dot"></span><p>${esc(e.event)}: ${esc(e.task)}<br><span class="small">${esc(e.at)} · ${esc(e.who)}</span></p></div>`).join('')) : ''}
    </div>`;
  },
  modules(d) {
    const list = d.modules.map((m, mi) => ({ m, mi })).filter(x => match(x.m));
    return `<div class="grid">${list.map(({ m }) => { const done = m.tasks.filter(k => k.mark === '✅').length; return `<article class="card"><div class="card-top"><span class="id">${esc(m.section)}</span>${badge(done === m.tasks.length && done ? 'Done' : m.tasks.some(k => k.mark !== '⬜') ? 'In progress' : 'To do')}</div><h3>${esc(m.name)}</h3><meter min="0" max="${m.tasks.length || 1}" value="${done}">${done}</meter><div class="card-bottom"><span>${done} of ${m.tasks.length} done</span><button class="text-link" data-module="${esc(m.name)}">See tasks ${icon('arrow-up-right')}</button></div></article>`; }).join('') || '<div class="empty">Nothing matches.</div>'}</div>`;
  },
  tasks(d) {
    const status = $('filter').value;
    const list = all(d).filter(x => match([x.k.text, x.module]) && (!status || (status === 'next' ? x.k.next : status === 'doing' ? doing(x.k) : x.k.mark === status)));
    const bar = picked.size ? `<div class="notice pick-bar"><strong>${picked.size} selected</strong>${Object.entries(AGENTS).map(([v, l]) => `<button data-picked="${v}">Copy for ${l}</button>`).join('')}<button data-picked="">Clear</button></div>` : '';
    return bar + table(['', 'TASK', 'MODULE', 'STATUS', 'SIZE', ''], taskRows(list));
  },
  designs(d) {
    designs = designList(d).filter(match);
    return designs.length ? `<div class="design-grid">${designs.map((x, n) => `<article class="design-card"><button class="design-thumb" data-design="${n}" aria-label="View ${esc(x.title)}">${/\.html$/i.test(x.file) ? '<span class="proto">Running prototype<br><small>Open ▸</small></span>' : `<img src="${fileUrl(x.file)}" alt="${esc(x.title)}" loading="lazy">`}</button><div class="design-card-copy">${badge(x.status || (/\.html$/i.test(x.file) ? 'Prototype' : 'Image'))}<h3>${esc(x.title)}</h3><p class="small">${esc([x.revision, x.date].filter(Boolean).join(' · ') || x.file)}</p></div></article>`).join('')}</div>` : '<div class="empty">Nothing matches.</div>';
  },
  team(d) {
    const t = d.tokens;
    return `${d.record.team.length ? panel('Team', table(['NAME', 'ROLE', 'STATUS'], d.record.team.filter(match).map(m => `<tr><td><strong>${esc(m.name)}</strong></td><td>${esc(m.role)}</td><td>${m.status ? badge(m.status) : ''}</td></tr>`))) : ''}
    ${d.contributors.length ? panel('Committers', table(['NAME', 'COMMITS'], d.contributors.filter(match).map(c => `<tr><td>${esc(c.name)}</td><td>${c.commits}</td></tr>`))) : ''}
    ${t ? panel('Agent token use', `<div class="metrics">${metric('emerald', 'Input tokens', count(t.input), 'cpu', 'team', 'Includes cache writes')}${metric('cobalt', 'Output tokens', count(t.output), 'cpu', 'team', 'Written by the model')}${metric('orchid', 'Cache reads', count(t.cacheRead), 'stack', 'team', 'Reused context')}${metric('pearl', 'Sessions', t.sessions, 'clock', 'team', 'Claude Code, this folder')}</div><p class="panel-note">From Claude Code session logs still on this computer. Codex, Cursor and Antigravity use is not recorded. No cost is shown: subscription plans have no per-token price.</p>`) : ''}
    ${panel('Sessions in the last 12 hours', table(['SESSION', 'AGENT', 'STATE'], d.sessions.filter(match).map(s => `<tr><td>${esc(s.title)}${s.question ? `<small>${esc(s.question.slice(0, 200))}</small>` : ''}</td><td>${esc(s.harness)}</td><td>${badge(s.status)}</td></tr>`)))}`;
  },
  resources(d) {
    const kind = $('filter').value;
    const list = d.resources.filter(r => match(r.path) && (!kind || (r.path.includes('/') ? r.path.split('/')[0] : 'Top folder') === kind))
      .sort((a, b) => d.pinned.includes(b.path) - d.pinned.includes(a.path) || b.at - a.at);
    return table(['FILE', 'UPDATED', 'SIZE'], list.slice(0, 300).map(r => `<tr><td>${/\.(md|txt|json|csv)$/i.test(r.path) ? docButton(r.path) : `<a class="text-link" href="${fileUrl(r.path)}" target="_blank" rel="noreferrer">${esc(r.path)} ↗</a>`} ${d.pinned.includes(r.path) ? badge('Pinned') : ''}</td><td>${new Date(r.at).toLocaleDateString()}</td><td>${(r.bytes / 1024).toFixed(1)} KB</td></tr>`)) + (list.length > 300 ? `<p class="small">Showing 300 of ${list.length}. Search to narrow.</p>` : '');
  },
  decisions: d => table(['DECISION', 'DATE', 'STATUS', 'SOURCE'], d.record.decisions.filter(match).map(x => `<tr><td><strong>${esc(x.title)}</strong><small>${esc([x.id, x.rationale, x.owner].filter(Boolean).join(' · '))}</small></td><td>${esc(x.date)}</td><td>${badge(x.status)}</td><td>${x.link ? docButton(x.link, 'Read') : ''}</td></tr>`)),
  risks: d => table(['RISK', 'SEVERITY', 'MITIGATION', 'OWNER'], d.record.risks.filter(match).map(x => `<tr><td>${esc(x.title)}<small>${esc(x.id)}</small></td><td>${badge(x.severity)}</td><td>${esc(x.mitigation)}</td><td>${esc(x.owner)}</td></tr>`)),
  commercial: d => table(['ITEM', 'VALUE', 'EVIDENCE'], d.record.commercial.filter(match).map(x => `<tr><td><strong>${esc(x.item)}</strong></td><td>${esc(x.value || 'Not recorded')}</td><td>${esc(x.evidence || 'Not recorded')}</td></tr>`)),
  tools: d => table(['TOOL', 'STATUS', 'PURPOSE'], d.record.tools.filter(match).map(x => `<tr><td><strong>${esc(x.name)}</strong></td><td>${badge(x.status)}</td><td>${esc(x.purpose)}</td></tr>`)),
};

// ---------- frame ----------
function focusPanel() {
  if (project === null) {
    const w = apps.filter(a => a.waitingCount);
    return `<div class="focus-section"><div class="focus-section-title"><h3>Waiting on you</h3><span class="queue-count">${w.length}</span></div>${w.map(a => `<button class="decision-preview" data-open="${a.i}"><span>${esc(a.name)}</span><small>${a.waitingCount} item(s)</small></button>`).join('') || '<p>Nothing right now.</p>'}</div>`;
  }
  const d = data, next = d.next[0], open = d.record.decisions.filter(x => /proposed/i.test(x.status));
  const links = [['designs', 'Browse designs', 'images'], ['resources', 'Project documents', 'folder-open'], ['risks', 'Risks', 'warning']].filter(l => visible().some(v => v[0] === l[0]));
  return `<div class="focus-section"><div class="focus-section-title"><h3>Next best step</h3><span class="badge">${d.next.length} next</span></div>${next ? `<a class="next-step" href="#tasks">${icon('list-checks')}<span>${esc(next.k.text)}</span>${icon('arrow-up-right')}</a>` : '<p>No next actions recorded.</p>'}</div>
    <div class="focus-section"><div class="focus-section-title"><h3>Waiting on you</h3><span class="queue-count">${d.waitingCount}</span></div>${d.waiting.slice(0, 3).map(w => `<p>${esc(w)}</p>`).join('') || '<p>Nothing right now.</p>'}${d.waiting.length > 3 ? `<a class="text-link" href="#overview">All ${d.waiting.length} on Overview</a>` : ''}</div>
    ${open.length ? `<div class="focus-section"><div class="focus-section-title"><h3>Decision queue</h3><span class="queue-count">${open.length}</span></div>${open.map(x => `<a class="decision-preview" href="#decisions"><span>${esc(x.title)}</span><small>${esc(x.status)}</small></a>`).join('')}</div>` : ''}
    <div class="focus-links"><p class="section-kicker">Continue with</p>${links.map(l => `<a href="#${l[0]}">${icon(l[2])}${l[1]}${icon('arrow-up-right')}</a>`).join('')}</div>`;
}
function setFilter() {
  const v = view(), f = $('filter');
  const options = v === 'tasks' ? [['', 'All tasks'], ['⬜', 'To do'], ['🟡', 'Needs your check'], ['✅', 'Done'], ['doing', 'In progress'], ['next', 'Next up']]
    : v === 'resources' && data ? [['', 'All folders'], ...[...new Set(data.resources.map(r => r.path.includes('/') ? r.path.split('/')[0] : 'Top folder'))].sort().map(x => [x, x])] : [];
  const keep = f.value;
  f.innerHTML = options.map(o => `<option value="${esc(o[0])}">${esc(o[1])}</option>`).join('');
  if (options.some(o => o[0] === keep)) f.value = keep;
  f.hidden = !options.length;
}
function render() {
  if (project !== null && !data) return;
  const views = visible(), v = views.some(x => x[0] === view()) ? view() : 'overview';
  const label = project === null ? 'All projects' : VIEWS.find(x => x[0] === v)[1];
  const link = x => `<a href="#${x[0]}" class="${x[0] === v ? 'active' : ''}" aria-label="${x[1]}" title="${x[1]}" ${x[0] === v ? 'aria-current="page"' : ''}>`;
  $('rail-nav').innerHTML = views.map(x => link(x) + icon(x[2]) + '</a>').join('');
  $('topnav').innerHTML = views.map(x => link(x) + x[1] + '</a>').join('');
  $('title').textContent = label; $('crumb').textContent = label;
  $('crumb-project').textContent = project === null ? 'Projects' : data.name;
  $('toolbar').hidden = project !== null && v === 'overview';
  setFilter();
  $('content').innerHTML = project === null ? allProjects() : VIEW[v](data);
  $('focus-content').innerHTML = focusPanel();
  const n = $('content').querySelectorAll('tbody tr, .card, .design-card, .project-card').length;
  $('count').textContent = n + (n === 1 ? ' record' : ' records');
}

async function json(url) { const r = await fetch(url); if (!r.ok) throw new Error('The server answered ' + r.status); return r.json(); }
async function refresh() {
  try {
    const o = await json('/api/overview'); apps = o.apps; sessions = o.sessions;
    if (project !== null && !apps[project]) project = null;
    const asked = project, next = asked === null ? null : await json('/api/app?i=' + asked);
    if (asked !== project) return;                       // the project was switched while loading
    data = next;
    $('project').innerHTML = `<option value="">All projects</option>${apps.map(a => `<option value="${a.i}">${esc(a.name)}</option>`).join('')}`;
    $('project').value = project === null ? '' : project;
    $('sync').textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('error').hidden = true;
    // a redraw would close an open "Copy for" list, so wait for the next tick
    if (!document.activeElement?.matches('[data-copy]')) render();
  } catch (e) {
    $('error').textContent = `Could not refresh: ${e.message}. The last good view is kept.`; $('error').hidden = false;
    $('sync').textContent = 'Connection interrupted';
  }
}
function choose(i) {
  project = i; data = null; picked.clear(); $('search').value = ''; $('filter').value = '';
  store('project', i === null ? '' : apps[i].path);
  $('content').innerHTML = '<div class="empty">Loading…</div>'; refresh();
}

// ---------- documents ----------
function markdown(src) {   // small and safe: everything is escaped first, only these marks become HTML
  const inline = s => s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  let out = '', code = false, list = false, rows = [];
  const flush = () => {
    if (list) { out += '</ul>'; list = false; }
    if (rows.length) { out += `<div class="table-wrap"><table>${rows.filter(r => !/^[\s|:-]+$/.test(r)).map(r => `<tr>${r.replace(/^\||\|$/g, '').split('|').map(c => `<td>${inline(c.trim())}</td>`).join('')}</tr>`).join('')}</table></div>`; rows = []; }
  };
  for (const line of esc(src).split('\n')) {
    let m;
    if (line.startsWith('```')) { flush(); out += code ? '</pre>' : '<pre>'; code = !code; }
    else if (code) out += line + '\n';
    else if (line.startsWith('|')) { if (list) flush(); rows.push(line); }
    else if ((m = line.match(/^(#{1,4})\s+(.*)/))) { flush(); out += `<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`; }
    else if ((m = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/))) { if (rows.length) flush(); if (!list) { out += '<ul>'; list = true; } out += `<li>${inline(m[1])}</li>`; }
    else { flush(); if (line.trim()) out += `<p>${inline(line)}</p>`; }
  }
  flush(); return out + (code ? '</pre>' : '');
}
async function openDoc(p) {
  $('reader-title').textContent = p; $('reader-body').textContent = 'Loading…'; $('reader').showModal();
  try {
    const r = await fetch(fileUrl(p)); if (!r.ok) throw new Error('Document not available');
    const text = await r.text();
    $('reader-body').innerHTML = p.endsWith('.md') ? markdown(text) : `<pre>${esc(text)}</pre>`;
  } catch (e) { $('reader-body').textContent = e.message; }
}

// ---------- design viewer ----------
function zoom(on) {
  const box = $('design-image').parentElement, z = on ?? !box.classList.contains('is-zoomed');
  box.classList.toggle('is-zoomed', z); $('design-zoom').setAttribute('aria-pressed', z); $('design-zoom').textContent = z ? 'Fit image' : 'Actual size';
}
function showDesign(n) {
  const x = designs[n]; if (!x) return;
  designAt = n;
  const html = /\.html$/i.test(x.file), url = fileUrl(x.file);
  $('design-title').textContent = x.title;
  $('design-image').hidden = html; $('design-frame').hidden = !html; $('design-zoom').hidden = html;
  if (html) $('design-frame').src = url; else { $('design-frame').removeAttribute('src'); $('design-image').src = url; $('design-image').alt = x.title; }
  $('design-download').href = url; $('design-download').download = x.file.split('/').pop();
  $('design-note').textContent = x.file + (x.status ? ' · ' + x.status : '');
  $('design-position').textContent = `${n + 1} of ${designs.length}`;
  $('design-previous').disabled = n === 0; $('design-next').disabled = n === designs.length - 1;
  zoom(false);
  if (!$('design-reader').open) $('design-reader').showModal();
}

// ---------- events ----------
const taskAt = ref => { const [mi, ki] = ref.split('.').map(Number); return { k: data.modules[mi].tasks[ki], mi, ki, module: data.modules[mi].name }; };
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-doc],[data-design],[data-open],[data-module],[data-act],[data-picked]'); if (!b) return;
  if (b.dataset.doc) openDoc(b.dataset.doc);
  else if (b.dataset.design) showDesign(+b.dataset.design);
  else if (b.dataset.open) { location.hash = 'overview'; choose(+b.dataset.open); }
  else if (b.dataset.module) { location.hash = 'tasks'; setTimeout(() => { $('search').value = b.dataset.module; render(); }); }
  else if (b.dataset.act) {
    const x = taskAt(b.dataset.t);
    if (b.dataset.act === 'done') await post('/api/done', { task: x.k.text });
    else await post('/api/log', { task: x.k.text, event: b.dataset.act, who: 'owner' });
    refresh();
  } else if (b.dataset.picked) copyTasks(b.dataset.picked, all(data).filter(x => picked.has(x.k.text) && x.k.mark !== '✅'));
  else if ('picked' in b.dataset) { picked.clear(); render(); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches('[data-copy]') && t.value) { const who = t.value, x = taskAt(t.dataset.t); t.value = ''; t.blur(); copyTasks(who, [x]); }
  else if (t.dataset.pick) { const x = taskAt(t.dataset.pick); t.checked ? picked.add(x.k.text) : picked.delete(x.k.text); render(); }
});
$('project').onchange = e => choose(e.target.value === '' ? null : +e.target.value);
$('search').oninput = render; $('filter').onchange = render; $('refresh').onclick = refresh;
$('close-reader').onclick = () => $('reader').close();
$('close-design').onclick = () => { $('design-reader').close(); $('design-frame').removeAttribute('src'); };
$('design-previous').onclick = () => showDesign(designAt - 1);
$('design-next').onclick = () => showDesign(designAt + 1);
$('design-zoom').onclick = () => zoom(); $('design-image').onclick = () => zoom();
document.addEventListener('keydown', e => { if ($('design-reader').open && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); showDesign(designAt + (e.key === 'ArrowRight' ? 1 : -1)); } });
function focus(on) {
  const show = on ?? document.body.classList.contains('focus-hidden');
  document.body.classList.toggle('focus-hidden', !show); $('focus-panel').hidden = !show;
  $('toggle-focus').setAttribute('aria-expanded', show);
}
$('toggle-focus').onclick = () => focus(); $('close-focus').onclick = () => focus(false);
$('open-search').onclick = () => { if (project !== null) location.hash = 'resources'; setTimeout(() => $('search').focus()); };
function theme(t) { document.documentElement.dataset.theme = t; store('theme', t); }
$('theme').onclick = () => theme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
theme(new URLSearchParams(location.search).get('theme') || store('theme') || 'light');
window.addEventListener('hashchange', () => { $('search').value = ''; $('filter').value = ''; render(); });

(async () => {
  try {                                                  // open on the project chosen last time
    apps = (await json('/api/overview')).apps;
    const at = apps.findIndex(a => a.path === store('project'));
    if (at >= 0) project = at; else if (apps.length === 1) project = 0;
  } catch { }
  refresh(); setInterval(refresh, 15000);
})();
