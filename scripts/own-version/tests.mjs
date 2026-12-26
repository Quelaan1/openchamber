// The tests of everything the desktop app ships. A file that fails on a busy Mac gets two more
// runs on its own; it blocks the build only when it fails there too. The tests of the repository's own
// tooling (scripts/) and of the VS Code extension are left out: the app holds neither.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FAILED_FILE = /^(?:FAIL|TIMEOUT) \((bun|node)\) (.+)$/gm;

/** Tests that fail on this Mac with the untouched official release too. */
export const KNOWN_FAILURES = [
  // external-plugin-bridge.test.js, seen with 2.12.0
  'stays dormant when closed, activates tools and hides builtins when running, and restores on close',
  'registers extension skills and commands while active and clears them on close',
  // spaces/code-in.test.js, seen with 2.12.0: git's own watcher does not start in the test's control step
  'starts no fsmonitor daemon for a user with core.fsmonitor=true, and leaves none of its files',
];

const ALONE_TRIES = 2;
const passesAlone = (attempt) => Array.from({ length: ALONE_TRIES }).some(() => attempt().status === 0);

export const failedFiles = (output) => [...output.matchAll(FAILED_FILE)].map(([, runner, file]) => ({ runner, file }));

export const failedSuites = (report, root) => report.testResults
  .filter((suite) => suite.status === 'failed')
  .map((suite) => path.relative(root, suite.name));

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const exceptKnown = (known) => (known.length > 0 ? ['-t', `^(?!.*(?:${known.map(escape).join('|')}))`] : []);

// The release may run with a commit address in the environment; the app's git tests expect none.
// Read at each run: the release puts the pinned Bun on PATH only after this file has loaded.
export const testEnv = () => {
  const { GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL, GIT_COMMITTER_NAME, GIT_COMMITTER_EMAIL, ...env } = process.env;
  return env;
};

const run = (cwd, command, args, stdio = 'inherit') => {
  const result = spawnSync(command, args, { cwd, stdio, env: testEnv(), encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
  if (result.error) throw result.error;
  return result;
};

const testPackage = (root, name) => {
  const cwd = path.join(root, 'packages', name);
  const result = run(cwd, 'bun', ['run', 'test'], ['ignore', 'pipe', 'pipe']);
  if (result.status === 0) return [];
  const failed = failedFiles(result.stderr);
  if (failed.length === 0) {
    console.error(result.stderr.slice(-4000));
    return [`${name}: the test run itself failed`];
  }
  return failed.filter(({ runner, file }) => {
    console.log(`[own-version] once more, alone: packages/${name}/${file}`);
    const args = runner === 'bun' ? ['test', '--conditions=openchamber-source', file] : ['--test', file];
    return !passesAlone(() => run(cwd, runner, args));
  }).map(({ file }) => `packages/${name}/${file}`);
};

const testServer = (root) => {
  const cwd = path.join(root, 'packages', 'web');
  const reportFile = path.join(root, 'packages', 'electron', '.cache', 'own-server-tests.json');
  fs.rmSync(reportFile, { force: true });
  const known = exceptKnown(KNOWN_FAILURES);
  const vitest = (...args) => run(cwd, 'bun', ['x', 'vitest', 'run', ...known, ...args], ['ignore', 'pipe', 'pipe']);
  const result = vitest('--reporter=json', `--outputFile=${reportFile}`);
  const failed = [];
  if (result.status !== 0) {
    const suites = fs.existsSync(reportFile) ? failedSuites(JSON.parse(fs.readFileSync(reportFile, 'utf8')), cwd) : [];
    if (suites.length === 0) {
      console.error(result.stderr.slice(-4000));
      failed.push('web: the test run itself failed');
    }
    for (const file of suites) {
      console.log(`[own-version] once more, alone: packages/web/${file}`);
      let again;
      if (passesAlone(() => { again = vitest(file); return again; })) continue;
      console.error(`${again.stdout}${again.stderr}`.slice(-6000));
      failed.push(`packages/web/${file}`);
    }
  }
  const bundled = fs.readdirSync(path.join(cwd, 'opencode-server')).filter((file) => file.endsWith('.test.mjs')).map((file) => path.join('opencode-server', file));
  if (bundled.length > 0 && run(cwd, 'node', ['--test', ...bundled]).status !== 0) failed.push('packages/web/opencode-server');
  return failed;
};

/** The files that fail even alone. */
export const testApp = (root) => [
  ...(run(root, 'node', ['--test', 'scripts/own-version/version.test.mjs', 'scripts/own-version/tests.test.mjs']).status === 0 ? [] : ['scripts/own-version']),
  ...['sdk', 'ui', 'electron'].flatMap((name) => testPackage(root, name)),
  ...testServer(root),
];
