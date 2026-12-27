const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`]*?)[ \t\r]*$/;
const STRING = /"(?:\\.|[^"\\])*"/g;
const ANSWER_FIELD = /\b(?:Button|Choice|Input|DateInput|Slider)\s*\(/;
const CARD_TITLE = /\bCard\(\s*("(?:\\.|[^"\\])*")/g;
const TITLE_LIMIT = 120;

export const uiBlockKey = (source: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) hash = Math.imul(hash ^ source.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(36);
};

const readString = (literal: string) => {
  try {
    return String(JSON.parse(literal)).trim();
  } catch {
    return '';
  }
};

const titleOf = (source: string) => {
  const titles = Array.from(source.matchAll(CARD_TITLE), ([, literal]) => readString(literal ?? '')).filter(Boolean);
  return titles.join(' · ').slice(0, TITLE_LIMIT);
};

export const askingBlocks = (text: string): { title: string; keys: string[] }[] => {
  if (!text.includes('openui-lang')) return [];
  const found: { title: string; keys: string[] }[] = [];
  let open: { marker: string; isBlock: boolean; body: string[] } | null = null;
  for (const line of text.split('\n')) {
    const [, marker = '', info = ''] = FENCE_LINE.exec(line) ?? [];
    if (!open) {
      if (marker) open = { marker, isBlock: info === 'openui-lang', body: [] };
      continue;
    }
    if (!marker || info || marker[0] !== open.marker[0] || marker.length < open.marker.length) {
      open.body.push(line);
      continue;
    }
    const source = open.body.join('\n');
    if (open.isBlock && ANSWER_FIELD.test(source.replace(STRING, '""'))) {
      found.push({ title: titleOf(source), keys: [uiBlockKey(source), uiBlockKey(`${source}\n`)] });
    }
    open = null;
  }
  return found;
};
