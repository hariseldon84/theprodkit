#!/usr/bin/env node
const fs = require('fs'), path = require('path'), net = require('net'), http = require('http');
const readline = require('readline/promises');
const { spawn } = require('child_process');
const kit = require('../kit.js');

const { HOME, STATE, KIT, short } = kit, ROOT = path.join(__dirname, '..');
const oldBoard = path.join(HOME, 'devboard');
// An existing Devboard list is reused, so its projects show up at once.
const DATA = process.env.THEPRODKIT_HOME || (fs.existsSync(path.join(oldBoard, 'apps.json')) ? oldBoard : STATE);
const file = n => path.join(STATE, n);
const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const DEFAULT_PORT = 8690;
const valid = p => Number.isInteger(p) && p > 1023 && p < 65536;

const ping = port => new Promise(done => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/ping', timeout: 1500 }, res => {
    let b = ''; res.on('data', c => b += c);
    res.on('end', () => { try { const j = JSON.parse(b); done(j.product === 'theprodkit' ? j : null); } catch { done(null); } });
  });
  req.on('error', () => done(null)); req.on('timeout', () => { req.destroy(); done(null); });
});
const free = port => new Promise(done => {
  const s = net.createServer().once('error', () => done(false)).once('listening', () => s.close(() => done(true)));
  s.listen(port, '127.0.0.1');
});

