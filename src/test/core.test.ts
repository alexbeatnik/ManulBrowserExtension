import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, test } from 'node:test';

import { loadBundledCatalogue, mergeSchema, syntaxToSnippet } from '../core/catalogue';
import { RECOMMENDED_ENGINE, compareVersions, engineGaps, findEngines, parseFlags, parseVersion, probeEngine, supports } from '../core/engine';
import {
  findHookScript,
  hookEnvironment,
  resolveHookScript,
  scanHookScript,
} from '../core/hooks';
import { StepLocator, formatHunt, indentForInsert, isReportedStep, parseHunt } from '../core/huntDoc';
import { latestReport } from '../core/reports';
import { EXPLAIN_MARKER, LineSplitter, PAUSE_MARKER, VARS_MARKER, buildArgs, parseStdoutLine } from '../core/runner';

// Every folder tmp() makes is removed when the file's tests are done. They
// were left behind, eleven a run, in the system's temp folder.
const made: string[] = [];
after(() => made.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manul-ext-'));
  made.push(dir);
  return dir;
}

function touch(file: string, text = ''): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

// ── engine ──────────────────────────────────────────────────────────────────

test('an engine is found in each of the three places it can be installed', () => {
  const root = tmp();
  const npm = touch(path.join(root, 'node_modules', '@manul-browser', 'engine-linux-x64', 'bin', 'manul'));
  const py = touch(path.join(root, '.venv', 'lib', 'python3.12', 'site-packages', 'manul', '_bin', 'manul'));
  touch(path.join(root, '.venv', 'bin', 'python3'));
  const go = touch(path.join(root, 'bin', 'manul'));

  const found = findEngines([root], { platform: 'linux', arch: 'x64', env: {}, home: root });
  assert.deepEqual(
    found.map((c) => [c.source, c.path]),
    [
      ['npm', npm],
      ['python', py],
      ['go', go],
    ],
  );
  assert.equal(found[1].python, path.join(root, '.venv', 'bin', 'python3'));
});

test('the Windows layouts are found too', () => {
  const root = tmp();
  const npm = touch(path.join(root, 'node_modules', '@manul-browser', 'engine-win32-x64', 'bin', 'manul.exe'));
  const py = touch(path.join(root, 'venv', 'Lib', 'site-packages', 'manul', '_bin', 'manul.exe'));
  const found = findEngines([root], { platform: 'win32', arch: 'x64', env: {}, home: root });
  assert.deepEqual(found.map((c) => c.path), [npm, py]);
});

test('an explicit engine path comes first', () => {
  const root = tmp();
  touch(path.join(root, 'node_modules', '@manul-browser', 'engine-linux-x64', 'bin', 'manul'));
  const custom = touch(path.join(root, 'tools', 'manul'));
  const found = findEngines([root], { custom: 'tools/manul', platform: 'linux', arch: 'x64', env: {}, home: root });
  assert.equal(found[0].path, custom);
  assert.equal(found[0].source, 'setting');
});

test('npm packages are resolved from parent folders, as Node resolves them', () => {
  const root = tmp();
  const npm = touch(path.join(root, 'node_modules', '@manul-browser', 'engine-darwin-arm64', 'bin', 'manul'));
  const sub = path.join(root, 'packages', 'e2e');
  fs.mkdirSync(sub, { recursive: true });
  const found = findEngines([sub], { platform: 'darwin', arch: 'arm64', env: {}, home: root });
  assert.equal(found[0].path, npm);
});

test('a pip launcher on PATH is resolved to the binary behind it', () => {
  // Laid out for the host platform: PATH is split on the host's separator.
  const win = process.platform === 'win32';
  const root = tmp();
  const env = path.join(root, 'tools-env');
  const scripts = path.join(env, win ? 'Scripts' : 'bin');
  touch(path.join(scripts, win ? 'manul.exe' : 'manul'));
  touch(path.join(scripts, win ? 'python.exe' : 'python3'));
  const site = win ? path.join(env, 'Lib', 'site-packages') : path.join(env, 'lib', 'python3.11', 'site-packages');
  const real = touch(path.join(site, 'manul', '_bin', win ? 'manul.exe' : 'manul'));
  const found = findEngines([path.join(root, 'project')], { env: { PATH: scripts }, home: root });
  assert.equal(found.length, 1);
  assert.equal(found[0].path, real);
  assert.equal(found[0].source, 'python');
});

