// The settings page: export, import with Merge or Replace, and reset, for the current domain.

import { HubError } from '@9hub/plugin-sdk/client';
import { useHub, useHubContext } from '@9hub/plugin-sdk/react';
import { useEffect, useId, useState } from 'react';
import { REFRESH } from './background.js';
import { loadIndex } from './data.js';
import { parseBackup } from './state.js';
import { exportBackup, importBackup, resetData } from './storage.js';
import type { Backup } from './types.js';

/** Far above the largest backup of 1,235 kanji. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

type Pending = { name: string; backup: Backup };

const message = (reason: unknown) => reason instanceof Error || reason instanceof HubError ? reason.message : String(reason);

export function Settings() {
  const client = useHub();
  const { session } = useHubContext();

  // The SDK auto-resizes card frames, but not settings frames; report our content height so 9hub
  // fits the frame to its content instead of leaving it at the 420px default.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const target = document.getElementById('app') ?? document.body;
    const report = () => client.resize(Math.ceil(target.getBoundingClientRect().height));
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(target);
    return () => observer.disconnect();
  }, [client]);

  if (!session) return <p className="st-root st-desc">Open a session to manage its progress.</p>;
  // Keyed, so that a chosen file or a confirmation never carries over to another domain.
  return <DomainSettings key={`${session.domain} ${session.id}`} domain={session.domain} />;
}

function DomainSettings({ domain }: { domain: string }) {
  const client = useHub();
  // Bound to this session: 9hub refuses late reads and writes after a switch.
  const [hub] = useState(() => client.for(client.context.session));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();
  const [pending, setPending] = useState<Pending>();
  const [confirmReset, setConfirmReset] = useState(false);
  const fileInputId = useId();

  /** Also after a failure, which may have saved a part. */
  const redrawCards = () => hub.messages.send(REFRESH, { role: 'background' }).catch(error => console.error(error));

  async function run(failed: string, task: () => Promise<string | void>) {
    setBusy(true);
    setStatus(undefined);
    try {
      const done = await task();
      if (done) setStatus({ text: done });
    } catch (reason) {
      setStatus({ text: `${failed}: ${message(reason)}`, error: true });
    } finally {
      setBusy(false);
    }
  }

  const save = () => run('Export failed', async () => {
    const backup = await exportBackup(hub, domain);
    const name = `kanjilearn-${domain.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
    const saved = await hub.files.save(name, new Blob([JSON.stringify(backup)], { type: 'application/json' }));
    return saved ? `Exported ${name}` : 'Export cancelled';
  });

  const choose = (file: File) => run('Cannot import this file', async () => {
    setPending(undefined);
    setConfirmReset(false);
    if (file.size > MAX_FILE_BYTES) throw new Error('The file is too large');
    const { order } = await loadIndex();
    const backup = parseBackup(await file.text(), new Set(order));
    setPending({ name: file.name, backup });
  });

  const apply = (mode: 'merge' | 'replace', { backup }: Pending) =>
    run('Import failed', async () => {
      await importBackup(hub, backup, mode).finally(redrawCards);
      setPending(undefined);
      return mode === 'merge' ? `Merged into ${domain}` : `Replaced the ${domain} data`;
    });

  const reset = () => run('Reset failed, and part of the data may be removed', async () => {
    await resetData(hub).finally(redrawCards);
    setConfirmReset(false);
    return `Reset ${domain}`;
  });

  return (
    <div className="st-root">
      <p className="st-intro">
        These settings cover the <strong className="st-domain">{domain}</strong> domain in this browser. Each domain has its own progress.
      </p>

      <section className="st-section" aria-label="Export">
        <h2 className="st-heading">Export</h2>
        <p className="st-desc">Saves learnt kanji and correct counts as a JSON file. An unfinished quiz is not included.</p>
        <button type="button" className="kc-btn" disabled={busy} onClick={() => void save()}>Export {domain}</button>
      </section>

      <section className="st-section" aria-label="Import">
        <h2 className="st-heading">Import</h2>
        <div className="st-file-row">
          <input
            id={fileInputId}
            type="file"
            accept=".json,application/json"
            aria-label="Backup file"
            className="kc-sr-only st-file-input"
            disabled={busy}
            onChange={e => {
              const file = e.currentTarget.files?.[0];
              // Cleared, so that choosing the same file again is noticed.
              e.currentTarget.value = '';
              if (file) void choose(file);
            }}
          />
          <label
            htmlFor={fileInputId}
            className={busy ? 'kc-btn st-file-btn st-file-btn-disabled' : 'kc-btn st-file-btn'}
          >
            Choose backup file…
          </label>
          <span className="st-file-name">
            {pending ? pending.name : 'No file selected'}
          </span>
        </div>
        {pending && (
          <div className="st-confirm" role="group" aria-label="Import options">
            <p className="st-desc">
              {pending.name}: learnt kanji: {Object.keys(pending.backup.learned).length}
              {pending.backup.domain && `, exported from ${pending.backup.domain}`}.
            </p>
            <p className="st-desc">Merge keeps the higher count. Replace removes the {domain} progress and unfinished quiz first.</p>
            <div className="qz-actions">
              <button type="button" className="kc-btn" disabled={busy} onClick={() => void apply('merge', pending)}>Merge</button>
              <button type="button" className="kc-btn kc-btn-danger" disabled={busy} onClick={() => void apply('replace', pending)}>Replace</button>
              <button type="button" className="kc-btn" disabled={busy} onClick={() => setPending(undefined)}>Cancel</button>
            </div>
          </div>
        )}
      </section>

      <section className="st-section" aria-label="Reset">
        <h2 className="st-heading">Reset</h2>
        {confirmReset ? (
          <div className="st-confirm" role="group" aria-label="Confirm reset">
            <p className="st-desc">Remove all {domain} progress and the unfinished quiz? This cannot be undone. Other domains are not changed.</p>
            <div className="qz-actions">
              <button type="button" className="kc-btn kc-btn-danger" disabled={busy} onClick={() => void reset()}>Yes, reset {domain}</button>
              <button type="button" className="kc-btn" disabled={busy} onClick={() => setConfirmReset(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" className="kc-btn" disabled={busy} onClick={() => { setPending(undefined); setConfirmReset(true); }}>
            Reset {domain}…
          </button>
        )}
      </section>

      {status && (
        <p className={status.error ? 'st-status kc-error' : 'st-status'} role={status.error ? 'alert' : 'status'}>
          {status.text}
        </p>
      )}
    </div>
  );
}
