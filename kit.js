// Everything that touches a project or the user's agent settings. Never overwrites a file.
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');

const HOME = os.homedir(), KIT = '.theprodkit';
const STATE = process.env.THEPRODKIT_HOME || path.join(HOME, KIT);   // port, process id, share backups
const short = p => (p.startsWith(HOME + path.sep) ? '~' + p.slice(HOME.length) : p);
const slugOf = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const tryGit = (cwd, ...args) => { try { return git(cwd, ...args); } catch { return null; } };
// The kit's own repository must not depend on the user's identity, hooks or signing setup.
const OWN = ['-c', 'user.name=theprodkit', '-c', 'user.email=theprodkit@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];

// Where each document may already be. The first that exists is used and left where it is.
const DOCS = {
  idea: ['idea.md', 'docs/idea.md'],
  prd: ['prd.md', 'docs/prd.md'],
  simpleprd: ['simpleprd.md', 'docs/simpleprd.md', 'simpleproduct.md'],
  tasks: ['tasks.md', 'docs/tasks.md'],
  bugs: ['bugs.md', 'docs/bugs.md'],
  commands: ['commands.md', 'docs/commands.md'],
  groundrules: ['groundrules.md', 'docs/groundrules.md'],
  dashboard: ['dashboard.json', 'docs/dashboard.json'],
};
const fileName = key => key === 'dashboard' ? 'dashboard.json' : key + '.md';

// The real spelling of rel inside dir (PRD.md for prd.md), or null.
function find(dir, rel) {
  let at = dir; const real = [];
  for (const part of rel.split('/')) {
    let names = []; try { names = fs.readdirSync(at); } catch { return null; }
    const hit = names.find(n => n.toLowerCase() === part.toLowerCase());
    if (!hit) return null;
    real.push(hit); at = path.join(at, hit);
  }
  return fs.statSync(at).isFile() ? real.join('/') : null;
}

const STUBS = {
  idea: '# {{NAME}}: idea\n\n## The problem\n\n## Who it is for\n\n## The promise\n',
  prd: '# {{NAME}}: product requirements\n\n## Requirements\n\n## Decisions and reasons\n',
  simpleprd: '# {{NAME}} in plain words\n\n## Features\n',
  tasks: `# {{NAME}}: tasks

## Status
- **Works:** nothing recorded yet.
- **In flight:** agreeing the idea.
- **Half-built / broken:** nothing recorded.
- **Waiting on you:**
  - Tell your agent about the idea, or point it to a file or folder that describes it
- **Next up:**
  1. Write the idea down — everything else follows from it

## Planning
- ⬜ [Next] [S] Write the idea down
- ⬜ [M] Question the idea and write the requirements
- ⬜ [S] Write the plain-words version
- ⬜ [M] Design mockups and get approval
`,
  bugs: '# {{NAME}}: bugs\n\nNone logged.\n',
  commands: '# {{NAME}}: commands\n\nAdd each command here when it appears.\n',
  dashboard: JSON.stringify({ team: [], decisions: [], risks: [], designs: [], commercial: [], tools: [] }, null, 2) + '\n',
};

// What setting up dir would do, without doing it.
function plan(dir, name) {
  dir = path.resolve(dir);
  // ~/.theprodkit holds the kit's own settings, so the home folder cannot be a project
  if (dir === HOME || dir === path.parse(dir).root) throw new Error('Choose a project folder, not your home folder or the disk root.');
  name = name || path.basename(dir);
  const docs = {}, writes = {};
  for (const [key, places] of Object.entries(DOCS)) {
    const found = places.map(p => find(dir, p)).find(Boolean) || find(dir, `${KIT}/${fileName(key)}`);
    docs[key] = found || `${KIT}/${fileName(key)}`;
    if (!found) writes[docs[key]] = key === 'groundrules' ? fs.readFileSync(path.join(__dirname, 'templates/groundrules.md'), 'utf8') : STUBS[key];
  }
  const map = `${KIT}/theprodkit.md`;
  if (!find(dir, map)) {
    writes[map] = `# {{NAME}}: theprodkit map

Read this, then the ground rules (\`${docs.groundrules}\`), before doing anything. Paths are from the project root.

| Document | File |
|---|---|
${Object.entries(docs).map(([k, p]) => `| ${k} | \`${p}\` |`).join('\n')}
| design mockups | \`${KIT}/design/\` |

The \`${KIT}/\` folder is private: it is not part of the project's git and has its own.
After changing a file in it, run \`git -C ${KIT} add -A && git -C ${KIT} commit -m "<what changed>"\`.
`;
  }
  return { dir, name, docs, writes };
}

function apply(p, data) {
  const log = short(path.join(data, 'logs', slugOf(p.name) + '.log'));
  fs.mkdirSync(path.join(p.dir, KIT, 'design'), { recursive: true });
  for (const [rel, text] of Object.entries(p.writes)) {
    const target = path.join(p.dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text.replaceAll('{{NAME}}', () => p.name).replaceAll('{{LOG}}', () => log), { flag: 'wx' });
  }
}

