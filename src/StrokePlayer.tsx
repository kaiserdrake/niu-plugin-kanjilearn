import { useCallback, useEffect, useRef, useState } from 'react';
import type { Glyph, StrokeData } from './types.js';

export type GlyphSvgProps = {
  glyph: Glyph;
  className?: string;
  ariaLabel?: string;
  ariaHidden?: boolean;
};

/** Renders a Glyph by creating React SVG elements (never injecting markup). */
export function GlyphSvg({ glyph, className, ariaLabel, ariaHidden }: GlyphSvgProps) {
  return (
    <svg
      viewBox={glyph.viewBox}
      fill="currentColor"
      fillRule={glyph.evenOdd ? 'evenodd' : undefined}
      className={className}
      role={ariaHidden ? undefined : 'img'}
      aria-label={ariaHidden ? undefined : ariaLabel}
      aria-hidden={ariaHidden || undefined}
      focusable="false"
    >
      {glyph.paths.map((p, i) => (
        <path key={i} d={p.d} transform={p.t} />
      ))}
    </svg>
  );
}

export type StrokeSvgProps = {
  stroke: StrokeData;
  frameIndex: number;
  className?: string;
  ariaLabel?: string;
  ariaHidden?: boolean;
};

/** Renders a single cumulative stroke frame by creating React SVG elements. */
export function StrokeSvg({ stroke, frameIndex, className, ariaLabel, ariaHidden }: StrokeSvgProps) {
  const safeIndex = Math.max(0, Math.min(frameIndex, stroke.frames.length - 1));
  const frame = stroke.frames[safeIndex] ?? [];
  return (
    <svg
      viewBox={stroke.viewBox}
      fill="currentColor"
      className={className}
      role={ariaHidden ? undefined : 'img'}
      aria-label={ariaHidden ? undefined : ariaLabel}
      aria-hidden={ariaHidden || undefined}
      focusable="false"
    >
      {frame.map((pathIndex, i) => {
        const p = stroke.paths[pathIndex];
        if (!p) return null;
        return <path key={`${pathIndex}-${i}`} d={p.d} transform={p.t} />;
      })}
    </svg>
  );
}

const DEFAULT_STROKE_MS = 650;
const MIN_STROKE_MS = 180;
const MAX_STROKE_MS = 2500;

/** Computes display duration for frameIndex, tolerating missing or mismatched times arrays. */
function getStrokeDelayMs(times: number[] | null, frameIndex: number): number {
  if (!times || frameIndex < 0 || frameIndex >= times.length) {
    return DEFAULT_STROKE_MS;
  }
  const curr = times[frameIndex];
  const prev = frameIndex > 0 && frameIndex - 1 < times.length ? times[frameIndex - 1] : 0;
  const diffMs = (curr - prev) * 1000;
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    return DEFAULT_STROKE_MS;
  }
  return Math.max(MIN_STROKE_MS, Math.min(MAX_STROKE_MS, Math.round(diffMs)));
}

export type StrokePlayerProps = {
  kanjiChar: string;
  kanjiId: string;
  stroke: StrokeData;
  step: number;
  onStepChange(step: number): void;
  playbackStopSignal?: number;
};

type PlayMode = 'svg' | 'video' | 'timed';

