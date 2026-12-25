import { useViewState } from '@9hub/plugin-sdk/react';
import { useEffect, useRef, useState } from 'react';
import { GlyphSvg, StrokePlayer, StrokeSvg } from './StrokePlayer.js';
import type { KanjiCardProps } from './types.js';

const AUDIO_LETTERS = 'abcdefghijkl';

export function KanjiCard({
  kanji,
  audioBase,
  radical,
  position,
  stroke,
  audioAllowed,
}: KanjiCardProps) {
  const totalStrokes = Math.max(1, stroke.frames.length);
  // The selected stroke survives a collapsed card and the screen lock.
  const [view, setView] = useViewState({ kanji: '', step: 0 });
  const step = view.kanji === kanji.id ? view.step : totalStrokes;
  const setStep = (next: number) => setView({ kanji: kanji.id, step: next });
  const [stopSignal, setStopSignal] = useState(0);

  // Example audio state (one sound plays at a time)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingIdx, setPlayingIdx] = useState<number | null>(null);
  const [failedAudio, setFailedAudio] = useState<Record<number, true>>({});

  // Reset playback and audio when switching kanji.
  useEffect(() => {
    setStopSignal(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingIdx(null);
    setFailedAudio({});
  }, [kanji.id, stroke.frames.length]);

  // Stop audio immediately if audioAllowed turns false.
  useEffect(() => {
    if (!audioAllowed && audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
      setPlayingIdx(null);
    }
  }, [audioAllowed]);

  // Cleanup audio on unmount.
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  function handleSelectStroke(nextStep: number) {
    setStopSignal((n) => n + 1);
    setStep(nextStep);
  }

  function handleToggleExampleAudio(index: number) {
    if (!audioAllowed) return;

    // Stop currently playing audio if clicking the active row.
    if (playingIdx === index) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      setPlayingIdx(null);
      return;
    }

    // Stop any other active audio so only one plays at a time.
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }

    const letter = AUDIO_LETTERS[index];
    if (!letter) {
      setFailedAudio((prev) => ({ ...prev, [index]: true }));
      setPlayingIdx(null);
      return;
    }

    const url = `${audioBase}${kanji.name}_06_${letter}.mp3`;
    const audio = new Audio(url);
    audioRef.current = audio;
    setPlayingIdx(index);
    setFailedAudio((prev) => {
      if (!prev[index]) return prev;
      const next = { ...prev };
      delete next[index];
      return next;
    });

    const markError = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setPlayingIdx(null);
      }
      setFailedAudio((prev) => ({ ...prev, [index]: true }));
    };

    audio.onended = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setPlayingIdx(null);
      }
    };
    audio.onerror = markError;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      // Stopping or switching while it buffers is not a failure.
      playPromise.catch((reason: unknown) => {
        if ((reason as Error | null)?.name !== 'AbortError') markError();
      });
    }
  }

  return (
    <div className="kc-root">
      <article className="kc-card" aria-label={`Kanji ${kanji.k}: ${kanji.meaning}`}>
        <div className="kc-grid">
          {/* Column 1: Large kanji & playback controls */}
          <section className="kc-col-kanji" aria-label="Kanji">
            <h2 className="kc-label">Kanji</h2>
            <StrokePlayer
              kanjiChar={kanji.k}
              kanjiId={kanji.id}
              stroke={stroke}
              step={step}
              onStepChange={setStep}
              playbackStopSignal={stopSignal}
            />
          </section>

          {/* Column 2: Meaning, readings, radical */}
          <section className="kc-col-readings" aria-label="Meaning, readings, and radical">
            <dl className="kc-readings-list">
              <div className="kc-reading-row">
                <dt className="kc-label">Meaning</dt>
                <dd className="kc-value">{kanji.meaning || '–'}</dd>
              </div>
              <div className="kc-reading-row">
                <dt className="kc-label">Onyomi</dt>
                <dd className="kc-value" lang={kanji.on ? 'ja' : undefined}>
                  {kanji.on || '–'}
                </dd>
              </div>
              <div className="kc-reading-row">
                <dt className="kc-label">Kunyomi</dt>
                <dd className="kc-value" lang={kanji.kun ? 'ja' : undefined}>
                  {kanji.kun || '–'}
                </dd>
              </div>
            </dl>

            <div className="kc-divider" />

            <div className="kc-field">
              <h2 className="kc-label">Radical</h2>
              {radical ? (
                <div className="kc-radical">
                  <div className="kc-radical-glyph-col">
                    <GlyphSvg
                      glyph={radical.glyph}
                      className="kc-radical-glyph"
                      ariaLabel={`Radical ${radical.nameJa}`}
                    />
                    <div className="kc-radical-sub">
                      <span className="kc-radical-strokes" title={`${radical.strokes} strokes`}>
                        {radical.strokes}
                      </span>
                      {position && (
                        <GlyphSvg
                          glyph={position}
                          className="kc-position-icon"
                          ariaLabel={`Radical position: ${kanji.position ?? ''}`}
                        />
                      )}
                    </div>
                  </div>

                  <div className="kc-radical-info">
                    <div className="kc-radical-name" lang="ja">
                      {radical.nameJa}
                    </div>
                    <div className="kc-radical-meaning">{radical.meaning}</div>
                  </div>

                  {radical.derivation && (
                    <div className="kc-radical-mnemonic">
                      <GlyphSvg
                        glyph={radical.derivation}
                        className="kc-derivation-svg"
                        ariaLabel={`Mnemonic illustration for ${radical.nameJa}`}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <p className="kc-value">–</p>
              )}
            </div>
          </section>

          {/* Column 3: Examples with audio */}
          <section className="kc-col-examples" aria-label="Examples">
            <div className="kc-examples-head">
              <h2 className="kc-label">Examples</h2>
              {!audioAllowed && (
                <span className="kc-audio-disabled-note" role="status">
                  Audio is off in WORK
                </span>
              )}
            </div>

            <ul className="kc-examples-list">
              {kanji.examples.map(([japanese, english], index) => {
                const isPlaying = playingIdx === index;
                const isFailed = Boolean(failedAudio[index]);
                const btnLabel = !audioAllowed
                  ? 'Audio is off in WORK'
                  : isPlaying
                    ? `Stop audio for ${japanese}`
                    : `Play audio for ${japanese}`;

                return (
                  <li key={`${index}-${japanese}`} className="kc-example-item">
                    <div className="kc-example-text">
                      <span className="kc-example-ja" lang="ja">
                        {japanese}
                      </span>
                      {english && <span className="kc-example-en">{english}</span>}
                      {isFailed && (
                        <span className="kc-audio-error" role="status">
                          Audio unavailable
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      className={isPlaying ? 'kc-audio-btn kc-audio-playing' : 'kc-audio-btn'}
                      disabled={!audioAllowed}
                      aria-label={btnLabel}
                      aria-pressed={audioAllowed ? isPlaying : undefined}
                      title={btnLabel}
                      onClick={() => handleToggleExampleAudio(index)}
                    >
                      {isPlaying ? (
                        <svg viewBox="0 0 20 20" className="kc-audio-icon" aria-hidden="true" focusable="false">
                          <rect x="5" y="5" width="10" height="10" rx="1" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 20 20" className="kc-audio-icon" aria-hidden="true" focusable="false">
                          <polygon points="6,4 16,10 6,16" />
                        </svg>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Bottom stroke-order row */}
          <section className="kc-strokes-section" aria-label="Stroke order">
            <div className="kc-strokes-row" role="group" aria-label="Strokes">
              {stroke.frames.map((_, index) => {
                const frameStep = index + 1;
                const isActive = step === frameStep;
                return (
                  <button
                    key={index}
                    type="button"
                    className={isActive ? 'kc-stroke-tile kc-stroke-active' : 'kc-stroke-tile'}
                    aria-label={`Stroke ${frameStep} of ${totalStrokes}`}
                    aria-current={isActive ? 'step' : undefined}
                    onClick={() => handleSelectStroke(frameStep)}
                  >
                    <StrokeSvg stroke={stroke} frameIndex={index} className="kc-stroke-thumb" ariaHidden />
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </article>
    </div>
  );
}
