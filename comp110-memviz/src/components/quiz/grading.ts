import type {
  EvaluateQuestion,
  IdentifyLinesQuestion,
  MCQQuestion,
  MemoryDiagramQuestion,
  WriteCodeQuestion,
  WriteCodeValidator,
} from './types'

export type EvaluateState = { value: string; type: string }

export type GradeResult = {
  score: number
  max: number
  correct: boolean
  hint: string
  partial?: string[]
  passed?: string[]
  failed?: string[]
  matchedAnswer?: number[]
}

export function gradeMCQ(q: MCQQuestion, selected: number | null): GradeResult {
  if (selected === null) return { score: 0, max: 1, correct: false, hint: 'No answer selected.' }
  return {
    score: selected === q.answer ? 1 : 0,
    max: 1,
    correct: selected === q.answer,
    hint: selected === q.answer ? 'Correct.' : `Correct answer: ${q.choices[q.answer].label}`,
  }
}

function isEquivalentStringLiteral(val: string, preferred: string): boolean {
  if (val === preferred) return true
  if (preferred.length < 2 || val.length !== preferred.length) return false
  const prefQuoted =
    (preferred.startsWith('"') && preferred.endsWith('"')) ||
    (preferred.startsWith("'") && preferred.endsWith("'"))
  const valQuoted =
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  return prefQuoted && valQuoted && val.slice(1, -1) === preferred.slice(1, -1)
}

function normalizeMultiValueTokens(s: string): string[] {
  return s
    .trim()
    .split(/[\r\n,]+|\s+/)
    .map((tok) => tok.trim())
    .filter(Boolean)
}

export function gradeEvaluate(q: EvaluateQuestion, state: EvaluateState): GradeResult {
  const v = state.value.trim()
  const t = state.type.trim()
  const partial: string[] = []

  // Error questions have no separate type field; the entire point comes from
  // identifying the error (case-insensitive match against acceptedValues).
  if (q.isError) {
    const matched =
      v.length > 0 &&
      q.acceptedValues.some((a) => a.trim().toLowerCase() === v.toLowerCase())
    return {
      score: matched ? 1 : 0,
      max: 1,
      correct: matched,
      hint: matched ? 'Correct.' : `Expected value: ${q.preferredValue}`,
    }
  }

  let valueScore = 0
  const exactValueMatch = q.acceptedValues.some((a) => a.trim() === v)
  const isMultiLine = q.preferredValue.includes('\n')
  const multiLineMatch =
    isMultiLine &&
    v.length > 0 &&
    (() => {
      const expectedTokens = normalizeMultiValueTokens(q.preferredValue)
      const gotTokens = normalizeMultiValueTokens(v)
      return (
        gotTokens.length === expectedTokens.length &&
        gotTokens.every((tok, idx) => tok === expectedTokens[idx])
      )
    })()

  if (exactValueMatch || multiLineMatch) {
    valueScore = 0.5
    if (!multiLineMatch && !isEquivalentStringLiteral(v, q.preferredValue)) {
      const rule = q.partialCreditRules?.[0]
      if (rule && rule.deduction > 0) {
        valueScore = Math.max(0, valueScore - rule.deduction)
        partial.push(`Value form: ${rule.description} (-${rule.deduction})`)
      }
    }
  }

  let typeScore = 0
  if (q.acceptedTypes.some((a) => a.trim().toLowerCase() === t.toLowerCase())) {
    typeScore = 0.5
  }

  const score = Math.max(0, Math.min(1, valueScore + typeScore))
  const correct = score >= 0.999
  const hint = correct
    ? 'Correct.'
    : `Expected value: ${q.preferredValue} · Type: ${q.preferredType}`
  return { score, max: 1, correct, hint, partial }
}

export function gradeIdentifyLines(q: IdentifyLinesQuestion, selected: Set<number>): GradeResult {
  const allValidAnswers = [q.answer, ...(q.alternateAnswers ?? [])]
  let best = { score: -1, partial: [] as string[], matchedAnswer: q.answer }

  for (const target of allValidAnswers) {
    const targetSet = new Set(target)
    const exact =
      targetSet.size === selected.size && [...targetSet].every((n) => selected.has(n))
    if (exact) {
      best = { score: 1, partial: [], matchedAnswer: target }
      break
    }

    if (q.scoring === 'all-or-nothing') {
      if (best.score < 0) {
        best = { score: 0, partial: [], matchedAnswer: target }
      }
    } else {
      const correct = [...selected].filter((n) => targetSet.has(n)).length
      const wrong = [...selected].filter((n) => !targetSet.has(n)).length
      const missed = [...targetSet].filter((n) => !selected.has(n)).length
      // Fractional credit proportional to total required lines, penalizing
      // extra wrong picks, and strictly < 1 whenever anything is missed/wrong.
      const raw = targetSet.size > 0 ? (correct - 0.5 * wrong) / targetSet.size : 0
      const partialScore = Math.max(0, Math.min(0.99, raw))
      if (partialScore > best.score) {
        best = {
          score: partialScore,
          partial:
            wrong > 0 || missed > 0
              ? [
                  `${correct} of ${target.length} correct, ${wrong} wrong selection${wrong === 1 ? '' : 's'}, ${missed} missed`,
                ]
              : [],
          matchedAnswer: target,
        }
      }
    }
  }

  const finalScore = Math.max(0, best.score)
  const correct = finalScore >= 0.999
  const hint = correct ? 'Correct.' : `Correct lines: ${q.answer.join(', ')}`
  return {
    score: finalScore,
    max: 1,
    correct,
    hint,
    partial: best.partial,
    matchedAnswer: best.matchedAnswer,
  }
}

export function runValidator(v: WriteCodeValidator, src: string): boolean {
  if (v.kind === 'contains') return src.includes(v.needle)
  if (v.kind === 'not-contains') return !src.includes(v.needle)
  try {
    return new RegExp(v.pattern, v.flags ?? '').test(src)
  } catch {
    return false
  }
}

export function gradeWriteCode(q: WriteCodeQuestion, source: string): GradeResult {
  let score = 0
  const passed: string[] = []
  const failed: string[] = []
  const totalWeight = q.validators.reduce((sum, v) => sum + v.weight, 0) || 1
  for (const v of q.validators) {
    const ok = runValidator(v, source)
    if (ok) {
      score += v.weight
      if (v.weight > 0) passed.push(v.label)
    } else {
      if (v.weight > 0) failed.push(v.label)
    }
  }
  const normalized = Math.min(1, score / totalWeight)
  const correct = normalized >= 0.99
  return {
    score: normalized,
    max: 1,
    correct,
    hint: correct
      ? 'All checks passed.'
      : failed.length
        ? `Missing: ${failed.join(' · ')}`
        : 'Almost — review the sample answer below.',
    passed,
    failed,
  }
}

export function gradeMemoryDiagram(q: MemoryDiagramQuestion, guess: string): GradeResult {
  const norm = (s: string) =>
    s
      .trim()
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n')
  const correct = norm(guess) === norm(q.expectedOutput)
  return {
    score: correct ? 1 : 0,
    max: 1,
    correct,
    hint: correct ? 'Output matches.' : `Expected: ${q.expectedOutput.replace(/\n/g, ' ⏎ ')}`,
  }
}
