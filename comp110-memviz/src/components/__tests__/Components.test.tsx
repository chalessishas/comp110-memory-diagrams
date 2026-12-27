import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { StepControl } from '../StepControl'
import { FeedbackButton } from '../FeedbackButton'
import App from '../../App'

describe('StepControl keyboard guards', () => {
  afterEach(() => cleanup())

  it('does not hijack ArrowLeft / ArrowRight / Space when typing inside an input or textarea', () => {
    const onChange = vi.fn()
    render(
      <div>
        <textarea aria-label="notes" />
        <input aria-label="speed" type="range" />
        <StepControl total={5} current={2} onChange={onChange} />
      </div>,
    )

    const textarea = screen.getByLabelText('notes')
    fireEvent.keyDown(textarea, { key: 'ArrowRight' })
    fireEvent.keyDown(textarea, { key: 'ArrowLeft' })
    fireEvent.keyDown(textarea, { key: ' ' })
    expect(onChange).not.toHaveBeenCalled()

    const range = screen.getByLabelText('speed')
    fireEvent.keyDown(range, { key: 'ArrowRight' })
    expect(onChange).not.toHaveBeenCalled()

    // Modifier-key shortcuts (e.g. Cmd+ArrowLeft browser back) are also ignored.
    fireEvent.keyDown(document.body, { key: 'ArrowLeft', metaKey: true })
    expect(onChange).not.toHaveBeenCalled()

    // Plain ArrowRight on document body DOES advance step.
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith(3)
  })
})

describe('FeedbackButton lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('stays hidden when hidden prop is true', () => {
    render(<FeedbackButton hidden />)
    expect(screen.queryByRole('button', { name: /Give feedback/ })).toBeNull()
  })

  it('Skip button auto-collapses the thank-you state cleanly', () => {
    vi.useFakeTimers()
    render(<FeedbackButton />)
    fireEvent.click(screen.getByRole('button', { name: /Give feedback/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(screen.getByText('Thanks!')).toBeDefined()

    act(() => {
      vi.advanceTimersByTime(2500)
    })
    expect(screen.getByRole('button', { name: /Give feedback/ })).toBeDefined()
  })
})

describe('App — C language and Quiz Practice mode switching', () => {
  afterEach(() => cleanup())

  it('runs C default problem and renders C Stack/Heap/Output diagram', () => {
    window.history.pushState({}, '', '/')
    render(<App />)
    fireEvent.click(screen.getByRole('tab', { name: 'C' }))
    fireEvent.click(screen.getByRole('button', { name: /Run/ }))
    expect(screen.getByText('Stack')).toBeDefined()
    expect(screen.getByText(/Step 1 \/ \d+:/)).toBeDefined()
  })

  it('switches into Quiz Practice mode and back to Memory Diagram Tool', () => {
    window.history.pushState({}, '', '/')
    render(<App />)
    fireEvent.click(screen.getByRole('tab', { name: 'Quiz Practice' }))
    expect(screen.getByText('Topics')).toBeDefined()
    fireEvent.click(screen.getByRole('tab', { name: 'Memory Diagram Tool' }))
    expect(screen.getByRole('button', { name: /Run/ })).toBeDefined()
  })
})
