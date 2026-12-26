#!/usr/bin/env bun
// Usage: bun scripts/own-version/own-version.mjs <check|package|build|release>   (see README.md here)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { OWN_UPDATER_FEED } from '../../packages/electron/updater-feed.mjs';
import { verifyUpdateManifest } from '../../packages/electron/scripts/verify-update-manifest.mjs';
import { renderUpdateNotes } from '../../packages/web/server/lib/changelog/update-notes.ts';
import { compareVersions } from '../../packages/web/server/lib/version-order.ts';
import { testChanges } from './tests.mjs';
import { composeNotes, newestOwn, nextOwn, officialPart, pendingWork } from './version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ELECTRON = path.join(ROOT, 'packages', 'electron');
const DIST = path.join(ELECTRON, 'dist');
const MANIFEST = path.join(ELECTRON, 'package.json');
const CHANGES = 'scripts/own-version/changes.md';
const OFFICIAL_REPO = 'openchamber/openchamber';
const OWN_REPO = 'Quelaan1/openchamber';
const BRANCH = 'release/tur-290-own-mac-version';
const NOTARY_PROFILE = 'openchamber-own';

class Stop extends Error {}

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  return result;
};
const read = (command, args) => {
  const result = run(command, args);
  if (result.status !== 0) throw new Stop(`${command} ${args.join(' ')} failed:\n${result.stderr.trim()}`);
  return result.stdout.trim();
};
const git = (...args) => read('git', args);
const step = (label, command, args, env = {}) => {
  console.log(`\n[own-version] ${label}`);
  if (run(command, args, { stdio: 'inherit', env: { ...process.env, ...env } }).status !== 0) throw new Stop(`Stopped at: ${label}. Nothing was published.`);
};

const isAncestor = (commit, of) => run('git', ['merge-base', '--is-ancestor', commit, of]).status === 0;
const ownTags = () => new Map(git('ls-remote', '--tags', 'fork').split('\n').filter(Boolean).map((line) => {
  const [commit, ref] = line.split('\t');
  return [ref.replace('refs/tags/', ''), commit];
}));

const readState = () => {
  const tag = read('gh', ['api', `repos/${OFFICIAL_REPO}/releases/latest`, '--jq', '.tag_name']);
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Stop(`Unexpected official release name: ${tag}`);
  git('fetch', '--quiet', '--no-tags', 'origin', `refs/tags/${tag}:refs/tags/${tag}`);
  git('fetch', '--quiet', '--no-tags', 'fork', `+refs/heads/${BRANCH}:refs/remotes/fork/${BRANCH}`);
  const tags = ownTags();
  const published = newestOwn([...tags.keys()]);
  return { tag, tags, published, publishedCommit: published ? tags.get(published) : null };
};

const check = () => {
  const { tag, publishedCommit } = readState();
  const branchHead = git('rev-parse', `refs/remotes/fork/${BRANCH}`);
  const work = pendingWork({ official: tag, hasOfficial: isAncestor(tag, branchHead), branchHead, publishedCommit });
  if (work) console.log(`${work} (branch ${branchHead.slice(0, 9)})`);
};

const developerId = () => {
  const identity = /"Developer ID Application: ([^"]+)"/.exec(read('security', ['find-identity', '-v', '-p', 'codesigning']))?.[1];
  if (!identity) throw new Stop('No Developer ID certificate in the keychain. An app signed with another one cannot be updated.');
  return identity;
};

const officialNotes = (from, to) => (from && from !== to
  ? renderUpdateNotes(JSON.parse(fs.readFileSync(path.join(ROOT, 'changelog', 'index.json'), 'utf8')), from, to, compareVersions)
  : null);

