// Runs the real command against a throwaway project: start, read, write, refuse, stop.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), http = require('http');
const { execFileSync } = require('child_process');

const cli = path.join(__dirname, '..', 'bin', 'cli.js');
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const get = (port, url, headers) => new Promise((done, fail) => {
  http.get({ host: '127.0.0.1', port, path: url, headers }, res => {
    let body = ''; res.on('data', c => body += c); res.on('end', () => done({ status: res.statusCode, body, headers: res.headers }));
  }).on('error', fail);
});

test('start, serve a project, mark done, refuse what it should, stop', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-'));
  const home = path.join(tmp, 'home'), dir = path.join(tmp, 'demo');
  const env = { ...process.env, HOME: home, THEPRODKIT_HOME: path.join(tmp, 'state') };
  for (const d of [home, path.join(dir, 'docs'), path.join(dir, 'design')]) fs.mkdirSync(d, { recursive: true });
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { env, cwd: dir, encoding: 'utf8' });
  fs.writeFileSync(path.join(dir, 'tasks.md'), '## Build\n\n### Screens\n- 🟡 Check the screen\n- ⬜ Write the guide\n');
  fs.writeFileSync(path.join(dir, 'design', 'proto.html'), '<script src="./p.js"></script>');
  fs.writeFileSync(path.join(dir, 'design', 'p.js'), 'document.title = 1');
  fs.writeFileSync(path.join(dir, '.env'), 'KEY=fake');
  fs.writeFileSync(path.join(tmp, 'outside.md'), 'outside');
  fs.symlinkSync(path.join(tmp, 'outside.md'), path.join(dir, 'docs', 'link.md'));
  fs.writeFileSync(path.join(dir, 'dashboard.json'), JSON.stringify({ risks: [{ title: 'Root record' }] }));
  const port = await freePort();
  try {
    assert.match(run('start', '--port', String(port)), /Added this project[\s\S]*Dashboard running/);
    assert.match(run('start'), /already running/);
    assert.ok(fs.lstatSync(path.join(home, '.claude/skills/theprodkit')).isSymbolicLink());

    const app = JSON.parse((await get(port, '/api/app?i=0')).body);
    assert.deepStrictEqual(app.modules[0].tasks.map(t => t.mark), ['🟡', '⬜']);
    assert.deepStrictEqual(app.resources.map(r => r.path).sort(), ['dashboard.json', 'design/proto.html', 'tasks.md']);
    assert.strictEqual(app.record.risks[0].title, 'Root record');

    assert.match((await get(port, '/files/0/design/proto.html')).headers['content-security-policy'], /sandbox allow-scripts/);
    assert.strictEqual((await get(port, '/files/0/design/p.js')).status, 200);
    for (const bad of ['/files/0/.env', '/files/0/..%2Foutside.md', '/files/0/docs/link.md', '/files/9/tasks.md'])
      assert.strictEqual((await get(port, bad)).status, 404, bad);
    assert.strictEqual((await get(port, '/api/overview', { host: 'evil.example' })).status, 403);

    const post = (url, body, origin) => fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: { origin }, body: JSON.stringify(body) });
    assert.strictEqual((await post('/api/done', { i: 0, task: 'Check the screen' }, 'http://evil.example')).status, 403);
    assert.strictEqual((await post('/api/done', { i: 0, task: 'Check the screen' }, `http://127.0.0.1:${port}`)).status, 200);
    assert.match(fs.readFileSync(path.join(dir, 'tasks.md'), 'utf8'), /- ✅ Check the screen/);
  } finally {
    assert.match(run('stop'), /stopped|not running/);
  }
  await assert.rejects(get(port, '/api/ping'));
  assert.match(run('status'), /Not running/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('init asks first, keeps the folder private, keeps existing files, shares on request', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tpk-'));
  const home = path.join(tmp, 'home'), dir = path.join(tmp, 'my app'), state = path.join(tmp, 'state');
  const env = { ...process.env, HOME: home, THEPRODKIT_HOME: state, CODEX_HOME: path.join(home, '.codex'),
    GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@localhost' };
  fs.mkdirSync(home); fs.mkdirSync(dir);
  const git = (...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8' });
  const run = (...a) => execFileSync(process.execPath, [cli, ...a], { env, cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  fs.writeFileSync(path.join(dir, 'Idea.md'), 'my own words\n');
  fs.mkdirSync(path.join(home, '.claude')); fs.writeFileSync(path.join(home, '.claude/CLAUDE.md'), 'mine\n');

  assert.match(run('preview'), /nothing was written/);
  assert.ok(!fs.existsSync(state));
  assert.match(run('init'), /Nothing written/);
  assert.ok(!fs.existsSync(path.join(dir, '.theprodkit')));
  assert.strictEqual(fs.readFileSync(path.join(home, '.claude/CLAUDE.md'), 'utf8'), 'mine\n');

  run('init', '--name', 'My App', '--yes');
  const read = p => fs.readFileSync(path.join(dir, p), 'utf8');
  assert.match(read('.theprodkit/theprodkit.md'), /\| idea \| `Idea\.md` \|/);
  assert.ok(!fs.existsSync(path.join(dir, '.theprodkit/idea.md')));
  assert.strictEqual(read('Idea.md'), 'my own words\n');
  assert.strictEqual(git('status', '--porcelain'), '?? Idea.md\n');
  assert.ok(fs.existsSync(path.join(dir, '.theprodkit/.git')));
  const claude = fs.readFileSync(path.join(home, '.claude/CLAUDE.md'), 'utf8');
  assert.ok(claude.startsWith('mine\n') && claude.includes('.theprodkit/theprodkit.md'));
  run('init', '--yes');
  assert.strictEqual(fs.readFileSync(path.join(home, '.claude/CLAUDE.md'), 'utf8'), claude);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(state, 'apps.json'))).map(a => [a.name, a.tasks]), [['My App', '.theprodkit/tasks.md']]);

  const port = await freePort();
  try {
    run('start', '--port', String(port), '--no-skill');
    const app = JSON.parse((await get(port, '/api/app?i=0')).body);
    assert.strictEqual(app.modules[0].name, 'Planning');
    assert.ok(app.resources.some(r => r.path === '.theprodkit/tasks.md'));
    assert.ok(!app.resources.some(r => r.path.includes('.theprodkit/.git')));
    assert.strictEqual((await get(port, '/files/0/.theprodkit/tasks.md')).status, 200);
    assert.strictEqual((await get(port, '/files/0/.theprodkit/.git/config')).status, 404);
  } finally { run('stop'); }

  assert.match(run('share'), /Committed \.theprodkit\/ to the project/);
  assert.match(git('ls-files'), /\.theprodkit\/tasks\.md/);
  assert.ok(!fs.existsSync(path.join(dir, '.theprodkit/.git')));
  assert.strictEqual(fs.readdirSync(path.join(state, 'history')).length, 1);
  fs.rmSync(tmp, { recursive: true, force: true });
});
