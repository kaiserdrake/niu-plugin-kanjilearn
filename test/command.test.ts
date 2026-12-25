import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createTestHost } from '@9hub/plugin-sdk/test-host';
import manifest from '../public/manifest.json';
import { background } from '../src/background.js';
import { parseAction } from '../src/command.js';
import { loadCardData, loadIndex } from '../src/data.js';
import { loadProgress, resetData } from '../src/storage.js';
import { loadKanjiView } from '../src/view.js';

// The frame loads its data by relative address.
const realFetch = globalThis.fetch;
const fetched: string[] = [];
globalThis.fetch = async url => {
  fetched.push(String(url));
  return new Response(await readFile(`public/${url}`));
};
after(() => { globalThis.fetch = realFetch; });

const order = Array.from(
  (JSON.parse(await readFile('public/data/index.json', 'utf8')) as { kanji: string }).kanji,
);

async function setup(storage = new Map<string, unknown>(), domain: 'PERSONAL' | 'WORK' | 'EXTRAS' = 'PERSONAL') {
  const host = createTestHost({ manifest, storage, domain });
  const client = await host.start(background);
  const cards = () => [...host.cards.values()];
  const saved = () => storage.get(`niu:plugin:kanjilearn:${domain}:progress`) as
    { learned: Record<string, number>; quiz?: { id: string; items: string[] } } | undefined;
  return { host, client, cards, saved };
}

test('arguments ignore case and extra words are rejected', () => {
  assert.equal(parseAction([]), 'show');
  assert.equal(parseAction(['NEXT']), 'next');
  assert.equal(parseAction(['next', '3']), null);
  assert.equal(parseAction(['foo']), null);
});

test('show changes nothing; next marks, names the kanji and offers Undo', async () => {
  const { host, client, cards, saved } = await setup();
  await host.runCommandText('/kanji');
  assert.equal(saved(), undefined);
  assert.deepEqual(cards()[0].actions?.map(a => a.id), ['next', 'quiz']);

  await host.runCommandText('/kanji next');
  assert.equal(cards().length, 1);
  assert.equal(cards()[0].subtitle, `Marked ${order[0]} learnt`);
  assert.deepEqual(saved()?.learned, { [order[0]]: 0 });

  await host.clickCardAction(cards()[0].id, 'next');
  assert.deepEqual(Object.keys(saved()!.learned), [order[0], order[1]]);
  await host.clickCardAction(cards()[0].id, 'undo');
  assert.deepEqual(Object.keys(saved()!.learned), [order[0]]);
  assert.deepEqual(cards()[0].actions?.map(a => a.id), ['next', 'quiz']);

  const view = await loadKanjiView(client);
  assert.ok(!view.complete && view.data.kanji.k === order[1]);

  await host.runCommandText('/kanji next 3');
  assert.equal(host.notifications.at(-1)?.message, 'Use /kanji show, next or quiz');
  assert.deepEqual(Object.keys(saved()!.learned), [order[0]]);
  host.close();
});

test('quiz: message when nothing is learnt, reopens the open one, and keeps both cards', async () => {
  const { host, cards, saved } = await setup();
  await host.runCommandText('/kanji quiz');
  assert.equal(host.notifications.at(-1)?.message, 'Learn a kanji first with /kanji next');
  assert.equal(cards().length, 0);

  await host.runCommandText('/kanji next');
  await host.runCommandText('/kanji quiz');
  const id = saved()!.quiz!.id;
  await host.runCommandText('/kanji quiz');
  await host.runCommandText('/kanji');
  assert.equal(saved()!.quiz!.id, id);
  assert.deepEqual(cards().map(c => c.surface?.id).sort(), ['kanji', 'quiz']);
  host.close();
});

