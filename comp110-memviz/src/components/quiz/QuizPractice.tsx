import { useEffect, useMemo, useState } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { python } from '@codemirror/lang-python'
import { DiagramCanvas } from '../DiagramCanvas'
import { StepControl } from '../StepControl'
import { Timeline } from '../Timeline'
import { run } from '../../interpreter/evaluator'
import type { Snapshot } from '../../interpreter/types'
import { QUIZ_BANK } from '../../data/quiz/quizBank'
import type {
  EvaluateQuestion,
  IdentifyLinesQuestion,
  MCQQuestion,
  MemoryDiagramQuestion,
  Question,
  Topic,
} from './types'
import { TOPIC_META } from './types'
import {
  gradeEvaluate,
  gradeIdentifyLines,
  gradeMCQ,
  gradeMemoryDiagram,
  gradeWriteCode,
  type EvaluateState,
  type GradeResult,
} from './grading'
import './QuizPractice.css'

// --- Topic ordering for sidebar (concept progression, not quiz order) ---
const TOPIC_ORDER: Topic[] = [
  'types-expressions',
  'functions-anatomy',
  'function-writing',
  'conditionals-boolean',
  'recursion',
  'looping',
  'collections',
  'function-writing-full',
  'classes',
  'class-writing',
  'linked-lists',
  'memory-diagrams',
]

// 'mistakes' is a virtual topic — it's not in TOPIC_ORDER. Selecting it
// reroutes topicQuestions to the localStorage-backed wrong-answer set
// instead of filtering QUIZ_BANK by topic.
type TopicSelection = Topic | 'mistakes'

const MISTAKES_STORAGE_KEY = 'comp110-quiz-practice-mistakes-v1'
const VALID_QUESTION_IDS = new Set(QUIZ_BANK.map((q) => q.id))

function loadMistakes(): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const raw = window.localStorage.getItem(MISTAKES_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set()
    return new Set(
      parsed.filter((x): x is string => typeof x === 'string' && VALID_QUESTION_IDS.has(x)),
    )
  } catch {
    return new Set()
  }
}

// --- Helpers ------------------------------------------------------------

// Render code with 1-indexed line numbers, gutter style. Used by the
// question-card preview.
function CodeBlock({ code, highlightLines }: { code: string; highlightLines?: Set<number> }) {
  const lines = code.split('\n')
  return (
    <pre className="code-block">
      {lines.map((line, i) => {
        const lineNum = i + 1
        const isHl = highlightLines?.has(lineNum)
        return (
          <div key={i} className={`code-line${isHl ? ' code-line-hl' : ''}`}>
            <span className="code-gutter">{lineNum}</span>
            <span className="code-content">{line || ' '}</span>
          </div>
        )
      })}
    </pre>
  )
}

// --- MCQ ----------------------------------------------------------------

function MCQAnswer({
  q,
  selected,
  submitted,
  onChange,
}: {
  q: MCQQuestion
  selected: number | null
  submitted: boolean
  onChange: (n: number) => void
}) {
  return (
    <div className="mcq">
      {q.choices.map((c, i) => {
        const isSelected = selected === i
        const isCorrect = i === q.answer
        const stateClass = !submitted
          ? isSelected
            ? 'mcq-row mcq-row-selected'
            : 'mcq-row'
          : isCorrect
          ? 'mcq-row mcq-row-correct'
          : isSelected
          ? 'mcq-row mcq-row-wrong'
          : 'mcq-row mcq-row-faded'
        return (
          <button
            type="button"
            key={i}
            className={stateClass}
            disabled={submitted}
            onClick={() => onChange(i)}
          >
            <span className={`mcq-bubble${isSelected ? ' filled' : ''}`} aria-hidden="true" />
            <span className="mcq-label">{c.label}</span>
          </button>
        )
      })}
    </div>
  )
}

// --- Evaluate -----------------------------------------------------------

