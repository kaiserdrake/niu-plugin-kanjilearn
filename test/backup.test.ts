import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createTestHost } from '@9hub/plugin-sdk/test-host';
import manifest from '../public/manifest.json';
import { background } from '../src/background.js';
import { parseBackup } from '../src/state.js';
import { exportBackup, importBackup, resetData } from '../src/storage.js';
import type { IndexFile } from '../src/types.js';

const index: IndexFile = JSON.parse(await readFile('public/data/index.json', 'utf8'));
const order = Array.from(index.kanji);
const [a, b] = [order[0], order[60]];
const known = new Set(order);

test('export, merge, replace and reset act on one domain; legacy notes kept until reset', async () => {
  const storage = new Map<string, unknown>([
    ['niu:plugin:kanjilearn:PERSONAL:progress', { v: 1, learned: { [a]: 3 } }],
    ['niu:plugin:kanjilearn:PERSONAL:notes:00', { [a]: 'mine' }],
  ]);
  const open = async (domain: 'PERSONAL' | 'EXTRAS') => {
    const host = createTestHost({ manifest, storage, domain });
    return { host, hub: await host.start(background) };
  };
  const personal = await open('PERSONAL');
  const extras = await open('EXTRAS');
  const file = parseBackup(JSON.stringify(await exportBackup(personal.hub, 'PERSONAL')), known);
  assert.deepEqual(file.learned, { [a]: 3 });

  // Importing an older backup with notes ignores them and preserves existing notes:* keys.
  const legacy = parseBackup(JSON.stringify({ app: 'kanjilearn', v: 1, domain: 'PERSONAL', learned: { [a]: 1, [b]: 30 }, notes: { [b]: 'ignored' } }), known);
  await importBackup(personal.hub, legacy, 'merge');
  assert.deepEqual((await exportBackup(personal.hub, 'PERSONAL')).learned, { [a]: 3, [b]: 30 });
  assert.deepEqual(storage.get('niu:plugin:kanjilearn:PERSONAL:notes:00'), { [a]: 'mine' });

  await importBackup(personal.hub, file, 'replace');
  assert.deepEqual((await exportBackup(personal.hub, 'PERSONAL')).learned, { [a]: 3 });
  assert.deepEqual(storage.get('niu:plugin:kanjilearn:PERSONAL:notes:00'), { [a]: 'mine' });

  await importBackup(extras.hub, file, 'merge');
  await resetData(personal.hub);
  assert.deepEqual((await exportBackup(personal.hub, 'PERSONAL')).learned, {});
  assert.equal(storage.has('niu:plugin:kanjilearn:PERSONAL:notes:00'), false);
  assert.deepEqual((await exportBackup(extras.hub, 'EXTRAS')).learned, { [a]: 3 });
  personal.host.close();
  extras.host.close();
});