test('an sdist install has the package and no engine, and is not offered', () => {
  const root = tmp();
  touch(path.join(root, '.venv', 'lib', 'python3.12', 'site-packages', 'manul', '__init__.py'));
  assert.deepEqual(findEngines([root], { platform: 'linux', arch: 'x64', env: {}, home: root }), []);
});

test('version and flags are read from what the engine prints', () => {
  assert.equal(parseVersion('manul 0.1.2\n'), '0.1.2');
  assert.equal(parseVersion('nothing here'), '');
  const flags = parseFlags('usage: manul\n\nFlags:\n  -hooks string\n    \tpath\n  -jsonl\n    \tstream\n');
  assert.ok(flags.has('hooks') && flags.has('jsonl'));
  assert.ok(!flags.has('path'));
});

// Since engine 0.2.1 `manul --help` is a usage of every subcommand, without
// --jsonl, --hooks, --debug and --locale: read from there, a run went without
// live results, its hook script and its first pause.
test('flags are read from the help of run, not of manul', { skip: process.platform === 'win32' && 'the fake engine is a shell script' }, async () => {
  const engine = path.join(tmp(), 'manul');
  fs.writeFileSync(
    engine,
    [
      '#!/bin/sh',
      'case "$*" in',
      '  --version) echo "manul 0.2.2" ;;',
      '  "run --help") printf "Usage of run:\\n  -hooks string\\n  -jsonl\\n  -debug\\n  -locale string\\n" ;;',
      '  *) printf "Usage:\\n  manul run <target> [flags]\\n\\nCore Flags:\\n  --headless   Headless\\n" ;;',
      'esac',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  const info = await probeEngine({ path: engine, source: 'path', detail: '' });
  assert.equal(info.version, '0.2.2');
  assert.deepEqual([...info.flags].sort(), ['debug', 'hooks', 'jsonl', 'locale']);
  assert.deepEqual(buildArgs('a.hunt', { hooks: 'h.py', stepThrough: true }, info).dropped, []);
});

test('versions compare by number, not as text', () => {
  assert.equal(parseVersion('manul 0.1.6\n'), '0.1.6');
  assert.equal(compareVersions('0.1.10', '0.1.9'), 1);
  assert.equal(compareVersions('0.1.2', '0.1.6'), -1);
  assert.equal(compareVersions('v0.1.6', '0.1.6'), 0);
  assert.equal(compareVersions('0.2', '0.1.6'), 1);
});

test('an engine whose help could not be read is assumed to support a flag', () => {
  const base = { path: 'x', source: 'path' as const, detail: '', version: '0.1.0' };
  assert.equal(supports({ ...base, flags: new Set() }, 'hooks'), true);
  assert.equal(supports({ ...base, flags: new Set(['jsonl']) }, 'hooks'), false);
});

// ── hooks ───────────────────────────────────────────────────────────────────

test('the nearest hook script at or above the hunt wins', () => {
  const root = tmp();
  const top = touch(path.join(root, 'manul_hooks.py'));
  const hunt = touch(path.join(root, 'tests', 'checkout', 'pay.hunt'));
  assert.equal(findHookScript(hunt, root), top);

  const near = touch(path.join(root, 'tests', 'checkout', 'manul_hooks.mjs'));
  assert.equal(findHookScript(hunt, root), near);
});

test('the search stops at the workspace root', () => {
  const outer = tmp();
  touch(path.join(outer, 'manul_hooks.py'));
  const root = path.join(outer, 'project');
  const hunt = touch(path.join(root, 'a.hunt'));
  assert.equal(findHookScript(hunt, root), undefined);
});

test('hook pickup can be switched off or pointed at one file', () => {
  const root = tmp();
  touch(path.join(root, 'manul_hooks.py'));
  const other = touch(path.join(root, 'support', 'hooks.py'));
  const hunt = touch(path.join(root, 'a.hunt'));
  assert.equal(resolveHookScript(hunt, root, { enabled: false, path: '' }), undefined);
  assert.equal(resolveHookScript(hunt, root, { enabled: true, path: 'support/hooks.py' }), other);
  assert.equal(resolveHookScript(hunt, root, { enabled: true, path: 'missing.py' }), undefined);
});

test('a Python hook script is read for what it registers', () => {
  const scan = scanHookScript(
    [
      'import manul',
      '',
      '@manul.before_all',
      'def login(ctx):',
      '    ctx.set("token", "x")',
      '',
      '@manul.before_group("smoke")',
      'def seed(ctx): pass',
      '',
      '@manul.custom_control(page="Checkout", target="Signature Pad")',
      'def sign(ctx): pass',
      '',
      "@manul.call('compute_total')",
      'def compute_total(ctx): return "1"',
      '',
      '@manul.custom_control("Checkout", "Coupon")',
      'def coupon(ctx): pass',
      '',
      '@manul.custom_control(manul.ANY_PAGE, "Date Picker")',
      'def date(ctx): pass',
      '',
      '@manul.custom_control("*", target="Magic box")',
      'def magic(ctx): pass',
      '',
      'manul.serve_hooks()',
    ].join('\n'),
    'manul_hooks.py',
  );
  assert.equal(scan.serves, true);
  assert.deepEqual(
    scan.handlers.map((h) => [h.kind, h.name, h.page, h.handler, h.line]),
    [
      ['before_all', '', '', 'login', 2],
      ['before_group', 'smoke', '', 'seed', 6],
      ['custom_control', 'Signature Pad', 'Checkout', 'sign', 9],
      ['call', 'compute_total', '', 'compute_total', 12],
      // Positionally the page comes first.
      ['custom_control', 'Coupon', 'Checkout', 'coupon', 15],
      ['custom_control', 'Date Picker', '', 'date', 18],
      ['custom_control', 'Magic box', '', 'magic', 21],
    ],
  );
});

test('a script that never serves is noticed', () => {
  const scan = scanHookScript('import manul\n@manul.before_all\ndef a(ctx): pass\n', 'manul_hooks.py');
  assert.equal(scan.serves, false);
});

test('a JavaScript hook script is read for what it registers', () => {
  const scan = scanHookScript(
    [
      "import { beforeAll, afterGroup, customControl, call, serveHooks } from 'manul-browser';",
      "beforeAll((ctx) => { ctx.variables.token = 'x'; ctx.variables['base_url'] = 'y'; });",
      "afterGroup('smoke', cleanup);",
      "customControl({ page: 'Checkout', target: 'Signature Pad' }, sign);",
      "customControl('Date Picker', (ctx) => {});",
      "customControl({ page: '*', target: 'Magic box' }, magic);",
      "call('compute_total', (ctx) => '1');",
      'handler.call(this);',
      'await serveHooks();',
    ].join('\n'),
    'manul_hooks.mjs',
  );
  assert.equal(scan.serves, true);
  assert.deepEqual(scan.variables, ['token', 'base_url']);
  assert.deepEqual(
    scan.handlers.map((h) => [h.kind, h.name, h.page]),
    [
      ['before_all', '', ''],
      ['after_group', 'smoke', ''],
      ['custom_control', 'Signature Pad', 'Checkout'],
      ['custom_control', 'Date Picker', ''],
      ['custom_control', 'Magic box', ''],
      ['call', 'compute_total', ''],
    ],
  );
});

test('a Python hook script runs under the interpreter the engine came from', () => {
  const engine = { path: 'e', source: 'python' as const, detail: '', version: '0.1.2', flags: new Set<string>(), python: '/env/bin/python3' };
  const env = hookEnvironment('/p/manul_hooks.py', ['/p'], engine, { python: '', node: '' }, {});
  assert.equal(env.MANUL_PYTHON, '/env/bin/python3');
  const configured = hookEnvironment('/p/manul_hooks.py', ['/p'], engine, { python: 'python3.12', node: '' }, {});
  assert.equal(configured.MANUL_PYTHON, 'python3.12');
});

test('with a standalone engine, the environment that has the binding is used', () => {
  const root = tmp();
  touch(path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3'));
  const site =
    process.platform === 'win32'
      ? path.join(root, '.venv', 'Lib', 'site-packages')
      : path.join(root, '.venv', 'lib', 'python3.12', 'site-packages');
  touch(path.join(site, 'manul', '__init__.py'));
  const env = hookEnvironment(path.join(root, 'manul_hooks.py'), [root], undefined, { python: '', node: '' }, {});
  assert.ok(env.MANUL_PYTHON?.startsWith(path.join(root, '.venv')));
});

// ── hunt documents ──────────────────────────────────────────────────────────

const HUNT = [
  '@context: demo',
  '@title: orders',
  '@tags: smoke, checkout',
  '',
  'STEP 1: Open the app',
  '    NAVIGATE to {base_url}',
  "    FILL 'API token' field with '{token}'",
  "    CLICK 'Sign in' button",
  '',
  'STEP 2: Again',
  '    REPEAT 2 TIMES:',
  "        CLICK 'Sign in' button",
  '    CALL HOST compute_total into {total}',
  'DONE.',
].join('\n');

test('a hunt is outlined into headers, STEP blocks and command lines', () => {
  const o = parseHunt(HUNT);
  assert.equal(o.title, 'orders');
  assert.deepEqual(o.tags, ['smoke', 'checkout']);
  assert.deepEqual(o.steps.map((s) => [s.header, s.line, s.endLine]), [
    ['STEP 1: Open the app', 4, 7],
    ['STEP 2: Again', 9, 12],
  ]);
  assert.equal(o.commands.length, 6);
  assert.deepEqual(o.calls, [{ name: 'compute_total', line: 12 }]);
  assert.equal(o.page, '');
});

// A page object (engine 0.1.7) is not a test: the Test Explorer leaves out a
// file with @page:.
test('a page file is told by its @page header', () => {
  const o = parseHunt(['@page: Login', '@url: /login.html', "@expect: 'Sign in'", '', 'STEP SignIn:', "    FILL 'Email' field with '{email}'", 'DONE.'].join('\n'));
  assert.equal(o.page, 'Login');
  assert.equal(o.steps.length, 1);
});

// Most hunts write [TEARDOWN] straight after the last STEP, with no DONE.
test('[SETUP] and [TEARDOWN] belong to no STEP', () => {
  const hunt = [
    '[SETUP]',
    "    PRINT 'ready'",
    '[END SETUP]',
    '',
    'STEP 1: Open',
    '    NAVIGATE to {site}',
    '',
    '[TEARDOWN]',
    "    CLICK 'Sign out'",
    '[END TEARDOWN]',
  ].join('\n');
  const o = parseHunt(hunt);
  assert.deepEqual(o.steps.map((s) => [s.header, s.line, s.endLine]), [['STEP 1: Open', 4, 5]]);
  assert.deepEqual(o.commands.map((c) => c.step), [-1, 0, -1]);
  const loc = new StepLocator(o);
  assert.equal(loc.locate("PRINT 'ready'", '[SETUP]'), 1);
  assert.equal(loc.locate('NAVIGATE to {site}', 'STEP 1: Open'), 5);
  const cleanup = loc.locate("CLICK 'Sign out'", '[TEARDOWN]');
  assert.equal(cleanup, 8);
  assert.equal(loc.stepAt(cleanup!), undefined);
});

test('reported steps are mapped back to their lines, repeats included', () => {
  const loc = new StepLocator(parseHunt(HUNT));
  assert.equal(loc.locate('NAVIGATE to {base_url}', 'STEP 1: Open the app'), 5);
  assert.equal(loc.locate("CLICK 'Sign in' button", 'STEP 1: Open the app'), 7);
  // The same text in another block, twice: the loop body, both passes.
  assert.equal(loc.locate("CLICK 'Sign in' button", 'STEP 2: Again'), 11);
  assert.equal(loc.locate("CLICK 'Sign in' button", 'STEP 2: Again'), 11);
  assert.equal(loc.locate('no such step'), undefined);
});

test('a step the engine reports without its inline comment is still placed', () => {
  // The engine strips a trailing "# comment" before it reports a step.
  const hunt = [
    'STEP 1: Tabs',
    "    CLICK the 'Open' link   # opens a tab",
    '    SWITCH TO TAB 1 # back',
    "    PRESS #  # the hash key",
    "    PRINT 'Issue # 5'",
    'DONE.',
  ].join('\n');
  const loc = new StepLocator(parseHunt(hunt));
  assert.equal(loc.locate("CLICK the 'Open' link", 'STEP 1: Tabs'), 1);
  assert.equal(loc.locate('SWITCH TO TAB 1', 'STEP 1: Tabs'), 2);
  assert.equal(loc.locate('PRESS #', 'STEP 1: Tabs'), 3);
  assert.equal(loc.locate("PRINT 'Issue # 5'", 'STEP 1: Tabs'), 4);
  // Only a comment may follow: a longer step is a different step.
  assert.equal(isReportedStep("CLICK 'a' and more", "CLICK 'a'"), false);
  assert.equal(isReportedStep("CLICK 'a'#x", "CLICK 'a'"), false);
});

test('an inserted step takes the indentation of the block it lands in', () => {
  const lines = ['@title: x', '', 'STEP 1: A', '', "    CLICK 'a'", '', '    IF button \'Save\' exists:', '', '      ', 'DONE.', ''];
  assert.equal(indentForInsert(lines, 1), '');
  assert.equal(indentForInsert(lines, 3), '    ');
  assert.equal(indentForInsert(lines, 5), '    ');
  assert.equal(indentForInsert(lines, 7), '        ');
  assert.equal(indentForInsert(lines, 8), '      ');
  assert.equal(indentForInsert(lines, 10), '');
});

test('formatting keeps blocks whose opener carries a comment', () => {
  assert.deepEqual(formatHunt(['STEP 1: A', "IF button 'Save' exists:  # only on edit", "  CLICK 'Save'", 'ELSE:  # new', "  CLICK 'New'", 'DONE.']), [
    'STEP 1: A',
    "    IF button 'Save' exists:  # only on edit",
    "        CLICK 'Save'",
    '    ELSE:  # new',
    "        CLICK 'New'",
    'DONE.',
  ]);
});

test('formatting indents commands and nested blocks', () => {
  const src = [
    '@title: x',
    'STEP 1: A',
    "CLICK 'a'",
    '  IF button \'Save\' exists:',
    "      CLICK 'Save'",
    '# a note at the margin',
    '  ELSE:',
    "      CLICK 'Other'",
    "  CLICK 'after'",
    'DONE.',
  ];
  assert.deepEqual(formatHunt(src), [
    '@title: x',
    'STEP 1: A',
    "    CLICK 'a'",
    "    IF button 'Save' exists:",
    "        CLICK 'Save'",
    '    # a note at the margin',
    '    ELSE:',
    "        CLICK 'Other'",
    "    CLICK 'after'",
    'DONE.',
  ]);
});

test('formatting an already formatted hunt changes nothing', () => {
  const lines = HUNT.split('\n');
  assert.deepEqual(formatHunt(lines), lines);
});

// ── runner ──────────────────────────────────────────────────────────────────

test('arguments carry the hook script and leave out what the engine lacks', () => {
  const engine = { path: 'e', source: 'path' as const, detail: '', version: '0.1.0', flags: new Set(['jsonl', 'headless', 'browser']) };
  const { args, dropped } = buildArgs('a.hunt', { hooks: 'manul_hooks.py', browser: 'firefox', headless: true }, engine);
  assert.deepEqual(args, ['run', 'a.hunt', '--jsonl', '--browser', 'firefox', '--headless']);
  assert.deepEqual(dropped, ['--hooks']);

  const withLocale = buildArgs('a.hunt', { locale: 'uk-UA', browser: 'firefox' });
  assert.deepEqual(withLocale.args, ['run', 'a.hunt', '--jsonl', '--browser', 'firefox', '--locale', 'uk-UA']);
  const old = buildArgs('a.hunt', { locale: 'uk-UA' }, engine);
  assert.deepEqual(old.dropped, ['--locale']);

  const full = buildArgs('a.hunt', { hooks: 'h.py', breakLines: [3, 9], headless: false });
  assert.deepEqual(full.args, ['run', 'a.hunt', '--jsonl', '--headless=false', '--hooks', 'h.py', '--break-lines', '3,9']);
});

test('run variables and isolation reach the engine that has them', () => {
  const vars = { site: 'https://staging.example.com', user: 'ada' };
  const now = buildArgs('a.hunt', { vars, isolate: false });
  assert.deepEqual(now.args, ['run', 'a.hunt', '--jsonl', '--var', 'site=https://staging.example.com', '--var', 'user=ada', '--isolate=false']);
  assert.deepEqual(buildArgs('a.hunt', { isolate: true }).args, ['run', 'a.hunt', '--jsonl', '--isolate']);
  assert.deepEqual(buildArgs('a.hunt', { vars: {} }).args, ['run', 'a.hunt', '--jsonl']);
  const older = { path: 'e', source: 'path' as const, detail: '', version: '0.1.6', flags: new Set(['jsonl', 'locale']) };
  const old = buildArgs('a.hunt', { vars, isolate: false }, older);
  assert.deepEqual(old.args, ['run', 'a.hunt', '--jsonl']);
  assert.deepEqual(old.dropped, ['--var', '--isolate']);
});

test('stdout lines are told apart', () => {
  assert.equal(parseStdoutLine('{"event":"step","data":{"step":"X","success":true}}')?.kind, 'step');
  assert.equal(parseStdoutLine('{"event":"result","data":{"success":false}}')?.kind, 'result');
  const pause = parseStdoutLine(`${PAUSE_MARKER}{"step":"CLICK 'a'","idx":3}`);
  assert.deepEqual(pause, { kind: 'pause', data: { step: "CLICK 'a'", idx: 3 } });
  assert.equal(parseStdoutLine(`${EXPLAIN_MARKER}{"step":"s","score":0.5}`)?.kind, 'explain');
  assert.deepEqual(parseStdoutLine(`${VARS_MARKER}{"user":"ann","n":"3"}`), { kind: 'vars', data: { user: 'ann', n: '3' } });
  assert.deepEqual(parseStdoutLine(`${VARS_MARKER}{}`), { kind: 'vars', data: {} });
  assert.deepEqual(parseStdoutLine(`${VARS_MARKER}oops`), { kind: 'vars', data: {} });
  assert.deepEqual(parseStdoutLine('{not json'), { kind: 'text', data: '{not json' });
  assert.equal(parseStdoutLine(''), undefined);
});

test('lines split across chunks are put back together', () => {
  const s = new LineSplitter();
  assert.deepEqual(s.push('{"a":'), []);
  assert.deepEqual(s.push('1}\r\n{"b":2}\npart'), ['{"a":1}', '{"b":2}']);
  assert.deepEqual(s.flush(), ['part']);
});

// ── catalogue ───────────────────────────────────────────────────────────────

test('the bundled catalogue loads and a newer engine can add to it', () => {
  const cat = loadBundledCatalogue(path.join(__dirname, '..', '..', 'data', 'dsl.json'));
  assert.ok(cat.commands.length > 30);
  const merged = mergeSchema(cat, {
    version: '9.9.9',
    verbs: [
      { verb: 'CLICK', syntax: "Click the '<label>'" },
      { verb: 'TELEPORT', syntax: "TELEPORT to '<place>'", note: 'from a newer engine' },
    ],
  });
  assert.equal(merged.version, '9.9.9');
  assert.equal(merged.commands.length, cat.commands.length + 1);
  assert.equal(merged.commands.at(-1)?.snippet, "TELEPORT to '${1:place}'");
});

// Check Setup says what an older engine goes without: everything since its
// version, not only what the newest release added.
test('an older engine is told what it lacks, release by release', () => {
  assert.deepEqual(engineGaps(RECOMMENDED_ENGINE), []);
  assert.deepEqual(engineGaps('0.3.0'), []);
  const since021 = engineGaps('0.2.1');
  assert.equal(since021.length, 1);
  assert.match(since021[0], /where a word begins/);
  assert.equal(engineGaps('0.2.0').length, 2);
  const since019 = engineGaps('0.1.9');
  assert.equal(since019.length, 3);
  assert.match(since019[0], /values read when the step runs/);
  const since016 = engineGaps('0.1.6');
  assert.equal(since016.length, 6);
  assert.match(since016[0], /page objects/);
});

test('the bundled catalogue covers every verb engine 0.2.2 reports', () => {
  const cat = loadBundledCatalogue(path.join(__dirname, '..', '..', 'data', 'dsl.json'));
  assert.equal(cat.version, '0.2.2');
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'test', 'fixtures', 'schema-0.2.2.json'), 'utf8'));
  const merged = mergeSchema(cat, schema);
  assert.deepEqual(merged.commands.filter((c) => c.live).map((c) => c.label), []);
  assert.ok(cat.commands.some((c) => c.label === 'SWITCH TO TAB'));
  assert.ok(cat.commands.some((c) => c.label === 'VERIFY PAGE'));
});

