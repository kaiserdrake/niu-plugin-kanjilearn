import type { Hub } from '@9hub/plugin-sdk/client';
import { useHub, useHubContext, useHubEvent } from '@9hub/plugin-sdk/react';
import { useEffect, useState } from 'react';
import { KanjiCard } from './KanjiCard.js';
import { LoadingSpinner } from './Spinner.js';
import { PROGRESS_KEY } from './storage.js';
import { type KanjiView as View, loadKanjiView } from './view.js';

type Loaded = { session: string; hub: Hub; view?: View; error?: string };

export function KanjiView() {
  const client = useHub();
  const { session, networkAllowed } = useHubContext();
  const current = `${session?.domain} ${session?.id}`;
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>();
  const reload = () => setRevision(n => n + 1);

  useHubEvent('storage.changed', ({ keys }) => {
    if (keys.includes(PROGRESS_KEY)) reload();
  });

  useEffect(() => {
    let stale = false;
    // Bound to this session: 9hub refuses late reads and writes after a switch.
    const hub = client.for(client.context.session);
    loadKanjiView(hub).then(
      view => { if (!stale) setLoaded({ session: current, hub, view }); },
      (reason: unknown) => {
        if (!stale) setLoaded({ session: current, hub, error: reason instanceof Error ? reason.message : String(reason) });
      },
    );
    return () => { stale = true; };
  }, [client, current, revision]);

  // Never show what was loaded for another session or domain.
  if (loaded?.session !== current) return <LoadingSpinner label="Loading kanji" />;
  const { view, error } = loaded;
  if (!view) {
    return (
      <p className="kc-message" role="alert">
        {error} <button type="button" className="kc-btn" onClick={() => { setLoaded(undefined); reload(); }}>Retry</button>
      </p>
    );
  }
  if (view.complete) return <p className="kc-message">All {view.total.toLocaleString('en-US')} learnt. Use Quiz to review them.</p>;
  const { data } = view;
  return (
    <KanjiCard
      key={data.kanji.k}
      {...data}
      audioAllowed={networkAllowed}
    />
  );
}