export function StrokePlayer({
  kanjiChar,
  kanjiId,
  stroke,
  step,
  onStepChange,
  playbackStopSignal,
}: StrokePlayerProps) {
  const total = Math.max(1, stroke.frames.length);
  const clampedStep = Math.max(1, Math.min(step, total));

  const [mode, setMode] = useState<PlayMode>('svg');
  const [videoFailed, setVideoFailed] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    clearTimer();
    const video = videoRef.current;
    if (video) {
      video.pause();
    }
    setMode('svg');
  }, [clearTimer]);

  // Reset playback state when switching kanji.
  useEffect(() => {
    stopPlayback();
    setVideoFailed(false);
  }, [kanjiId, stopPlayback]);

  // Stop playback when the parent signals an external step selection (e.g. stroke-order row).
  useEffect(() => {
    if (playbackStopSignal !== undefined && playbackStopSignal > 0) {
      stopPlayback();
    }
  }, [playbackStopSignal, stopPlayback]);

  // Cleanup timer on unmount.
  useEffect(() => clearTimer, [clearTimer]);

  const startTimedPlayback = useCallback(() => {
    clearTimer();
    setMode('timed');
    onStepChange(1);

    let current = 1;
    const scheduleNext = () => {
      if (current >= total) {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setMode('svg');
        }, 450);
        return;
      }
      const delay = getStrokeDelayMs(stroke.times, current - 1);
      timerRef.current = window.setTimeout(() => {
        current += 1;
        onStepChange(current);
        scheduleNext();
      }, delay);
    };

    scheduleNext();
  }, [clearTimer, onStepChange, stroke.times, total]);

  const handlePlayToggle = () => {
    if (mode !== 'svg') {
      stopPlayback();
      return;
    }

    if (videoFailed) {
      startTimedPlayback();
      return;
    }

    const video = videoRef.current;
    if (!video) {
      startTimedPlayback();
      return;
    }

    setMode('video');
    try {
      video.currentTime = 0;
    } catch {
      // Ignore if metadata is not yet loaded.
    }
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((reason: unknown) => {
        // Pausing or leaving before playback starts is not a failure.
        if ((reason as Error | null)?.name === 'AbortError') return;
        setVideoFailed(true);
        startTimedPlayback();
      });
    }
  };

  const handleVideoError = () => {
    if (mode === 'video') {
      setVideoFailed(true);
      startTimedPlayback();
    } else {
      setVideoFailed(true);
    }
  };

  const handleVideoEnded = () => {
    setMode('svg');
    onStepChange(total);
  };

  const handlePrev = () => {
    if (mode !== 'svg') {
      stopPlayback();
    }
    if (clampedStep > 1) {
      onStepChange(clampedStep - 1);
    }
  };

  const handleNext = () => {
    if (mode !== 'svg') {
      stopPlayback();
    }
    if (clampedStep < total) {
      onStepChange(clampedStep + 1);
    }
  };

  const isPlaying = mode !== 'svg';

  return (
    <div className="kc-player">
      <div className="kc-stage">
        <StrokeSvg
          stroke={stroke}
          frameIndex={clampedStep - 1}
          className={mode === 'video' ? 'kc-kanji-svg kc-hidden' : 'kc-kanji-svg'}
          ariaLabel={`${kanjiChar}, stroke ${clampedStep} of ${total}`}
        />
        {!videoFailed && (
          <video
            ref={videoRef}
            src={`data/video/${kanjiId}.mp4`}
            className={mode === 'video' ? 'kc-kanji-video' : 'kc-kanji-video kc-hidden'}
            muted
            playsInline
            preload="none"
            aria-label={`Handwriting animation of ${kanjiChar}`}
            onError={handleVideoError}
            onEnded={handleVideoEnded}
          />
        )}
      </div>

      <div className="kc-controls" role="group" aria-label="Stroke playback controls">
        <button
          type="button"
          className="kc-icon-btn"
          onClick={handlePrev}
          disabled={!isPlaying && clampedStep <= 1}
          aria-label="Previous stroke"
          title="Previous stroke"
        >
          <svg viewBox="0 0 24 24" className="kc-ctrl-icon" aria-hidden="true" focusable="false">
            <line x1="6" y1="5" x2="6" y2="19" />
            <polygon points="18,5 8,12 18,19" />
          </svg>
        </button>

        <button
          type="button"
          className="kc-icon-btn"
          onClick={handlePlayToggle}
          aria-label={isPlaying ? 'Pause handwriting animation' : 'Play handwriting animation'}
          aria-pressed={isPlaying}
          title={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? (
            <svg viewBox="0 0 24 24" className="kc-ctrl-icon" aria-hidden="true" focusable="false">
              <line x1="8" y1="5" x2="8" y2="19" />
              <line x1="16" y1="5" x2="16" y2="19" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="kc-ctrl-icon" aria-hidden="true" focusable="false">
              <polygon points="7,5 19,12 7,19" />
            </svg>
          )}
        </button>

        <button
          type="button"
          className="kc-icon-btn"
          onClick={handleNext}
          disabled={!isPlaying && clampedStep >= total}
          aria-label="Next stroke"
          title="Next stroke"
        >
          <svg viewBox="0 0 24 24" className="kc-ctrl-icon" aria-hidden="true" focusable="false">
            <polygon points="6,5 16,12 6,19" />
            <line x1="18" y1="5" x2="18" y2="19" />
          </svg>
        </button>
      </div>

      <span className="kc-sr-only" role="status" aria-live="polite">
        {isPlaying
          ? `Playing handwriting animation for ${kanjiChar}`
          : `Stroke ${clampedStep} of ${total}`}
      </span>
    </div>
  );
}
