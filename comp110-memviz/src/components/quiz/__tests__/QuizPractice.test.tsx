/// <reference types="node" />

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { QUIZ_BANK } from '../../../data/quiz/quizBank'
import { run } from '../../../interpreter/evaluator'
import { QuizPractice } from '../QuizPractice'
import {
  gradeEvaluate,
  gradeIdentifyLines,
  gradeMCQ,
  gradeMemoryDiagram,
  gradeWriteCode,
} from '../grading'
import {
  TOPIC_META,
  type EvaluateQuestion,
  type IdentifyLinesQuestion,
  type MCQQuestion,
  type MemoryDiagramQuestion,
  type WriteCodeQuestion,
} from '../types'

describe('quizBank data integrity', () => {
  it('has unique IDs and valid topics across all questions', () => {
    const ids = QUIZ_BANK.map((q) => q.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(QUIZ_BANK.length).toBeGreaterThanOrEqual(90)
    for (const q of QUIZ_BANK) {
      expect(TOPIC_META[q.topic]).toBeDefined()
    }
  })

  it('has valid answer indexes for every MCQ question', () => {
    const mcqs = QUIZ_BANK.filter((q): q is MCQQuestion => q.type === 'mcq')
    expect(mcqs.length).toBeGreaterThan(0)
    for (const q of mcqs) {
      expect(q.answer).toBeGreaterThanOrEqual(0)
      expect(q.answer).toBeLessThan(q.choices.length)
    }
  })

  it('cb-q01-1.6 marks comparison `>` as highest precedence over `not`, `and`, `or`', () => {
    const q = QUIZ_BANK.find((x) => x.id === 'cb-q01-1.6') as MCQQuestion
    expect(q).toBeDefined()
    expect(q.choices[q.answer].value).toBe('>')
  })

  it('every write-code sampleAnswer scores 100% against its own validators', () => {
    const writeQs = QUIZ_BANK.filter((q): q is WriteCodeQuestion => q.type === 'write-code')
    expect(writeQs.length).toBeGreaterThan(0)
    for (const q of writeQs) {
      const res = gradeWriteCode(q, q.sampleAnswer)
      expect(res.correct, `${q.id} sampleAnswer failed: ${res.hint}`).toBe(true)
      expect(res.score).toBeGreaterThanOrEqual(0.99)
    }
  })

  it('every memory-diagram program runs without error and matches expectedOutput', () => {
    const mdQs = QUIZ_BANK.filter((q): q is MemoryDiagramQuestion => q.type === 'memory-diagram')
    expect(mdQs).toHaveLength(6)
    for (const q of mdQs) {
      const snaps = run(q.program)
      const last = snaps[snaps.length - 1]
      expect(last.error, `${q.id} runtime error: ${last.error}`).toBeNull()
      expect(last.output.join('\n'), `${q.id} output mismatch`).toBe(q.expectedOutput)
    }
  })

  it('contains no QZ source citations in quizBank.ts', () => {
    const raw = readFileSync(join(process.cwd(), 'src/data/quiz/quizBank.ts'), 'utf8')
    expect(raw).not.toMatch(/\bQZ\d+/i)
  })
})

describe('grading — IdentifyLines (per-line & all-or-nothing)', () => {
  it('every per-line question scores 100% on its exact answer', () => {
    const perLineQs = QUIZ_BANK.filter(
      (q): q is IdentifyLinesQuestion => q.type === 'identify-lines' && q.scoring === 'per-line',
    )
    expect(perLineQs.length).toBe(8)
    for (const q of perLineQs) {
      const exact = gradeIdentifyLines(q, new Set(q.answer))
      expect(exact.correct, `${q.id} exact answer should pass`).toBe(true)
      expect(exact.score).toBe(1)

      // Partial pick (1 of 2+ lines) gives fractional partial credit < 1
      const partial = gradeIdentifyLines(q, new Set([q.answer[0]]))
      expect(partial.correct).toBe(false)
      expect(partial.score).toBeGreaterThan(0)
      expect(partial.score).toBeLessThan(1)
    }
  })

  it('accepts alternateAnswers and returns the matchedAnswer set', () => {
    const q = QUIZ_BANK.find((x) => x.id === 'fa-q00-3.3') as IdentifyLinesQuestion
    const res = gradeIdentifyLines(q, new Set([5, 13]))
    expect(res.correct).toBe(true)
    expect(res.score).toBe(1)
    expect(res.matchedAnswer).toEqual([5, 13])
  })
})

describe('grading — Evaluate', () => {
  it('isError question gives 0% on blank or wrong input and 100% on Error/TypeError', () => {
    const errQ = QUIZ_BANK.find((x) => x.id === 'te-q00-2.6') as EvaluateQuestion
    expect(gradeEvaluate(errQ, { value: '', type: '' }).score).toBe(0)
    expect(gradeEvaluate(errQ, { value: '12', type: '' }).score).toBe(0)
    expect(gradeEvaluate(errQ, { value: 'Error', type: '' })).toMatchObject({ score: 1, correct: true })
    expect(gradeEvaluate(errQ, { value: 'error', type: '' })).toMatchObject({ score: 1, correct: true })
    expect(gradeEvaluate(errQ, { value: 'TypeError', type: '' })).toMatchObject({ score: 1, correct: true })
  })

  it('accepts both single and double quotes for string literals, with deduction when unquoted', () => {
    const q = QUIZ_BANK.find((x) => x.id === 'te-q00-2.1') as EvaluateQuestion
    expect(gradeEvaluate(q, { value: '"Amount: 6"', type: 'str' })).toMatchObject({ score: 1, correct: true })
    expect(gradeEvaluate(q, { value: "'Amount: 6'", type: 'str' })).toMatchObject({ score: 1, correct: true })
    const unquoted = gradeEvaluate(q, { value: 'Amount: 6', type: 'str' })
    expect(unquoted.correct).toBe(false)
    expect(unquoted.score).toBeCloseTo(0.9, 5)
  })

  it('accepts newline, comma, and space-separated values for multi-line printed output', () => {
    const q = QUIZ_BANK.find((x) => x.id === 'lp-q02-3.3') as EvaluateQuestion
    expect(gradeEvaluate(q, { value: '0\n1\n2', type: 'int' }).correct).toBe(true)
    expect(gradeEvaluate(q, { value: '0, 1, 2', type: 'int' }).correct).toBe(true)
    expect(gradeEvaluate(q, { value: '0 1 2', type: 'int' }).correct).toBe(true)
    expect(gradeEvaluate(q, { value: '0,1,2', type: 'int' }).correct).toBe(true)
  })
})

describe('grading — WriteCode edge cases', () => {
  it('cb-q01-3.4 rejects the original nested if inside else', () => {
    const q = QUIZ_BANK.find((x) => x.id === 'cb-q01-3.4') as WriteCodeQuestion
    const nested = [
      'if num < 3:',
      '    return "Perhaps"',
      'else:',
      '    if num > 10:',
      '        return "Sure!"',
      'return "Not likely"',
    ].join('\n')
    expect(gradeWriteCode(q, nested).correct).toBe(false)

    const flat = [
      'if num < 3:',
      "    return 'Perhaps'",
      'if num > 10:',
      "    return 'Sure!'",
      "return 'Not likely'",
    ].join('\n')
    expect(gradeWriteCode(q, flat).correct).toBe(true)
  })

  it('rc-q01-3.1 accepts negative ints like inquire(-5)', () => {
    const q = QUIZ_BANK.find((x) => x.id === 'rc-q01-3.1') as WriteCodeQuestion
    expect(gradeWriteCode(q, 'inquire(-5)').correct).toBe(true)
    expect(gradeWriteCode(q, 'inquire(num=-1)').correct).toBe(true)
    expect(gradeWriteCode(q, 'inquire(12)').correct).toBe(false)
  })

  it('rc-q01-3.3 accepts 3-digit ints like inquire(100)', () => {
    const q = QUIZ_BANK.find((x) => x.id === 'rc-q01-3.3') as WriteCodeQuestion
    expect(gradeWriteCode(q, 'inquire(100)').correct).toBe(true)
    expect(gradeWriteCode(q, 'inquire(10)').correct).toBe(false)
  })

  it('fwf-q02-4 accepts arbitrary dict variable names (not hardcoded counts)', () => {
    const q = QUIZ_BANK.find((x) => x.id === 'fwf-q02-4') as WriteCodeQuestion
    const altVar = [
      'def fall_faves(items: list[str]) -> dict[str, int]:',
      '    result: dict[str, int] = {}',
      '    for x in items:',
      '        if x in result:',
      '            result[x] += 1',
      '        else:',
      '            result[x] = 1',
      '    return result',
    ].join('\n')
    expect(gradeWriteCode(q, altVar).correct).toBe(true)
  })

  it('gradeMCQ & gradeMemoryDiagram handle empty and normalized inputs', () => {
    const mcq = QUIZ_BANK.find((x) => x.type === 'mcq') as MCQQuestion
    expect(gradeMCQ(mcq, null).correct).toBe(false)
    expect(gradeMCQ(mcq, mcq.answer).correct).toBe(true)

    const md = QUIZ_BANK.find((x) => x.id === 'md-q01-4') as MemoryDiagramQuestion
    expect(gradeMemoryDiagram(md, 'p\r\n a \n t ').correct).toBe(true)
  })
})

describe('QuizPractice UI flows', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
  })

  it('records wrong answers in Mistakes and keeps result card visible when solved inside Mistakes', () => {
    render(<QuizPractice />)
    // First question is te-q00-1.1 (answer: 0 = int). Pick wrong answer: float
    fireEvent.click(screen.getByRole('button', { name: 'float' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(screen.getByText('0%')).toBeDefined()

    // Switch to Mistakes tab
    const mistakesBtn = screen.getByRole('button', { name: /★ Mistakes/ })
    expect(mistakesBtn.textContent).toContain('1')
    fireEvent.click(mistakesBtn)
    expect(screen.getByText('1 / 1')).toBeDefined()

    // Try again and answer correctly — Mistakes count drops to 0, but result card stays visible
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(screen.getByRole('button', { name: 'int' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(screen.getByText('100%')).toBeDefined()
    expect(screen.getByRole('button', { name: /★ Mistakes/ }).textContent).toContain('0')
  })

  it('renders explanations for identify-lines and evaluate questions', () => {
    render(<QuizPractice />)
    // Switch to Looping topic and advance to Q4 (lp-q02-3.4, has explanation)
    fireEvent.click(screen.getByRole('button', { name: /Looping/ }))
    const nextBtn = screen.getByRole('button', { name: 'Next →' })
    fireEvent.click(nextBtn)
    fireEvent.click(nextBtn)
    fireEvent.click(nextBtn)
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(screen.getByText('Iterating a dict yields its keys.')).toBeDefined()
  })

  it('resets diagram step to Step 1 when switching between Memory Diagram questions', () => {
    render(<QuizPractice />)
    fireEvent.click(screen.getByRole('button', { name: /Memory Diagrams/ }))

    // Submit Q1 (md-q00-5) and step forward twice
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    const stepNext = screen.getByRole('button', { name: /Next step/ })
    fireEvent.click(stepNext)
    fireEvent.click(stepNext)
    expect(screen.getByText(/^Step 3 \//)).toBeDefined()

    // Move to Q2 (md-q01-4) and submit — step must start at Step 1
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(screen.getByText(/^Step 1 \//)).toBeDefined()
  })
})