test('the grammar knows SWITCH TO TAB and inline comments', () => {
  const grammar = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'syntaxes', 'hunt.tmLanguage.json'), 'utf8'));
  const re = (name: string): RegExp => {
    const src: string = grammar.repository[name].match;
    return src.startsWith('(?i)') ? new RegExp(src.slice(4), 'i') : new RegExp(src);
  };
  const verb = re('system-keyword');
  assert.equal("SWITCH TO TAB 'Product'".match(verb)?.[1], 'SWITCH TO TAB');
  assert.equal('switch tab 2'.match(verb)?.[1], 'switch tab');
  assert.equal("Right-click the 'Row'".match(verb)?.[1], 'Right-click');
  const comment = re('inline-comment');
  assert.equal("CLICK 'a'  # note".match(comment)?.[0], '# note');
  assert.equal('PRESS #'.match(comment), null);
  assert.equal('PRESS #  # the hash key'.match(comment)?.[0], '# the hash key');
  assert.equal('WAIT FOR SELECTOR #main'.match(comment), null);
  assert.equal('SET {c} = #fff'.match(comment), null);
});

test('the grammar knows the headers of a page file', () => {
  const grammar = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'syntaxes', 'hunt.tmLanguage.json'), 'utf8'));
  const header = new RegExp(grammar.repository.metadata.patterns[0].match);
  for (const line of ['@page: Login', '@url: /login.html', "@expect: 'Sign in'", '@title: orders']) {
    assert.ok(header.test(line), line);
  }
});

// ── reports ─────────────────────────────────────────────────────────────────

test('the newest report is found, in the per-hunt naming and the old one', () => {
  const root = tmp();
  assert.equal(latestReport(root), undefined);
  const old = touch(path.join(root, 'reports', 'manul_report.html'));
  const a = touch(path.join(root, 'reports', 'report_Login_20261126_101500_1.html'));
  touch(path.join(root, 'reports', 'run_history.jsonl'));
  fs.utimesSync(old, new Date(1000), new Date(1000));
  fs.utimesSync(a, new Date(5000), new Date(5000));
  assert.equal(latestReport(root), a);
  fs.utimesSync(old, new Date(9000), new Date(9000));
  assert.equal(latestReport(root), old);
});

test('schema syntax becomes a snippet', () => {
  assert.equal(syntaxToSnippet("Fill '<label>' with '<value>'"), "Fill '${1:label}' with '${2:value}'");
  assert.equal(syntaxToSnippet('Scroll down|up'), 'Scroll ${1|down,up|}');
});
