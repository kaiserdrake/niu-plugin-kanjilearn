// Loads public/data (see tools/SCHEMA.md) and checks its shape before use. Each view fetches only
// the small files of what it shows.

import type { IndexFile, KanjiCardProps, KanjiRecord, RadicalRecord, StrokeData } from './types.js';

const AUDIO_HOST = 'https://media.kanjialive.com/';

type Check = (value: unknown) => boolean;

const isString: Check = value => typeof value === 'string';
const isNumber: Check = value => Number.isFinite(value);
const nullOr = (check: Check): Check => value => value === null || check(value);
const optional = (check: Check): Check => value => value === undefined || check(value);
const arrayOf = (check: Check): Check => value => Array.isArray(value) && value.every(check);
const isObject: Check = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const mapOf = (check: Check): Check => value => isObject(value) && Object.values(value as object).every(check);
const shape = (fields: Record<string, Check>): Check => value =>
  isObject(value) && Object.entries(fields).every(([name, check]) => check((value as Record<string, unknown>)[name]));

const path = shape({ d: isString, t: optional(isString) });
const glyph = shape({ viewBox: isString, paths: arrayOf(path) });
const strokeData: Check = value => {
  if (!shape({ viewBox: isString, paths: arrayOf(path), frames: arrayOf(arrayOf(isNumber)), times: nullOr(arrayOf(isNumber)) })(value)) {
    return false;
  }
  const { paths, frames } = value as StrokeData;
  return frames.length > 0 && frames.every(frame => frame.every(i => Number.isInteger(i) && i >= 0 && i < paths.length));
};

const files = {
  index: shape({
    audioBase: value => typeof value === 'string' && value.startsWith(AUDIO_HOST),
    kanji: isString,
  }),
  kanji: shape({
    k: isString, id: isString, name: isString, meaning: isString, grade: nullOr(isNumber), strokes: isNumber,
    kun: isString, on: isString, radical: nullOr(isString), position: nullOr(isString),
    examples: arrayOf(value => Array.isArray(value) && value.length === 2 && value.every(isString)),
    stroke: strokeData,
  }),
  radical: shape({
    nameJa: isString, meaning: isString, strokes: isNumber, glyph, derivation: nullOr(glyph), positions: mapOf(glyph),
  }),
};

const cache = new Map<string, Promise<unknown>>();
export const FETCH_TIMEOUT_MS = 12_000;

/** Each file is read once per frame; a failure or timeout is forgotten, so that Retry reads again. */
function load<T>(url: string, check: Check, timeoutMs = FETCH_TIMEOUT_MS): Promise<T> {
  let result = cache.get(url);
  if (!result) {
    result = (async () => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await new Promise<Response>((resolve, reject) => {
          timer = setTimeout(() => {
            controller?.abort();
            reject(new Error(`Timed out loading ${url}`));
          }, timeoutMs);
          fetch(url, controller ? { signal: controller.signal } : undefined).then(resolve, reject);
        });
        if (!response.ok) throw new Error(`Cannot load ${url} (${response.status})`);
        const value = await response.json() as { v?: unknown };
        if (value?.v !== 1 || !check(value)) throw new Error(`Unexpected data in ${url}`);
        return value;
      } finally {
        clearTimeout(timer);
      }
    })();
    cache.set(url, result);
    result.catch(() => cache.delete(url));
  }
  return result as Promise<T>;
}

/** The learning order and the audio address. */
export async function loadIndex(timeoutMs?: number): Promise<{ order: string[]; audioBase: string }> {
  const { kanji, audioBase } = await load<IndexFile>('data/index.json', files.index, timeoutMs);
  return { order: Array.from(kanji), audioBase };
}

/** File names are the code point in five hex digits. */
export const loadEntry = (k: string, timeoutMs?: number) =>
  load<KanjiRecord>(`data/kanji/${k.codePointAt(0)!.toString(16).padStart(5, '0')}.json`, files.kanji, timeoutMs);

export type CardData = Omit<KanjiCardProps, 'audioAllowed'>;

/** Everything the card shows about `k`: its own file and its radical's. */
export async function loadCardData(k: string, audioBase: string, timeoutMs?: number): Promise<CardData> {
  const { stroke, ...entry } = await loadEntry(k, timeoutMs);
  const radical = entry.radical === null ? null
    : await load<RadicalRecord>(`data/radicals/${entry.radical}.json`, files.radical, timeoutMs);
  return {
    kanji: entry,
    audioBase,
    radical,
    position: radical && entry.position !== null && Object.hasOwn(radical.positions, entry.position)
      ? radical.positions[entry.position] : null,
    stroke,
  };
}