function EvaluateAnswer({
  q,
  state,
  submitted,
  onChange,
}: {
  q: EvaluateQuestion
  state: EvaluateState
  submitted: boolean
  onChange: (s: EvaluateState) => void
}) {
  const isMultiLine = q.preferredValue.includes('\n')
  return (
    <div className="evaluate">
      <label className="evaluate-field">
        <span className="evaluate-label">Value</span>
        {isMultiLine ? (
          <textarea
            className="evaluate-input"
            rows={3}
            value={state.value}
            disabled={submitted}
            placeholder="One value per line, or comma-separated (e.g., 0, 1, 2)"
            onChange={(e) => onChange({ ...state, value: e.target.value })}
          />
        ) : (
          <input
            type="text"
            className="evaluate-input"
            value={state.value}
            disabled={submitted}
            placeholder={q.isError ? 'e.g., Error' : 'e.g., 14.1'}
            onChange={(e) => onChange({ ...state, value: e.target.value })}
          />
        )}
      </label>
      {!q.isError && (
        <label className="evaluate-field">
          <span className="evaluate-label">Type</span>
          <input
            type="text"
            className="evaluate-input evaluate-type"
            value={state.type}
            disabled={submitted}
            placeholder="e.g., float"
            onChange={(e) => onChange({ ...state, type: e.target.value })}
          />
        </label>
      )}
    </div>
  )
}

// --- Identify Lines -----------------------------------------------------