const build = ({ version, notes }) => {
  const original = fs.readFileSync(MANIFEST, 'utf8');
  const manifest = JSON.parse(original);
  const cache = path.join(ELECTRON, '.cache');
  const notesFile = path.join(cache, 'own-release-notes.md');
  const configFile = path.join(cache, 'own-builder-config.json');
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(notesFile, notes);
  fs.writeFileSync(configFile, JSON.stringify({
    ...manifest.build,
    publish: { ...OWN_UPDATER_FEED, channel: 'latest' },
    releaseInfo: { releaseNotesFile: notesFile },
  }, null, 2));
  const notarize = run('xcrun', ['notarytool', 'history', '--keychain-profile', NOTARY_PROFILE]).status === 0;
  if (!notarize) console.log(`[own-version] No notary profile "${NOTARY_PROFILE}": the build updates an installed copy, but a first download has to be allowed by hand.`);
  fs.rmSync(DIST, { recursive: true, force: true });
  // Only the desktop app carries our number. The server inside keeps the official one, which
  // extensions, connected machines and npm installs go by.
  fs.writeFileSync(MANIFEST, `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);
  try {
    step(`build ${version}`, 'bun', [
      'run', '--cwd', 'packages/electron', 'package',
      '--config', configFile, '--mac', '--arm64', '--publish=never', `-c.mac.notarize=${notarize}`,
    ], { CSC_NAME: developerId(), ...(notarize ? { APPLE_KEYCHAIN_PROFILE: NOTARY_PROFILE } : {}) });
    step('check the bundled OpenCode', 'bun', ['run', '--cwd', 'packages/electron', 'verify:opencode-server:packaged']);
  } finally {
    fs.writeFileSync(MANIFEST, original);
  }
  return verify(version);
};

const verify = (version) => {
  const app = path.join(DIST, 'mac-arm64', 'OpenChamber.app');
  step('check the signature', 'codesign', ['--verify', '--deep', '--strict', app]);
  const signature = run('codesign', ['-dv', '--verbose=4', app]).stderr;
  if (!signature.includes('Authority=Developer ID Application:') || !/flags=.*runtime/.test(signature)) {
    throw new Stop('The app is not signed with the Developer ID certificate and the hardened runtime.');
  }
  const built = read('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', path.join(app, 'Contents', 'Info.plist')]);
  if (built !== version) throw new Stop(`Expected version ${version}, built ${built}.`);
  const name = `OpenChamber-${version}-mac-arm64`;
  const assets = [`${name}.zip`, `${name}.zip.blockmap`, `${name}.dmg`, 'latest-mac.yml'].map((file) => path.join(DIST, file));
  for (const file of assets) if (!fs.existsSync(file)) throw new Stop(`Missing build file: ${file}`);
  verifyUpdateManifest({ manifestPath: assets[3], artifactPaths: [assets[0], assets[2]], expectedVersion: version });
  return assets;
};

// The branch is public, so our commits carry GitHub's private address, never a personal one.
const usePrivateAddress = () => {
  const address = read('gh', ['api', 'user', '--jq', '"\\(.id)+\\(.login)@users.noreply.github.com"']);
  process.env.GIT_AUTHOR_EMAIL = address;
  process.env.GIT_COMMITTER_EMAIL = address;
};
const checkAddresses = (tag) => {
  const exposed = git('log', '--format=%h %ae %ce', 'HEAD', '--not', tag).split('\n').filter(Boolean)
    .filter((line) => line.split(' ').slice(1).some((address) => !/@users\.noreply\.github\.com$|^noreply@github\.com$/.test(address)))
    .map((line) => line.split(' ')[0]);
  if (exposed.length > 0) throw new Stop(`These commits would publish a personal email address: ${exposed.join(', ')}. Commit them again with the private one.`);
};

const prepare = () => {
  if (git('branch', '--show-current') !== BRANCH) throw new Stop(`Run this on ${BRANCH}.`);
  if (git('status', '--porcelain')) throw new Stop('The working copy has uncommitted changes. Commit them first.');
  usePrivateAddress();
  const state = readState();
  const merged = run('git', ['merge', '--ff-only', '--quiet', `refs/remotes/fork/${BRANCH}`]);
  if (merged.status !== 0 && !isAncestor(`refs/remotes/fork/${BRANCH}`, 'HEAD')) throw new Stop(`This copy and the published branch went separate ways:\n${merged.stderr}`);
  if (!isAncestor(state.tag, 'HEAD')) {
    console.log(`[own-version] merging OpenChamber ${state.tag}`);
    if (run('git', ['merge', '--no-ff', '-m', `chore: merge OpenChamber ${state.tag}`, state.tag], { stdio: 'inherit' }).status !== 0) {
      throw new Stop(`OpenChamber ${state.tag} changed the same code as we did. The merge is open; settle these files, commit, and run this again:\n${git('diff', '--name-only', '--diff-filter=U')}`);
    }
  }
  checkAddresses(state.tag);
  const official = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).version;
  if (`v${official}` !== state.tag) throw new Stop(`The branch says ${official}, the newest official release is ${state.tag}.`);
  const version = nextOwn(official, [...state.tags.keys()]);
  if (state.published) git('fetch', '--quiet', '--no-tags', 'fork', state.publishedCommit);
  const previous = state.published ? run('git', ['show', `${state.publishedCommit}:${CHANGES}`]) : null;
  const notes = composeNotes({
    version,
    date: new Date().toISOString().slice(0, 10),
    changes: fs.readFileSync(path.join(ROOT, CHANGES), 'utf8'),
    previousChanges: previous?.status === 0 ? previous.stdout : '',
    official: officialNotes(state.published && officialPart(state.published), official),
  });
  return { ...state, version, notes };
};

// Another Bun version bundles differently, which the SDK's own test rejects.
const usePinnedBun = () => {
  const pinned = /^bun@(\d+\.\d+\.\d+)/.exec(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).packageManager)?.[1];
  if (!pinned) throw new Stop('package.json names no Bun version.');
  if (read('bun', ['--version']) === pinned) return;
  const home = path.join(ELECTRON, '.cache', `bun-${pinned}`);
  const bin = path.join(home, 'node_modules', '.bin');
  if (!fs.existsSync(path.join(bin, 'bun'))) step(`fetch Bun ${pinned}`, 'npm', ['install', '--no-audit', '--no-fund', '--prefix', home, `bun@${pinned}`]);
  process.env.PATH = `${bin}:${process.env.PATH}`;
  delete process.env.BUN_INSTALL;
  delete process.env.npm_execpath;
  if (read('bun', ['--version']) !== pinned) throw new Stop(`Bun ${pinned} could not be used.`);
};

const checkCode = (official) => {
  usePinnedBun();
  step('install packages', 'bun', ['install', '--frozen-lockfile']);
  step('type check', 'bun', ['run', 'type-check']);
  step('lint', 'bun', ['run', 'lint']);
  console.log('\n[own-version] tests of our changes');
  const failed = testChanges(ROOT, official);
  if (failed.length > 0) throw new Stop(`These tests keep failing. Nothing was published.\n${failed.join('\n')}`);
};

const release = () => {
  const { version, notes, publishedCommit, tag } = prepare();
  const commit = git('rev-parse', 'HEAD');
  if (commit === publishedCommit) {
    console.log('[own-version] The newest build already holds everything.');
    return;
  }
  checkCode(tag);
  const assets = build({ version, notes });
  if (git('status', '--porcelain')) throw new Stop('Building changed tracked files. Nothing was published.');
  step('push our branch', 'git', ['push', 'fork', `HEAD:refs/heads/${BRANCH}`]);
  // A draft is invisible to the Update button until every file is up.
  step('upload', 'gh', ['release', 'create', version, ...assets, '-R', OWN_REPO, '--target', commit, '--draft', '--title', version, '--notes-file', path.join(ELECTRON, '.cache', 'own-release-notes.md')]);
  step('publish', 'gh', ['release', 'edit', version, '-R', OWN_REPO, '--draft=false', '--latest']);
  console.log(`\n[own-version] ${version} is published. The Update button offers it now.`);
};

const commands = {
  check,
  package: () => {
    const { version, notes } = prepare();
    usePinnedBun();
    step('install packages', 'bun', ['install', '--frozen-lockfile']);
    console.log(`\n[own-version] built without tests, not published:\n${build({ version, notes }).join('\n')}`);
  },
  build: () => {
    const { version, notes, tag } = prepare();
    checkCode(tag);
    console.log(`\n[own-version] built, not published:\n${build({ version, notes }).join('\n')}`);
  },
  release,
};

try {
  const command = commands[process.argv[2]];
  if (!command) throw new Stop('Usage: bun scripts/own-version/own-version.mjs <check|package|build|release>');
  command();
} catch (error) {
  if (!(error instanceof Stop)) throw error;
  console.error(`\n[own-version] ${error.message}`);
  process.exit(2);
}
