const OWN_TAG = /^(\d+)\.(\d+)\.(\d+)-own\.(\d+)$/;

const parts = (version) => OWN_TAG.exec(version)?.slice(1).map(Number) ?? null;

const compareParts = (a, b) => {
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
};

export const officialPart = (version) => version.replace(/-own\.\d+$/, '');

/** The newest of our versions among the tags; other tags are ignored. */
export const newestOwn = (tags) => tags
  .filter((tag) => parts(tag))
  .sort((a, b) => compareParts(parts(a), parts(b)))
  .at(-1) ?? null;

/** The next number after every build of ours on the same official version. */
export const nextOwn = (official, tags) => {
  const numbers = tags.filter((tag) => parts(tag) && officialPart(tag) === official).map((tag) => parts(tag)[3]);
  return `${official}-own.${Math.max(0, ...numbers) + 1}`;
};

const listed = (changes) => changes.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.trimEnd());

/** `changes` and `previousChanges` are changes.md now and in the build before; `official` is the notes of merged official releases. */
export const composeNotes = ({ version, date, changes, previousChanges = '', official = null }) => {
  const before = new Set(listed(previousChanges));
  const fresh = listed(changes).filter((line) => !before.has(line));
  const own = fresh.length > 0 ? ['### New', '', ...fresh] : official ? null : ['### Fixes', '', '- Small repairs to our own changes.'];
  return [
    ...(own ? [[`## [${version}] - ${date}`, '', ...own].join('\n')] : []),
    ...(official ? [official] : []),
  ].join('\n\n');
};

/** What a build has to pick up, or null. An official release counts only once our branch does not hold it. */
export const pendingWork = ({ official, hasOfficial, branchHead, publishedCommit }) => {
  if (!hasOfficial) return `OpenChamber ${official} is out and not in our version yet.`;
  if (branchHead !== publishedCommit) return 'Our branch has changes that no build of ours holds yet.';
  return null;
};
