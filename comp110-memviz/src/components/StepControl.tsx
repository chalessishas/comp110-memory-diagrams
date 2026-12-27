import { useCallback, useEffect, useRef, useState } from 'react'
import './StepControl.css'

type Props = {
  total: number
  current: number
  onChange: (step: number) => void
  disabled?: boolean
  // Auto-play interval in ms. When omitted, defaults to 700ms. Wired to the
  // speed slider in App.tsx so students can slow down / speed up.
  autoSpeedMs?: number
  // When true, a slim progress bar under the step counter fills up during
  // the current auto-play interval. Purely informational — lets students
  // feel the cadence.
  showProgress?: boolean
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.closest('.cm-editor') !== null) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function StepControl({
  total,
  current,
  onChange,
  disabled,
  autoSpeedMs = 700,
  showProgress = false,
}: Props) {
  const [playing, setPlaying] = useState(false)
  const timer = useRef<number | null>(null)
  // Progress fraction in [0,1] for the *current* auto-play tick. Updated on a
  // rAF loop so it's smooth even at slow speeds; only rendered while playing.
  const [progress, setProgress] = useState(0)

  const isPlaying = playing && !disabled && total > 1 && current < total - 1

  const togglePlay = useCallback(() => {
    if (disabled || total <= 1) return
    if (isPlaying) {
      setPlaying(false)
      return
    }
    if (current >= total - 1) {
      onChange(0)
    }
    setProgress(0)
    setPlaying(true)
  }, [disabled, total, isPlaying, current, onChange])

  // Auto-play: advance one step every autoSpeedMs while `isPlaying`. The
  // useEffect is re-created whenever current / speed changes so the cadence
  // always matches the latest speed setting, not a stale closure.
  useEffect(() => {
    if (!isPlaying) return
    timer.current = window.setInterval(() => {
      const next = Math.min(total - 1, current + 1)
      onChange(next)
      if (next >= total - 1) setPlaying(false)
    }, autoSpeedMs)
    return () => {
      if (timer.current !== null) window.clearInterval(timer.current)
    }
  }, [isPlaying, current, total, onChange, autoSpeedMs])

  // Progress bar animation: independent rAF loop that fills a 0→1 ramp over
  // the current interval. Updates happen exclusively inside the rAF callback.
  useEffect(() => {
    if (!isPlaying || !showProgress) return
    const start = performance.now()
    let raf = 0
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / autoSpeedMs)
      setProgress(p)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [isPlaying, showProgress, autoSpeedMs, current])

  // Keyboard shortcuts: ← / → step backward / forward, Space toggles auto-play.
  // Ignored when focus is inside an editor, input, textarea, select, or when
  // modifier keys (Cmd/Ctrl/Alt) are held.
  useEffect(() => {
    if (disabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (isEditableTarget(e.target)) return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setPlaying(false)
        onChange(Math.max(0, current - 1))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setPlaying(false)
        onChange(Math.min(total - 1, current + 1))
      } else if (e.key === ' ' && total > 1) {
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [current, total, disabled, onChange, togglePlay])

  return (
    <div className="step-control" role="toolbar" aria-label="Step navigation">
      <button
        type="button"
        onClick={() => { setPlaying(false); onChange(0) }}
        disabled={disabled || current === 0}
        aria-label="Go to first step"
        title="Go to start"
      >
        ⏮
      </button>
      <button
        type="button"
        className="with-kbd"
        onClick={() => { setPlaying(false); onChange(Math.max(0, current - 1)) }}
        disabled={disabled || current === 0}
        aria-label="Previous step (left arrow)"
        title="Previous step (←)"
      >
        <span>◀ Prev</span>
        <kbd aria-hidden="true">←</kbd>
      </button>
      <div className="step-counter-wrap">
        <span className="step-counter" aria-live="polite" aria-atomic="true">
          Step {total === 0 ? 0 : current + 1} / {total}
        </span>
        {showProgress && isPlaying && (
          <span
            className="step-progress"
            aria-hidden="true"
            style={{ transform: `scaleX(${progress})` }}
          />
        )}
      </div>
      <button
        type="button"
        className="with-kbd"
        onClick={() => { setPlaying(false); onChange(Math.min(total - 1, current + 1)) }}
        disabled={disabled || current >= total - 1}
        aria-label="Next step (right arrow)"
        title="Next step (→)"
      >
        <span>Next ▶</span>
        <kbd aria-hidden="true">→</kbd>
      </button>
      <button
        type="button"
        className={`with-kbd${isPlaying ? ' playing' : ''}`}
        onClick={togglePlay}
        disabled={disabled || total <= 1}
        aria-label={isPlaying ? 'Pause auto-play (space)' : 'Start auto-play (space)'}
        aria-pressed={isPlaying}
        title={isPlaying ? 'Pause (space)' : 'Auto-play (space)'}
      >
        <span>{isPlaying ? '⏸ Pause' : '▶ Auto'}</span>
        <kbd aria-hidden="true">Space</kbd>
      </button>
    </div>
  )
}