const shared = dir => !!tryGit(dir, 'ls-files', '--', KIT)?.trim();
function excludeFile(dir) {
  const p = tryGit(dir, 'rev-parse', '--git-path', 'info/exclude');
  return p && path.resolve(dir, p.trim());
}
// Keep the folder out of the project's git, and give it a history of its own. Safe to repeat.
function protect(dir) {
  const kit = path.join(dir, KIT);
  if (!fs.existsSync(kit) || shared(dir)) return;
  const file = excludeFile(dir);
  if (file) {
    let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { }
    if (!text.split('\n').includes(KIT + '/')) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, (text && !text.endsWith('\n') ? '\n' : '') + KIT + '/\n');
    }
  }
  if (!fs.existsSync(path.join(kit, '.git'))) git(kit, 'init', '-q');
  snapshot(dir);
}
// Commit whatever changed in the private folder.
function snapshot(dir) {
  const kit = path.join(dir, KIT);
  if (!fs.existsSync(path.join(kit, '.git'))) return false;
  if (!tryGit(kit, 'status', '--porcelain')?.trim()) return false;
  tryGit(kit, 'add', '-A');
  return tryGit(kit, ...OWN, 'commit', '-q', '-m', 'snapshot') !== null;
}

// Commit the folder into the project, for a team. The private history is moved aside, not deleted.
function share(dir) {
  dir = path.resolve(dir);
  const kit = path.join(dir, KIT);
  if (!fs.existsSync(kit)) throw new Error(`No ${KIT} folder in ${dir}. Run "theprodkit init" first.`);
  if (tryGit(dir, 'rev-parse', '--is-inside-work-tree')?.trim() !== 'true') throw new Error('This project is not a git repository, so there is nothing to share into.');
  if (shared(dir)) return { already: true };
  snapshot(dir);
  let history = null;
  if (fs.existsSync(path.join(kit, '.git'))) {
    history = path.join(STATE, 'history', `${slugOf(path.basename(dir))}-${Date.now()}.git`);
    fs.mkdirSync(path.dirname(history), { recursive: true });
    fs.renameSync(path.join(kit, '.git'), history);
  }
  const file = excludeFile(dir);
  if (file && fs.existsSync(file))
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').filter(l => l !== KIT + '/').join('\n'));
  git(dir, 'add', '--', KIT);
  git(dir, 'commit', '-q', '-m', 'Add theprodkit documents', '--', KIT);
  return { history };
}

// Add a folder to the dashboard's list, or point its entry at the task file. True when newly added.
function register(dir, name, data) {
  dir = path.resolve(dir);
  const list = path.join(data, 'apps.json');
  fs.mkdirSync(path.join(data, 'logs'), { recursive: true });
  try { fs.writeFileSync(list, '[]\n', { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const apps = JSON.parse(fs.readFileSync(list, 'utf8'));
  const save = () => { fs.writeFileSync(list + '.tmp', JSON.stringify(apps, null, 2) + '\n'); fs.renameSync(list + '.tmp', list); };
  const { docs, name: fallback } = plan(dir, name);
  const full = p => path.resolve(p.replace(/^~(?=$|\/)/, () => HOME));
  const old = apps.find(a => full(a.path) === dir);
  const pinned = ['simpleprd', 'prd', 'idea', 'tasks', 'bugs', 'groundrules'].map(k => docs[k]).filter(f => fs.existsSync(path.join(dir, f)));
  if (old) {
    if (!fs.existsSync(path.join(dir, old.tasks || 'tasks.md')) && fs.existsSync(path.join(dir, docs.tasks))) {
      Object.assign(old, { tasks: docs.tasks, pinned }); save();
    }
    return false;
  }
  apps.push({ name: fallback, path: short(dir), tasks: docs.tasks, log: short(path.join(data, 'logs', slugOf(fallback) + '.log')), pinned });
  save();
  return true;
}

// Personal agent settings, so no project file has to mention the kit.
const POINTER = `<!-- theprodkit:start -->
When working in a project that has a \`${KIT}/\` folder, read \`${KIT}/theprodkit.md\` first and follow it, including the ground rules it names.
<!-- theprodkit:end -->
`;
const settings = () => [
  path.join(HOME, '.claude', 'CLAUDE.md'),
  path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'AGENTS.md'),
];
const missingPointers = () => settings().filter(f => { try { return !fs.readFileSync(f, 'utf8').includes('theprodkit:start'); } catch { return true; } });
function addPointers(files) {
  for (const f of files) {
    let text = ''; try { text = fs.readFileSync(f, 'utf8'); } catch { }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, (text ? (text.endsWith('\n') ? '\n' : '\n\n') : '') + POINTER);
  }
}

module.exports = { KIT, STATE, HOME, short, plan, apply, protect, snapshot, share, register, shared, missingPointers, addPointers };