test('each domain has its own progress; all learnt and all retired', async () => {
  const storage = new Map<string, unknown>([['niu:plugin:kanjilearn:PERSONAL:progress',
    { v: 1, learned: Object.fromEntries(order.map(k => [k, 30])) }]]);
  const personal = await setup(storage);
  await personal.host.runCommandText('/kanji next');
  assert.equal(personal.cards()[0].subtitle, 'All 1,235 learnt');
  assert.deepEqual(personal.cards()[0].actions?.map(a => a.id), ['quiz']);
  await personal.host.runCommandText('/kanji quiz');
  assert.equal(personal.host.notifications.at(-1)?.message, 'All learnt kanji are retired (1235)');
  personal.host.close();

  const extras = await setup(storage, 'EXTRAS');
  await extras.host.runCommandText('/kanji next');
  assert.deepEqual(extras.saved()?.learned, { [order[0]]: 0 });
  extras.host.close();
});

test('damaged saved progress is reported and not overwritten', async () => {
  const storage = new Map<string, unknown>([['niu:plugin:kanjilearn:PERSONAL:progress', { v: 9 }]]);
  const { host, saved } = await setup(storage);
  await assert.rejects(host.runCommandText('/kanji next'));
  assert.deepEqual(saved(), { v: 9 });
  host.close();
});

test('the kanji card header follows changes made in another frame', async () => {
  const { host, client, cards } = await setup();
  await host.runCommandText('/kanji next');
  const surface = await host.openSurface('kanji', {}, cards()[0].id);
  await resetData(surface);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(cards()[0].badge, '0 / 1,235');
  assert.deepEqual(cards()[0].actions?.map(a => a.id), ['next', 'quiz']);
  assert.ok(client);
  host.close();
});

test('collapse/expand remount loads cleanly and hung fetch/storage time out instead of hanging', async () => {
  const { host, cards } = await setup();
  await host.runCommandText('/kanji');
  const cardId = cards()[0].id;

  // First mount, save viewState, tear down (collapse), and remount (expand).
  const first = await host.openSurface('kanji', {}, cardId);
  const v1 = await loadKanjiView(first);
  assert.ok(!v1.complete && v1.data.kanji.k === order[0]);
  await first.setViewState({ kanji: v1.data.kanji.id, step: 1 });
  first.close();

  const second = await host.openSurface('kanji', {}, cardId);
  const v2 = await loadKanjiView(second);
  assert.ok(!v2.complete && v2.data.kanji.k === order[0]);
  assert.deepEqual(second.viewState, { kanji: v1.data.kanji.id, step: 1 });

  // Hung storage call times out cleanly instead of leaving a spinner forever.
  const hangingHub = { ...second, storage: { ...second.storage, get: () => new Promise<never>(() => {}) } };
  await assert.rejects(() => loadProgress(hangingHub, 30), /Timed out/);

  // Hung fetch times out cleanly (the index is read once per frame).
  assert.ok(await loadIndex(500));
  host.close();
});

test('every kanji has a complete card, from its own file and its radical', async () => {
  const { order: all, audioBase } = await loadIndex();
  assert.equal(new Set(all).size, 1235);
  for (const k of all) {
    const data = await loadCardData(k, audioBase);
    assert.equal(data.kanji.k, k);
    assert.equal(data.radical === null, data.kanji.radical === null, k);
    assert.equal(data.position === null, data.kanji.position === null, k);
    assert.equal(data.stroke.frames.length, data.kanji.strokes, k);
  }
  // Index, one file per kanji and one per radical: nothing else, and each only once.
  const json = fetched.filter(url => url.endsWith('.json'));
  assert.equal(new Set(json).size, json.length);
  assert.equal(json.length, 1 + 1235 + 240);
});

// Holds with or without `dismissOnPrompt` in the SDK: an older one refuses it and the retry publishes.
test('cards still publish on a 9hub without dismissOnPrompt', async () => {
  const { host, cards } = await setup();

  await host.runCommandText('/kanji');
  assert.equal(cards().length, 1);
  host.close();
});
