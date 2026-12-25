// The quiz card: a grid of kanji, reveal then rate, finish or discard, and the summary.

import { HubError, type Hub } from '@9hub/plugin-sdk/client';
import { useHub, useHubContext, useHubEvent, useViewState } from '@9hub/plugin-sdk/react';
import { useEffect, useState } from 'react';
import { loadEntry } from './data.js';
import { LoadingSpinner } from './Spinner.js';
import { discardQuiz, finishQuiz, type QuizSummary, rateQuiz, RETIRE_AT } from './state.js';
import { loadProgress, PROGRESS_KEY, updateProgress } from './storage.js';
import type { Kanji, Progress, Quiz } from './types.js';

/** Survives a collapsed card: what is revealed, and the summary once finished. */
type ViewState = { quiz: string; revealed: string[]; summary?: QuizSummary };
type Loaded = { session: string; hub: Hub; progress?: Progress; kanji?: Map<string, Kanji>; error?: string };

const message = (reason: unknown) => reason instanceof Error || reason instanceof HubError ? reason.message : String(reason);

export function QuizCard() {
  const client = useHub();
  const { session } = useHubContext();
  const current = `${session?.domain} ${session?.id}`;
  const domain = session?.domain ?? '';
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>();
  const [view, setView] = useViewState<ViewState>({ quiz: '', revealed: [] });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const reload = () => setRevision(n => n + 1);

  useHubEvent('storage.changed', ({ keys }) => {
    if (keys.includes(PROGRESS_KEY)) reload();
  });

  useEffect(() => {
    let stale = false;
    // Bound to this session: 9hub refuses late reads and writes after a switch.
    const hub = client.for(client.context.session);
    async function load() {
      const progress = await loadProgress(hub);
      const entries = await Promise.all((progress.quiz?.items ?? []).map(k => loadEntry(k)));
      return { progress, kanji: new Map<string, Kanji>(entries.map(e => [e.k, e])) };
    }
    load().then(
      result => { if (!stale) setLoaded({ session: current, hub, ...result }); },
      (reason: unknown) => { if (!stale) setLoaded({ session: current, hub, error: message(reason) }); },
    );
    return () => { stale = true; };
  }, [client, current, revision]);

  // Never show what was loaded for another session or domain.
  if (loaded?.session !== current) return <LoadingSpinner label="Loading quiz" />;
  const { hub, progress, kanji } = loaded;
  if (!progress || !kanji) {
    return (
      <p className="kc-message" role="alert">
        {loaded.error} <button type="button" className="kc-btn" onClick={() => { setLoaded(undefined); reload(); }}>Retry</button>
      </p>
    );
  }

  /** Shows a change only once it is saved. */
  async function save(change: (before: Progress) => Progress): Promise<boolean> {
    setBusy(true);
    setFailure('');
    try {
      const after = await updateProgress(hub, change);
      setLoaded(now => now?.session === current ? { ...now, progress: after } : now);
      return true;
    } catch (reason) {
      setFailure(`Not saved: ${message(reason)}`);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const { quiz } = progress;
  return (
    <div className="qz-root">
      {quiz ? renderQuiz(quiz)
        : view.summary && progress.lastQuiz === view.quiz ? renderSummary(view.summary)
          : <p>No quiz is open in {domain}. Start one with /kanji quiz.</p>}
      {failure && <p className="kc-error" role="alert">{failure}</p>}
    </div>
  );

  // Plain functions, not components: a new component type on each render would lose focus.
  function renderQuiz(quiz: Quiz) {
    const revealed = new Set(view.quiz === quiz.id ? view.revealed : []);
    const rated = quiz.items.filter(k => Object.hasOwn(quiz.ratings, k)).length;

    const reveal = (k: string) => setView({ quiz: quiz.id, revealed: [...revealed.add(k)] });
    const rate = (k: string, correct: boolean) => void save(before => rateQuiz(before, quiz.id, k, correct, revealed));

    async function finish() {
      let summary: QuizSummary | undefined;
      const saved = await save(before => {
        const result = finishQuiz(before, quiz.id);
        summary = result?.summary;
        return result?.progress ?? before;
      });
      if (saved && summary) setView({ quiz: quiz.id, revealed: [], summary });
    }

    const discard = () => void save(before => before.quiz?.id === quiz.id ? discardQuiz(before) : before);

    return (
      <>
        <p className="qz-head">
          <span>{quiz.items.length} kanji · {domain}</span>
          <span role="status">{rated} of {quiz.items.length} rated</span>
        </p>
        <ul className="qz-grid">
          {quiz.items.map(k => {
            const entry = kanji!.get(k);
            const open = revealed.has(k);
            const rating = Object.hasOwn(quiz.ratings, k) ? quiz.ratings[k] : undefined;
            const example = entry?.examples[0];
            return (
              <li key={k} className="qz-tile">
                <button
                  type="button"
                  className="qz-glyph"
                  lang="ja"
                  aria-expanded={open}
                  aria-label={open ? `${k}, answer shown` : `Reveal ${k}`}
                  onClick={() => reveal(k)}
                >
                  {k}
                </button>
                {open && entry && (
                  <dl className="qz-answer">
                    <dt>Meaning</dt><dd>{entry.meaning || '–'}</dd>
                    <dt>Onyomi</dt><dd lang="ja">{entry.on || '–'}</dd>
                    <dt>Kunyomi</dt><dd lang="ja">{entry.kun || '–'}</dd>
                    {example && <><dt>Example</dt><dd><span lang="ja">{example[0]}</span><br />{example[1]}</dd></>}
                  </dl>
                )}
                {open && (
                  <div className="qz-rating" role="group" aria-label={`Rate ${k}`}>
                    <button type="button" className="kc-btn" disabled={busy} aria-pressed={rating === true} onClick={() => rate(k, true)}>
                      Correct
                    </button>
                    <button type="button" className="kc-btn" disabled={busy} aria-pressed={rating === false} onClick={() => rate(k, false)}>
                      Incorrect
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="qz-actions">
          <button type="button" className="kc-btn" disabled={busy} onClick={() => void finish()}>Finish</button>
          <button type="button" className="kc-btn kc-btn-danger" disabled={busy} onClick={discard}>Discard</button>
        </div>
      </>
    );
  }

  function renderSummary(summary: QuizSummary) {
    return (
      <div role="status">
        <p>Quiz finished in {domain}: {summary.total} kanji.</p>
        <p>{summary.correct} correct, {summary.incorrect} incorrect, {summary.unrated} unrated.</p>
        {summary.retired.length > 0 && (
          <p>Newly retired after {RETIRE_AT} correct answers: <span lang="ja">{summary.retired.join(' ')}</span></p>
        )}
      </div>
    );
  }
}
