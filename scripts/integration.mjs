#!/usr/bin/env node
// Runs src/test/integration inside a real VS Code, against a real engine and a
// real browser.
//
//   npm run test:integration
//   npm run test:integration -- --browser firefox
//   npm run test:integration -- --engine ../manul-browser/dist/manul --code /path/to/Code
//
// It copies src/test/integration/workspace to a temporary folder, so a run
// leaves nothing in the repository (the suite writes .vscode/settings.json,
// the engine its reports), and starts a VS Code of its own, with a profile in
// .vscode-test/, the extension under development and the suite.
//
// The engine is --engine or MANUL_ENGINE; otherwise one built from a
// checkout of manul-browser beside this repository (go build ./cmd/manul);
// otherwise whatever manul the extension finds on PATH. Either of the first
// two is put at bin/manul in the copy, where the extension finds a project's
// own binary, so the suite's "found without a setting" holds.
//
// The hook script imports the Python binding: from that checkout when there
// is one (PYTHONPATH), otherwise as installed (pip install manul-browser).
//
// VS Code is --code or VSCODE_PATH, by default the macOS install. Elsewhere
// give the executable itself (code on Linux is usually /usr/share/code/code,
// Code.exe on Windows), not the command-line wrapper, which returns before
// the suite has run.

import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'src', 'test', 'integration', 'workspace');
const suite = path.join(root, 'out', 'test', 'integration', 'index.js');
const sibling = path.resolve(root, '..', 'manul-browser');

const opts = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const m = argv[i].match(/^--(browser|engine|code)(?:=(.*))?$/);
  if (!m) fail(`unknown argument ${argv[i]} (want --browser, --engine or --code)`);
  opts[m[1]] = m[2] ?? argv[++i];
}

function fail(message) {
  console.error(`integration: ${message}`);
  process.exit(2);
}

if (!fs.existsSync(suite)) fail(`${path.relative(root, suite)} is not built: npm run compile`);

const code =
  opts.code ?? process.env.VSCODE_PATH ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
if (!fs.existsSync(code)) fail(`no VS Code at ${code}: give its executable with --code or VSCODE_PATH`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'manul-ext-integration-'));
const workspace = path.join(tmp, 'workspace');
fs.cpSync(fixture, workspace, { recursive: true });

const exe = process.platform === 'win32' ? 'manul.exe' : 'manul';
const bin = path.join(workspace, 'bin', exe);
fs.mkdirSync(path.dirname(bin));
const engine = opts.engine ?? process.env.MANUL_ENGINE;
if (engine) {
  fs.copyFileSync(path.resolve(engine), bin);
  fs.chmodSync(bin, 0o755);
  console.log(`engine: ${path.resolve(engine)}`);
} else if (fs.existsSync(path.join(sibling, 'core', 'go.mod'))) {
  console.log(`engine: built from ${path.join(sibling, 'core')}`);
  execFileSync('go', ['build', '-o', bin, './cmd/manul'], { cwd: path.join(sibling, 'core'), stdio: 'inherit' });
} else {
  console.log('engine: manul on PATH');
}

const env = { ...process.env, MANUL_EXT_TEST_REPORT: path.join(tmp, 'report.txt') };
const binding = path.join(sibling, 'bindings', 'python');
if (fs.existsSync(path.join(binding, 'manul', '__init__.py'))) {
  env.PYTHONPATH = [binding, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
}

if (opts.browser) {
  fs.mkdirSync(path.join(workspace, '.vscode'));
  fs.writeFileSync(
    path.join(workspace, '.vscode', 'settings.json'),
    JSON.stringify({ 'manulBrowser.run.browser': opts.browser }, null, 2) + '\n',
  );
}
console.log(`browser: ${opts.browser ?? 'the engine default'}`);

// In the repository rather than the temp folder: VS Code listens on a socket
// in its profile, and a socket path longer than about 100 characters fails.
const profile = path.join(root, '.vscode-test');
const log = fs.openSync(path.join(tmp, 'vscode.log'), 'w');
const child = spawn(
  code,
  [
    workspace,
    `--extensionDevelopmentPath=${root}`,
    `--extensionTestsPath=${suite}`,
    `--user-data-dir=${path.join(profile, 'u')}`,
    `--extensions-dir=${path.join(profile, 'x')}`,
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
  ],
  { env, stdio: ['ignore', log, log] },
);

child.on('error', (err) => fail(`could not start ${code}: ${err.message}`));
child.on('close', (status) => {
  const report = path.join(tmp, 'report.txt');
  if (fs.existsSync(report)) {
    process.stdout.write(fs.readFileSync(report, 'utf8'));
  } else {
    console.error('The suite wrote no report. The end of VS Code\'s log:');
    console.error(fs.readFileSync(path.join(tmp, 'vscode.log'), 'utf8').split('\n').slice(-30).join('\n'));
  }
  if (status === 0) {
    fs.rmSync(tmp, { recursive: true, force: true });
  } else {
    console.error(`Kept for a look: ${tmp}`);
  }
  process.exit(status ?? 1);
});