function IdentifyLinesAnswer({
  q,
  selected,
  submitted,
  correctLines,
  onToggle,
}: {
  q: IdentifyLinesQuestion
  selected: Set<number>
  submitted: boolean
  correctLines: number[]
  onToggle: (n: number) => void
}) {
  const correctSet = new Set(correctLines)
  return (
    <div className="identify">
      <CodeBlock code={q.code ?? ''} highlightLines={submitted ? correctSet : undefined} />
      <div className="identify-options">
        {q.lineOptions.map((line) => {
          const isSelected = selected.has(line)
          const isCorrect = correctSet.has(line)
          let cls = 'line-bubble'
          if (submitted) {
            if (isCorrect && isSelected) cls += ' line-bubble-correct'
            else if (isCorrect) cls += ' line-bubble-missed'
            else if (isSelected) cls += ' line-bubble-wrong'
          } else if (isSelected) cls += ' line-bubble-selected'
          return (
            <button
              type="button"
              key={line}
              className={cls}
              disabled={submitted}
              onClick={() => onToggle(line)}
            >
              {line}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// --- Write Code ---------------------------------------------------------

function WriteCodeAnswer({
  source,
  submitted,
  onChange,
}: {
  source: string
  submitted: boolean
  onChange: (s: string) => void
}) {
  return (
    <div className="write-code">
      <CodeMirror
        value={source}
        height="160px"
        extensions={[python()]}
        onChange={(v) => onChange(v)}
        readOnly={submitted}
        basicSetup={{ lineNumbers: true, foldGutter: false }}
        theme="light"
      />
    </div>
  )
}

// --- Memory Diagram -----------------------------------------------------

function MemoryDiagramAnswer({
  q,
  guess,
  revealed,
  onGuessChange,
}: {
  q: MemoryDiagramQuestion
  guess: string
  revealed: boolean
  onGuessChange: (s: string) => void
}) {
  // Run the interpreter only on reveal — avoids paying the cost while
  // the student is still tracing on paper.
  const runOutcome = useMemo<{ snapshots: Snapshot[]; parseError: string | null }>(() => {
    if (!revealed) return { snapshots: [], parseError: null }
    try {
      return { snapshots: run(q.program), parseError: null }
    } catch (e) {
      return { snapshots: [], parseError: (e as Error).message }
    }
  }, [q.program, revealed])

  const snapshots = runOutcome.snapshots
  const [step, setStep] = useState(0)
  const stepIdx = Math.min(step, Math.max(0, snapshots.length - 1))
  const snapshot = snapshots[stepIdx] ?? null

  return (
    <div className="md-answer">
      <CodeBlock code={q.program} />
      <label className="md-output-field">
        <span className="evaluate-label">Predicted output</span>
        <textarea
          className="md-output-input"
          rows={4}
          value={guess}
          disabled={revealed}
          placeholder="Write the printed output you traced on paper, line by line."
          onChange={(e) => onGuessChange(e.target.value)}
        />
      </label>
      {revealed && (
        <div className="md-reveal">
          <div className="md-reveal-row">
            <strong>Expected output:</strong>
            <pre className="md-expected">{q.expectedOutput}</pre>
          </div>
          {runOutcome.parseError && (
            <div className="error-banner">
              <strong>Diagram error:</strong> {runOutcome.parseError}
            </div>
          )}
          {snapshot?.error && (
            <div className="error-banner">
              <strong>Runtime error:</strong> {snapshot.error}
            </div>
          )}
          <div className="md-canvas-wrap">
            <DiagramCanvas snapshot={snapshot} />
          </div>
          {snapshots.length > 0 && (
            <>
              <Timeline snapshots={snapshots} current={stepIdx} onSelect={setStep} />
              <StepControl
                total={snapshots.length}
                current={stepIdx}
                onChange={setStep}
                autoSpeedMs={700}
                showProgress
              />
            </>
          )}
        </div>
      )}
    </div>
  )
}

// --- Per-question state union -------------------------------------------

type QState =
  | { kind: 'mcq'; selected: number | null }
  | { kind: 'evaluate'; value: string; type: string }
  | { kind: 'identify-lines'; selected: Set<number> }
  | { kind: 'write-code'; source: string }
  | { kind: 'memory-diagram'; guess: string }

function defaultState(q: Question): QState {
  switch (q.type) {
    case 'mcq':
      return { kind: 'mcq', selected: null }
    case 'evaluate':
      return { kind: 'evaluate', value: '', type: '' }
    case 'identify-lines':
      return { kind: 'identify-lines', selected: new Set() }
    case 'write-code':
      return { kind: 'write-code', source: q.template ?? '' }
    case 'memory-diagram':
      return { kind: 'memory-diagram', guess: '' }
  }
}

// --- Main component -----------------------------------------------------

export function QuizPractice() {
  const [topic, setTopic] = useState<TopicSelection>('types-expressions')
  const [questionIdx, setQuestionIdx] = useState(0)
  // States and submission tracking are keyed by question id so switching
  // topics back and forth doesn't wipe in-progress answers.
  const [states, setStates] = useState<Record<string, QState>>({})
  const [submitted, setSubmitted] = useState<Record<string, GradeResult>>({})
  // Mistakes set persists across page reloads so the user can build up a
  // "wrong-answers booklet" over time. Add on wrong submit, drop on
  // correct re-submit.
  const [mistakes, setMistakes] = useState<Set<string>>(loadMistakes)
  // Snapshot of mistake IDs taken when entering the Mistakes tab so solving
  // a mistake drops it from the sidebar count without yanking the result card
  // off screen before the student finishes reading feedback.
  const [mistakeQueue, setMistakeQueue] = useState<string[]>([])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      window.localStorage.setItem(MISTAKES_STORAGE_KEY, JSON.stringify([...mistakes]))
    } catch {
      // Ignore storage quota or restricted-iframe errors.
    }
  }, [mistakes])

  const topicQuestions = useMemo(() => {
    if (topic === 'mistakes') {
      const queueSet = new Set(mistakeQueue)
      return QUIZ_BANK.filter((q) => queueSet.has(q.id))
    }
    return QUIZ_BANK.filter((q) => q.topic === topic)
  }, [topic, mistakeQueue])

  const counts = useMemo(() => {
    const out: Record<Topic, number> = {} as Record<Topic, number>
    for (const t of TOPIC_ORDER) out[t] = 0
    for (const q of QUIZ_BANK) out[q.topic] = (out[q.topic] ?? 0) + 1
    return out
  }, [])

  const safeIdx =
    topicQuestions.length > 0 ? Math.min(questionIdx, topicQuestions.length - 1) : 0
  const q = topicQuestions[safeIdx]
  const state = q ? states[q.id] ?? defaultState(q) : null
  const grade = q ? submitted[q.id] : undefined
  const isSubmitted = grade !== undefined

  const setState = (next: QState) => {
    if (!q) return
    setStates((prev) => ({ ...prev, [q.id]: next }))
  }

  const handleSubmit = () => {
    if (!q || !state) return
    let g: GradeResult
    switch (q.type) {
      case 'mcq':
        g = gradeMCQ(q, (state as { kind: 'mcq'; selected: number | null }).selected)
        break
      case 'evaluate':
        g = gradeEvaluate(q, state as { value: string; type: string; kind: 'evaluate' })
        break
      case 'identify-lines':
        g = gradeIdentifyLines(q, (state as { kind: 'identify-lines'; selected: Set<number> }).selected)
        break
      case 'write-code':
        g = gradeWriteCode(q, (state as { kind: 'write-code'; source: string }).source)
        break
      case 'memory-diagram':
        g = gradeMemoryDiagram(q, (state as { kind: 'memory-diagram'; guess: string }).guess)
        break
    }
    setSubmitted((prev) => ({ ...prev, [q.id]: g }))
    setMistakes((prev) => {
      const next = new Set(prev)
      if (g.correct) next.delete(q.id)
      else next.add(q.id)
      return next
    })
  }

  const handleNext = () => setQuestionIdx(() => Math.min(safeIdx + 1, topicQuestions.length - 1))
  const handlePrev = () => setQuestionIdx(() => Math.max(safeIdx - 1, 0))
  const handleSwitchTopic = (t: TopicSelection) => {
    if (t === 'mistakes') {
      setMistakeQueue(QUIZ_BANK.filter((item) => mistakes.has(item.id)).map((item) => item.id))
    }
    setTopic(t)
    setQuestionIdx(0)
  }

  return (
    <div className="quiz-practice">
      <aside className="topic-sidebar">
        <div className="topic-sidebar-title">Topics</div>
        <ul>
          <li key="mistakes">
            <button
              type="button"
              className={`topic-row topic-row-mistakes${topic === 'mistakes' ? ' active' : ''}`}
              onClick={() => handleSwitchTopic('mistakes')}
            >
              <span className="topic-row-label">★ Mistakes</span>
              <span className="topic-row-count">{mistakes.size}</span>
            </button>
          </li>
          {TOPIC_ORDER.map((t) => {
            const meta = TOPIC_META[t]
            const isActive = t === topic
            const submittedInTopic = QUIZ_BANK.filter((q) => q.topic === t && submitted[q.id]).length
            return (
              <li key={t}>
                <button
                  type="button"
                  className={`topic-row${isActive ? ' active' : ''}`}
                  onClick={() => handleSwitchTopic(t)}
                >
                  <span className="topic-row-label">{meta.label}</span>
                  <span className="topic-row-count">
                    {submittedInTopic}/{counts[t]}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </aside>

      <section className="question-pane">
        {q && state ? (
          <>
            <div className="question-header">
              <div className="question-meta">
                <span className="question-number">
                  Question {safeIdx + 1}
                </span>
              </div>
              <div className="question-progress">
                {safeIdx + 1} / {topicQuestions.length}
              </div>
            </div>

            <p className="question-prompt">{q.prompt}</p>
            {q.code && q.type !== 'identify-lines' && q.type !== 'memory-diagram' && (
              <CodeBlock code={q.code} />
            )}

            <div className="answer-area">
              {q.type === 'mcq' && state.kind === 'mcq' && (
                <MCQAnswer
                  q={q}
                  selected={state.selected}
                  submitted={isSubmitted}
                  onChange={(n) => setState({ kind: 'mcq', selected: n })}
                />
              )}
              {q.type === 'evaluate' && state.kind === 'evaluate' && (
                <EvaluateAnswer
                  q={q}
                  state={state}
                  submitted={isSubmitted}
                  onChange={(s) => setState({ kind: 'evaluate', ...s })}
                />
              )}
              {q.type === 'identify-lines' && state.kind === 'identify-lines' && (
                <IdentifyLinesAnswer
                  q={q}
                  selected={state.selected}
                  submitted={isSubmitted}
                  correctLines={grade?.matchedAnswer ?? q.answer}
                  onToggle={(n) => {
                    const next = new Set(state.selected)
                    if (next.has(n)) next.delete(n)
                    else next.add(n)
                    setState({ kind: 'identify-lines', selected: next })
                  }}
                />
              )}
              {q.type === 'write-code' && state.kind === 'write-code' && (
                <WriteCodeAnswer
                  source={state.source}
                  submitted={isSubmitted}
                  onChange={(s) => setState({ kind: 'write-code', source: s })}
                />
              )}
              {q.type === 'memory-diagram' && state.kind === 'memory-diagram' && (
                <MemoryDiagramAnswer
                  key={q.id}
                  q={q}
                  guess={state.guess}
                  revealed={isSubmitted}
                  onGuessChange={(s) => setState({ kind: 'memory-diagram', guess: s })}
                />
              )}
            </div>

            <div className="question-controls">
              <button type="button" className="quiz-btn ghost" onClick={handlePrev} disabled={safeIdx === 0}>
                ← Prev
              </button>
              {!isSubmitted ? (
                <button type="button" className="quiz-btn primary" onClick={handleSubmit}>
                  Submit
                </button>
              ) : (
                <button
                  type="button"
                  className="quiz-btn ghost"
                  onClick={() => {
                    setSubmitted((prev) => {
                      const next = { ...prev }
                      delete next[q.id]
                      return next
                    })
                    setStates((prev) => ({ ...prev, [q.id]: defaultState(q) }))
                  }}
                >
                  Try again
                </button>
              )}
              <button
                type="button"
                className="quiz-btn primary"
                onClick={handleNext}
                disabled={safeIdx >= topicQuestions.length - 1}
              >
                Next →
              </button>
            </div>

            {grade && (
              <div className={`result-card ${grade.correct ? 'result-correct' : 'result-wrong'}`}>
                <div className="result-summary">
                  <span className="result-icon">{grade.correct ? '✓' : '✗'}</span>
                  <span className="result-score">
                    {(grade.score * 100).toFixed(0)}%
                  </span>
                  <span className="result-hint">{grade.hint}</span>
                </div>
                {grade.partial && grade.partial.length > 0 && (
                  <ul className="result-partial">
                    {grade.partial.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                )}
                {grade.passed && grade.passed.length > 0 && (
                  <details className="result-validators">
                    <summary>Passed checks ({grade.passed.length})</summary>
                    <ul>
                      {grade.passed.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {grade.failed && grade.failed.length > 0 && (
                  <details className="result-validators" open>
                    <summary>Missing checks ({grade.failed.length})</summary>
                    <ul>
                      {grade.failed.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {'explanation' in q && q.explanation && (
                  <div className="result-explain">{q.explanation}</div>
                )}
                {(q.type === 'write-code' || q.type === 'identify-lines') && (
                  <details className="result-sample" open={!grade.correct}>
                    <summary>Sample answer</summary>
                    <pre className="code-block">
                      {q.type === 'write-code'
                        ? q.sampleAnswer
                        : `Lines: ${q.answer.join(', ')}`}
                    </pre>
                  </details>
                )}
                {q.type === 'evaluate' && (
                  <div className="result-explain">
                    Sample: <code>{q.preferredValue}</code>
                    {!q.isError && <> · type <code>{q.preferredType}</code></>}
                  </div>
                )}
                {(q.type === 'evaluate' || q.type === 'write-code') && q.partialCreditRules && q.partialCreditRules.length > 0 && (
                  <details className="result-rubric">
                    <summary>Rubric notes (partial credit)</summary>
                    <ul>
                      {q.partialCreditRules.map((r, i) => (
                        <li key={i}>
                          {r.description}
                          {r.deduction > 0 && <span className="rubric-deduction"> (−{r.deduction})</span>}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="question-empty">
            {topic === 'mistakes'
              ? 'No mistakes yet — answer some questions and any you miss will collect here.'
              : 'No questions in this topic yet.'}
          </div>
        )}
      </section>
    </div>
  )
}
