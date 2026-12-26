// The tests of what we changed. The official release passed OpenChamber's full test run before it
// came out, so a build of ours runs only the test files that belong to files we changed since then.
// A file that fails gets two more runs, because a busy Mac makes some time out.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const TRIES = 3;
const PACKAGES = ['sdk', 'ui', 'electron', 'web'];
const TEST_FILE = /\.test\.(?:[cm]?js|tsx?)$/;
const ENDINGS = ['js', 'mjs', 'cjs', 'ts', 'tsx'];

/** Tests that fail on this Mac with the untouched official release too. */
export const KNOWN_FAILURES = [
  // external-plugin-bridge.test.js, seen with 2.12.0
  'stays dormant when closed, activates tools and hides builtins when running, and restores on close',
  'registers extension skills and commands while active and clears them on close',
  // spaces/code-in.test.js, seen with 2.12.0: git's own watcher does not start in the test's control step
  'starts no fsmonitor daemon for a user with core.fsmonitor=true, and leaves none of its files',
];

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const exceptKnown = (known) => (known.length > 0 ? ['-t', `^(?!.*(?:${known.map(escape).join('|')}))`] : []);

/** The test files among the changed files, and those next to a changed source file. */
export const testsOf = (changed, exists) => [...new Set(changed.flatMap((file) => {
  if (!PACKAGES.some((name) => file.startsWith(`packages/${name}/`))) return [];
  if (TEST_FILE.test(file)) return [file];
  const { dir, name } = path.posix.parse(file);
  return ENDINGS.map((ending) => `${dir}/${name}.test.${ending}`);
}))].filter(exists).sort();

export const commandFor = (file, source) => {
  const [, name] = file.split('/');
  const cwd = `packages/${name}`;
  const local = file.slice(cwd.length + 1);
  if (name === 'web' && local.startsWith('server/')) return { cwd, command: 'bun', args: ['x', 'vitest', 'run', ...exceptKnown(KNOWN_FAILURES), local] };
  if (/from ['"]node:test['"]/.test(source)) return { cwd, command: 'node', args: ['--test', local] };
  if (name === 'web') return { cwd, command: 'bun', args: ['x', 'vitest', 'run', local] };
  return { cwd, command: 'bun', args: ['test', '--conditions=openchamber-source', local] };
};

// Read at each run: the release puts the pinned Bun on PATH only after this file has loaded.
// It may also carry a commit address, and the app's git tests expect none.
export const testEnv = () => {
  const { GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL, GIT_COMMITTER_NAME, GIT_COMMITTER_EMAIL, ...env } = process.env;
  return env;
};

const run = (cwd, command, args) => {
  const result = spawnSync(command, args, { cwd, env: testEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 * 1024 });
  if (result.error) throw result.error;
  return result;
};

/** The files that fail every time. */
export const testChanges = (root, official) => {
  const diff = run(root, 'git', ['diff', '--name-only', official, 'HEAD']);
  if (diff.status !== 0) throw new Error(diff.stderr);
  const own = ['scripts/own-version/version.test.mjs', 'scripts/own-version/tests.test.mjs'];
  const files = [...own, ...testsOf(diff.stdout.split('\n').filter(Boolean), (file) => fs.existsSync(path.join(root, file)))];
  console.log(`[own-version] ${files.length} test files belong to our changes`);
  return files.filter((file) => {
    const { cwd, command, args } = own.includes(file)
      ? { cwd: '.', command: 'node', args: ['--test', file] }
      : commandFor(file, fs.readFileSync(path.join(root, file), 'utf8'));
    let result;
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      result = run(path.join(root, cwd), command, args);
      if (result.status === 0) return false;
      console.log(`[own-version] failed, try ${attempt + 1} of ${TRIES}: ${file}`);
    }
    console.error(`${result.stdout}${result.stderr}`.slice(-6000));
    return true;
  });
};