// Questions share one reader, so typed-ahead answers are not lost.
let rl;
const tty = () => !!process.stdin.isTTY;
const ask = async q => {
  rl ||= readline.createInterface({ input: process.stdin, output: process.stdout });
  return (await rl.question(q)).trim();
};
const done = () => { rl?.close(); rl = null; };
const yes = async q => /^y(es)?$/i.test(await ask(q + ' [y/N] '));
const expand = p => path.resolve(p.replace(/^['"]|['"]$/g, '').replace(/^~(?=$|\/)/, () => HOME));

async function askPort() {
  if (!tty()) return DEFAULT_PORT;
  for (;;) {
    const a = await ask(`Which port should the dashboard use? [${DEFAULT_PORT}] `);
    const p = a ? Number(a) : DEFAULT_PORT;
    if (valid(p)) return p;
    console.log('Enter a number from 1024 to 65535.');
  }
}

// Show what would be written, then write it only with a yes.
async function setup(dir, name, approved, preview) {
  const p = kit.plan(dir, name), files = Object.keys(p.writes), pointers = kit.missingPointers();
  const finish = () => { kit.protect(p.dir); kit.register(p.dir, p.name, DATA); };
  if (!files.length && !pointers.length) { if (!preview) finish(); console.log(`${p.name} is ready.`); return true; }
  console.log(`\n${preview ? 'Preview for' : 'Setting up'} ${p.name} in ${p.dir}`);
  if (files.length) console.log(`  New files:\n${files.map(f => '    ' + f).join('\n')}`);
  const kept = Object.values(p.docs).filter(f => !p.writes[f] && !f.startsWith(KIT + '/'));
  if (kept.length) console.log(`  Kept as they are: ${kept.join(', ')}`);
  if (!kit.shared(p.dir)) console.log(`  ${KIT}/ stays out of the project's git and has its own.`);
  if (pointers.length) console.log(`  Three lines added to: ${pointers.map(short).join(', ')}`);
  if (preview) { console.log('This was only a preview: nothing was written.'); return true; }
  if (!approved && !tty()) {
    console.log(`Nothing written. After the owner agrees, run: theprodkit init ${JSON.stringify(p.dir)} --name ${JSON.stringify(p.name)} --yes`);
    return false;
  }
  if (!approved && !await yes('Write these?')) { console.log('Nothing written.'); return false; }
  kit.apply(p, DATA); kit.addPointers(pointers); finish();
  console.log(`Done. Now tell your agent: /theprodkit  (in ${p.dir})`);
  return true;
}

// First run only: the folder you are in, then any others you name.
async function welcome(firstRun) {
  const here = process.cwd();
  if (here !== HOME && here !== path.parse(here).root) {
    if (fs.existsSync(path.join(here, 'tasks.md')) && kit.register(here, path.basename(here), DATA)) console.log('Added this project.');
    if (fs.existsSync(path.join(here, KIT))) { kit.protect(here); kit.register(here, path.basename(here), DATA); }
    else if (tty() && await yes(`Set up theprodkit in ${here}?`)) await setup(here, await ask(`Project name [${path.basename(here)}] `));
    else if (!tty()) console.log('To set up this folder: theprodkit init');
  }
  if (!firstRun || !tty()) return;
  for (;;) {
    const a = await ask('Another project folder to add (Enter to finish): ');
    if (!a) return;
    const dir = expand(a);
    if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) { console.log('That is a file, not a folder.'); continue; }
    await setup(dir, await ask(`Project name [${path.basename(dir)}] `));
  }
}

// Every agent that reads a skills folder gets a link to the one skill in this package.
function linkSkill() {
  const made = [];
  for (const d of ['.agents/skills', '.claude/skills', '.cursor/skills', '.gemini/config/skills']) {
    const dir = path.join(HOME, d), link = path.join(dir, 'theprodkit');
    try {
      fs.mkdirSync(dir, { recursive: true });
      const old = (() => { try { return fs.lstatSync(link); } catch { return null; } })();
      if (old) continue;                                    // never replace something already there
      fs.symlinkSync(path.join(ROOT, 'skill'), link); made.push('~/' + d);
    } catch (e) { console.warn(`Could not link the skill into ~/${d}: ${e.message}`); }
  }
  return made;
}

async function start(args) {
  fs.mkdirSync(STATE, { recursive: true }); fs.mkdirSync(path.join(DATA, 'logs'), { recursive: true });
  try { fs.writeFileSync(path.join(DATA, 'apps.json'), '[]\n', { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const cfg = readJson(file('config.json'), {});
  const flag = args.indexOf('--port');
  let port = flag >= 0 ? Number(args[flag + 1]) : cfg.port;
  if (flag >= 0 && !valid(port)) throw new Error('--port needs a number from 1024 to 65535.');

  const running = readJson(file('server.json'), null);
  if (running && await ping(running.port)) {
    if (flag >= 0 && port !== running.port) throw new Error(`Already running on port ${running.port}. Run "theprodkit stop" first.`);
    await welcome(false);
    return console.log(`Dashboard already running: http://localhost:${running.port}`);
  }
  const firstRun = !cfg.port;
  if (!port) port = await askPort();
  if (!await free(port)) throw new Error(`Port ${port} is in use by another program. Try: theprodkit start --port ${port + 1}`);

  await welcome(firstRun);
  // the questions above can wait for minutes, and another terminal or agent may start it meanwhile
  const other = readJson(file('server.json'), null);
  if (other && await ping(other.port)) return console.log(`Dashboard already running: http://localhost:${other.port}`);
  if (!args.includes('--no-skill')) {
    const made = linkSkill();
    if (made.length) console.log(`Linked the theprodkit skill into ${made.join(', ')}`);
  }
  const out = fs.openSync(file('server.log'), 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'dashboard/server.js')],
    { detached: true, stdio: ['ignore', out, out], env: { ...process.env, TPK_PORT: String(port), TPK_DATA: DATA } });
  child.unref();
  for (let i = 0; i < 50; i++) {
    await new Promise(r => setTimeout(r, 100));
    const p = await ping(port);
    if (p && p.pid === child.pid) {
      fs.writeFileSync(file('config.json'), JSON.stringify({ port }) + '\n');
      fs.writeFileSync(file('server.json'), JSON.stringify({ port, pid: child.pid }) + '\n');
      return console.log(`Dashboard running: http://localhost:${port}\nStop it with: theprodkit stop`);
    }
  }
  throw new Error(`The server did not start. See ${file('server.log')}`);
}

async function stop() {
  const running = readJson(file('server.json'), null);
  // Only kill a process that answers as our server, so a reused process id is never touched.
  const p = running && await ping(running.port);
  if (!p) { fs.rmSync(file('server.json'), { force: true }); return console.log('Dashboard is not running.'); }
  process.kill(p.pid);
  fs.rmSync(file('server.json'), { force: true });
  console.log('Dashboard stopped.');
}

const HELP = `theprodkit
  start [--port N]                 start the dashboard (asks the port the first time)
  stop                             stop it
  restart [--port N]               stop, then start
  status                           say whether it is running
  preview [folder] [--name N]      list what init would write; writes nothing
  init [folder] [--name N] [--yes] set up a project; shows what it writes and asks
  share [folder]                   commit .theprodkit into the project for your team`;

async function main([cmd, ...args]) {
  if (cmd === 'start') return start(args);
  if (cmd === 'stop') return stop();
  if (cmd === 'restart') { await stop(); await new Promise(r => setTimeout(r, 300)); return start(args); }
  if (cmd === 'status') {
    const r = readJson(file('server.json'), null);
    return console.log(r && await ping(r.port) ? `Running: http://localhost:${r.port}` : 'Not running.');
  }
  if (cmd === 'init' || cmd === 'preview') {
    const at = args.indexOf('--name'), name = at >= 0 ? args[at + 1] : '';
    const dir = args.find((a, i) => !a.startsWith('--') && !(at >= 0 && i === at + 1)) || '.';
    if (cmd === 'init') fs.mkdirSync(STATE, { recursive: true });
    return setup(expand(dir), name, args.includes('--yes'), cmd === 'preview');
  }
  if (cmd === 'share') {
    const r = kit.share(args[0] ? expand(args[0]) : process.cwd());
    return console.log(r.already ? 'Already shared.' : `Committed ${KIT}/ to the project.${r.history ? ` The private history is in ${short(r.history)}.` : ''}`);
  }
  console.log(HELP);
}
main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; }).finally(done);
