// Evaluator for the COMP110 v0 Python subset.
// Walks the AST, produces a list of Snapshots the UI steps through.
//
// Semantics are tuned to match memory_diagrams_v0.pdf exactly:
// - Function definitions create a heap object ID:N and bind the name in
//   the current frame.
// - A function call creates a new stack frame with RA (return address) set
//   to the call site's line, then jumps to the first body statement.
// - Return evaluates the expression, stores RV in the current frame, then
//   the frame is popped.
// - Built-ins (print, len, int, str, float) do NOT create a stack frame
//   (per the PDF — they're inline evaluations).
// - Name resolution: current frame → globals → NameError.

import type {
  Binding,
  CallExpr,
  ClassDef,
  Expr,
  FunctionDef,
  Frame,
  HeapDict,
  HeapInstance,
  HeapList,
  HeapObject,
  Program,
  Snapshot,
  SnapshotEvent,
  Stmt,
  Value,
} from './types'
import { parse } from './parser'

class ReturnSignal {
  value: Value
  constructor(value: Value) {
    this.value = value
  }
}

class RuntimeErrorSignal extends Error {
  line: number
  constructor(message: string, line: number) {
    super(message)
    this.line = line
  }
}

type State = {
  stack: Frame[]
  heap: HeapObject[]
  output: string[]
  nextHeapId: number
  funcDefs: Map<string, FunctionDef>
  classDefs: Map<string, ClassDef>
  snapshots: Snapshot[]
}

function cloneValue(v: Value): Value {
  return { ...v }
}

function cloneFrame(f: Frame): Frame {
  return {
    name: f.name,
    returnAddress: f.returnAddress,
    returnValue: f.returnValue ? cloneValue(f.returnValue) : null,
    bindings: f.bindings.map((b) => ({
      name: b.name,
      value: cloneValue(b.value),
      retired: b.retired,
    })),
    retired: f.retired,
  }
}

// Retire the prior active binding of `name` (if any) and push a new active one.
// Mirrors the PDF rule: rebinding strikes through the old value and writes a
// new line beneath it.
function setBinding(frame: Frame, name: string, value: Value) {
  for (const b of frame.bindings) {
    if (!b.retired && b.name === name) b.retired = true
  }
  frame.bindings.push({ name, value, retired: false })
}

// Return the most-recent non-retired binding for `name`, or undefined.
function lookupBinding(frame: Frame, name: string): Value | undefined {
  for (let i = frame.bindings.length - 1; i >= 0; i--) {
    const b = frame.bindings[i]
    if (!b.retired && b.name === name) return b.value
  }
  return undefined
}

function cloneHeapObject(h: HeapObject): HeapObject {
  if (h.kind === 'instance') {
    return {
      id: h.id,
      kind: 'instance',
      className: h.className,
      // Deep-clone attrs so retired flags at the time of the snapshot are frozen.
      attrs: h.attrs.map((b) => ({
        name: b.name,
        value: cloneValue(b.value),
        retired: b.retired,
      })),
    }
  }
  if (h.kind === 'class') {
    return { ...h, methodNames: [...h.methodNames] }
  }
  if (h.kind === 'list') {
    return {
      id: h.id,
      kind: 'list',
      elementType: h.elementType,
      slots: h.slots.map((s) => ({
        index: s.index,
        value: cloneValue(s.value),
        retired: s.retired,
      })),
    }
  }
  if (h.kind === 'dict') {
    return {
      id: h.id,
      kind: 'dict',
      entries: h.entries.map((e) => ({
        name: e.name,
        value: cloneValue(e.value),
        retired: e.retired,
      })),
    }
  }
  return { ...h }
}

// ----- List helpers (v2) ------------------------------------------------

function listLength(lst: HeapList): number {
  // Distinct non-retired slot indexes = current logical length.
  const seen = new Set<number>()
  for (const s of lst.slots) {
    if (!s.retired) seen.add(s.index)
  }
  return seen.size
}

function listGet(lst: HeapList, index: number): Value | undefined {
  for (let i = lst.slots.length - 1; i >= 0; i--) {
    const s = lst.slots[i]
    if (!s.retired && s.index === index) return s.value
  }
  return undefined
}

function listSet(lst: HeapList, index: number, value: Value) {
  for (const s of lst.slots) {
    if (!s.retired && s.index === index) s.retired = true
  }
  lst.slots.push({ index, value, retired: false })
}

function listAppend(lst: HeapList, value: Value) {
  lst.slots.push({ index: listLength(lst), value, retired: false })
}

function repeatList(state: State, src: HeapList, times: number): Value {
  const id = state.nextHeapId++
  const count = Math.max(0, times)
  const srcLen = listLength(src)
  const newList: HeapList = {
    id,
    kind: 'list',
    elementType: src.elementType,
    slots: [],
  }
  for (let r = 0; r < count; r++) {
    for (let i = 0; i < srcLen; i++) {
      const v = listGet(src, i)
      if (v !== undefined) listAppend(newList, cloneValue(v))
    }
  }
  state.heap.push(newList)
  return { kind: 'ref', id }
}

function listPop(lst: HeapList, index: number): Value | undefined {
  // Pop removes the element at `index` and shifts all higher indexes down by
  // one. We model this by retiring the popped slot and rewriting every slot
  // whose index > index to index-1. We lose the visual "shift" but preserve
  // Python's observable semantics for subsequent reads.
  const len = listLength(lst)
  if (index < 0 || index >= len) return undefined
  const popped = listGet(lst, index)
  // Retire all current entries and re-append in new order (skipping popped slot)
  const current: Value[] = []
  for (let i = 0; i < len; i++) {
    if (i !== index) {
      const v = listGet(lst, i)
      if (v !== undefined) current.push(v)
    }
  }
  // Retire everything
  for (const s of lst.slots) s.retired = true
  // Re-append the surviving values in order
  current.forEach((v, i) => {
    lst.slots.push({ index: i, value: v, retired: false })
  })
  return popped
}

// ----- Dict helpers -----------------------------------------------------

function dictKey(v: Value): string {
  if (v.kind === 'str') return 'S:' + v.v
  if (v.kind === 'int') return 'I:' + v.v
  if (v.kind === 'float') return 'F:' + v.v
  // Python treats bool as a subclass of int: hash(True) == hash(1), so
  // d[True] and d[1] collide into the same entry. Encode bool as int.
  if (v.kind === 'bool') return 'I:' + (v.v ? 1 : 0)
  if (v.kind === 'none') return 'N'
  if (v.kind === 'ref') return 'R:' + v.id
  return '?'
}

function dictHas(d: HeapDict, key: Value): boolean {
  const k = dictKey(key)
  for (let i = d.entries.length - 1; i >= 0; i--) {
    const e = d.entries[i]
    if (!e.retired && e.name === k) return true
  }
  return false
}

function dictGet(d: HeapDict, key: Value): Value | undefined {
  const k = dictKey(key)
  for (let i = d.entries.length - 1; i >= 0; i--) {
    const e = d.entries[i]
    if (!e.retired && e.name === k) return e.value
  }
  return undefined
}

function dictSet(d: HeapDict, key: Value, value: Value) {
  const k = dictKey(key)
  for (const e of d.entries) {
    if (!e.retired && e.name === k) e.retired = true
  }
  d.entries.push({ name: k, value, retired: false })
}

// Returns keys in Python insertion order. When a key is reassigned, the
// retired old entry sits where it was first inserted; the new active entry
// appears later in the entries array, but Python keeps the key at its
// ORIGINAL insertion position. So we dedupe by first-occurrence index.
function dictKeys(d: HeapDict): Value[] {
  const parse = (k: string): Value => {
    if (k === 'N') return { kind: 'none' }
    const tag = k[0], rest = k.slice(2)
    if (tag === 'S') return { kind: 'str', v: rest }
    if (tag === 'I') return { kind: 'int', v: Number(rest) }
    if (tag === 'F') return { kind: 'float', v: Number(rest) }
    if (tag === 'B') return { kind: 'bool', v: rest === '1' }
    if (tag === 'R') return { kind: 'ref', id: Number(rest) }
    return { kind: 'str', v: rest }
  }
  const firstIdx = new Map<string, number>()
  d.entries.forEach((e, i) => {
    if (!firstIdx.has(e.name)) firstIdx.set(e.name, i)
  })
  const hasActive = (k: string) => d.entries.some((e) => !e.retired && e.name === k)
  const ordered = [...firstIdx.entries()]
    .filter(([k]) => hasActive(k))
    .sort((a, b) => a[1] - b[1])
  return ordered.map(([k]) => parse(k))
}

// Classify a narration string into a SnapshotEvent. The rules match the
// vocabulary actually used by the evaluator in this file — keep in sync if
// you edit narration strings. Errors always win, so a failed snap is always
// 'meta' regardless of what the in-progress narration said.
function inferEvent(narration: string, error: string | null): SnapshotEvent {
  if (error) return 'meta'
  const n = narration
  if (n.startsWith('Program start') || n.startsWith('Program complete') ||
      n.startsWith('Execution halted') || n.startsWith('Return at module scope')) {
    return 'meta'
  }
  if (n.startsWith('Printed')) return 'print'
  if (n.startsWith('Call ')) return 'call'
  if (n.startsWith('Return from')) return 'return'
  if (
    n.startsWith('Defined function') ||
    n.startsWith('Defined class') ||
    n.startsWith('Created list') ||
    n.startsWith('Created dict') ||
    n.startsWith('Instantiated')
  ) {
    return 'declare'
  }
  if (
    n.startsWith('Condition ') ||
    n.startsWith('All conditions') ||
    n.startsWith('Assertion ') ||
    n.startsWith('while condition') ||
    n.startsWith('for loop') // covers "for loop iteration N" + "for loop finished"
  ) {
    return 'control'
  }
  // Everything left is a binding write: variable assignment, attr set,
  // list/dict index-assign, slice-assign, list.append, list.pop.
  // These narrations start with "Declared", "Reassigned", "Set", "Appended",
  // "Slice-assigned", or "list ID:…pop(…)". Treat any leftover as 'assign'.
  return 'assign'
}

function snap(state: State, currentLine: number, narration: string, error: string | null = null): Snapshot {
  return {
    step: state.snapshots.length,
    currentLine,
    narration,
    event: inferEvent(narration, error),
    stack: state.stack.map(cloneFrame),
    heap: state.heap.map(cloneHeapObject),
    output: [...state.output],
    error,
  }
}

function push(state: State, snapshot: Snapshot) {
  state.snapshots.push(snapshot)
}

const BUILTINS = new Set(['print', 'len', 'int', 'str', 'float', 'range'])
const MAX_CALL_DEPTH = 200

// The active frame is the topmost non-retired frame. Retired frames stay in
// the stack for visualization but aren't the "current" execution context.
function currentFrame(state: State): Frame {
  for (let i = state.stack.length - 1; i >= 0; i--) {
    if (!state.stack[i].retired) return state.stack[i]
  }
  throw new Error('invariant: no active frame')
}

function globalsFrame(state: State): Frame {
  return state.stack[0]
}

function resolveName(state: State, name: string, line: number): Value {
  // Literal keywords that read as names.
  if (name === 'None') return { kind: 'none' }

  const cur = currentFrame(state)
  const local = lookupBinding(cur, name)
  if (local !== undefined) return local
  if (cur !== globalsFrame(state)) {
    const g = lookupBinding(globalsFrame(state), name)
    if (g !== undefined) return g
  }
  if (BUILTINS.has(name)) {
    // Represent built-ins as a special marker so the call logic can detect them.
    return { kind: 'str', v: `__builtin_${name}` } as Value
  }
  throw new RuntimeErrorSignal(`NameError on line ${line}: name '${name}' is not defined`, line)
}

// Python-like truthiness. v1 truthiness rules: None/False/0/""/0.0 → false.
function truthy(v: Value): boolean {
  if (v.kind === 'none') return false
  if (v.kind === 'bool') return v.v
  if (v.kind === 'int' || v.kind === 'float') return v.v !== 0
  if (v.kind === 'str') return v.v.length > 0
  return true // refs are always truthy
}

function lookupAttr(inst: HeapInstance, attr: string): Value | undefined {
  for (let i = inst.attrs.length - 1; i >= 0; i--) {
    const b = inst.attrs[i]
    if (!b.retired && b.name === attr) return b.value
  }
  return undefined
}

function setAttr(inst: HeapInstance, attr: string, value: Value) {
  for (const b of inst.attrs) {
    if (!b.retired && b.name === attr) b.retired = true
  }
  inst.attrs.push({ name: attr, value, retired: false })
}

function valueToDisplay(v: Value, state: State): string {
  if (v.kind === 'int') return String(v.v)
  if (v.kind === 'float') return Number.isInteger(v.v) ? `${v.v}.0` : String(v.v)
  if (v.kind === 'str') return v.v
  if (v.kind === 'bool') return v.v ? 'True' : 'False'
  if (v.kind === 'none') return 'None'
  if (v.kind === 'ref') {
    const obj = state.heap.find((h) => h.id === v.id)
    if (!obj) return `ID:${v.id}`
    if (obj.kind === 'instance') return `ID:${v.id} (${obj.className})`
    if (obj.kind === 'list') return `ID:${v.id} (list)`
    if (obj.kind === 'dict') return `ID:${v.id} (dict)`
    return `ID:${v.id} (${obj.name})`
  }
  return '?'
}

// Python-style list repr. Used by print(list) and f-string interpolation of
// lists. Strings are quoted, other values use valueToDisplay.
function listRepr(lst: HeapList, state: State): string {
  const len = listLength(lst)
  const items: string[] = []
  for (let i = 0; i < len; i++) {
    const v = listGet(lst, i)
    if (v === undefined) { items.push('?'); continue }
    if (v.kind === 'str') items.push(`'${v.v}'`)
    else items.push(valueToDisplay(v, state))
  }
  return '[' + items.join(', ') + ']'
}

// Python-style dict repr, preserving insertion order.
function dictRepr(d: HeapDict, state: State): string {
  const keys = dictKeys(d)
  const parts: string[] = []
  for (const k of keys) {
    const v = dictGet(d, k)!
    const kStr = k.kind === 'str' ? `'${k.v}'` : valueToDisplay(k, state)
    const vStr = v.kind === 'str' ? `'${v.v}'` : valueToDisplay(v, state)
    parts.push(`${kStr}: ${vStr}`)
  }
  return '{' + parts.join(', ') + '}'
}

function evalExpr(state: State, expr: Expr): Value {
  switch (expr.kind) {
    case 'num':
      return expr.isFloat ? { kind: 'float', v: expr.v } : { kind: 'int', v: expr.v }
    case 'str':
      return { kind: 'str', v: expr.v }
    case 'bool':
      return { kind: 'bool', v: expr.v }
    case 'fstr': {
      let out = ''
      for (const p of expr.parts) {
        if (p.kind === 'lit') out += p.v
        else out += toStr(state, evalExpr(state, p.expr), expr.line)
      }
      return { kind: 'str', v: out }
    }
    case 'cmp': {
      const l = evalExpr(state, expr.left)
      const r = evalExpr(state, expr.right)
      if (expr.op === 'in' || expr.op === 'not in') {
        const inside = containsValue(state, r, l, expr.line)
        return { kind: 'bool', v: expr.op === 'in' ? inside : !inside }
      }
      return { kind: 'bool', v: compareValues(l, r, expr.op, expr.line) }
    }
    case 'boolOp': {
      const l = evalExpr(state, expr.left)
      // Python short-circuit: returns the last-evaluated value, not a bool.
      // For simplicity in v1 we return a bool because that matches student
      // intuition in if-conditions.
      if (expr.op === 'and') {
        if (!truthy(l)) return { kind: 'bool', v: false }
        return { kind: 'bool', v: truthy(evalExpr(state, expr.right)) }
      } else {
        if (truthy(l)) return { kind: 'bool', v: true }
        return { kind: 'bool', v: truthy(evalExpr(state, expr.right)) }
      }
    }
    case 'not': {
      const v = evalExpr(state, expr.operand)
      return { kind: 'bool', v: !truthy(v) }
    }
    case 'attr': {
      const target = evalExpr(state, expr.target)
      if (target.kind !== 'ref') {
        throw new RuntimeErrorSignal(
          `AttributeError on line ${expr.line}: cannot read '.${expr.name}' on non-object`,
          expr.line,
        )
      }
      const obj = state.heap.find((h) => h.id === target.id)
      if (!obj || obj.kind !== 'instance') {
        throw new RuntimeErrorSignal(
          `AttributeError on line ${expr.line}: '${expr.name}' on non-instance`,
          expr.line,
        )
      }
      const v = lookupAttr(obj, expr.name)
      if (v === undefined) {
        throw new RuntimeErrorSignal(
          `AttributeError on line ${expr.line}: '${obj.className}' object has no attribute '${expr.name}'`,
          expr.line,
        )
      }
      return v
    }
    case 'name':
      return resolveName(state, expr.name, expr.line)
    case 'unop': {
      const v = evalExpr(state, expr.operand)
      if (v.kind !== 'int' && v.kind !== 'float') {
        throw new RuntimeErrorSignal(
          `TypeError on line ${expr.line}: unary ${expr.op} on ${v.kind}`,
          expr.line,
        )
      }
      const r = expr.op === '-' ? -v.v : v.v
      return v.kind === 'int' ? { kind: 'int', v: r } : { kind: 'float', v: r }
    }
    case 'binop':
      return evalBinop(state, expr)
    case 'call':
      return evalCall(state, expr)
    case 'index': {
      const target = evalExpr(state, expr.target)
      const idx = evalExpr(state, expr.index)
      // String indexing (v0) — idx must be int.
      if (target.kind === 'str') {
        if (idx.kind !== 'int') {
          throw new RuntimeErrorSignal(
            `TypeError on line ${expr.line}: string index must be int`,
            expr.line,
          )
        }
        const i = idx.v < 0 ? target.v.length + idx.v : idx.v
        if (i < 0 || i >= target.v.length) {
          throw new RuntimeErrorSignal(
            `IndexError on line ${expr.line}: string index ${idx.v} out of range`,
            expr.line,
          )
        }
        return { kind: 'str', v: target.v[i] }
      }
      if (target.kind === 'ref') {
        const obj = state.heap.find((h) => h.id === target.id)
        // List indexing (v2).
        if (obj && obj.kind === 'list') {
          if (idx.kind !== 'int') {
            throw new RuntimeErrorSignal(
              `TypeError on line ${expr.line}: list index must be int`,
              expr.line,
            )
          }
          const len = listLength(obj)
          const i = idx.v < 0 ? len + idx.v : idx.v
          if (i < 0 || i >= len) {
            throw new RuntimeErrorSignal(
              `IndexError on line ${expr.line}: list index ${idx.v} out of range (len=${len})`,
              expr.line,
            )
          }
          const v = listGet(obj, i)
          if (v === undefined) {
            throw new RuntimeErrorSignal(
              `IndexError on line ${expr.line}: list slot ${i} missing`,
              expr.line,
            )
          }
          return v
        }
        // Dict indexing (v3). Keys can be any hashable value.
        if (obj && obj.kind === 'dict') {
          const v = dictGet(obj, idx)
          if (v === undefined) {
            throw new RuntimeErrorSignal(
              `KeyError on line ${expr.line}: ${valueToDisplay(idx, state)}`,
              expr.line,
            )
          }
          return v
        }
      }
      throw new RuntimeErrorSignal(
        `TypeError on line ${expr.line}: cannot index ${target.kind}`,
        expr.line,
      )
    }
    case 'ternary': {
      const cond = evalExpr(state, expr.condition)
      return truthy(cond) ? evalExpr(state, expr.consequent) : evalExpr(state, expr.alternative)
    }
    case 'slice': {
      const target = evalExpr(state, expr.target)
      const rawStart = expr.start ? evalExpr(state, expr.start) : null
      const rawStop = expr.stop ? evalExpr(state, expr.stop) : null
      const pyIdx = (v: Value | null, len: number, defaultV: number): number => {
        if (v === null) return defaultV
        if (v.kind !== 'int') throw new RuntimeErrorSignal(`TypeError on line ${expr.line}: slice indices must be int`, expr.line)
        let i = v.v
        if (i < 0) i += len
        if (i < 0) i = 0
        if (i > len) i = len
        return i
      }
      if (target.kind === 'str') {
        const start = pyIdx(rawStart, target.v.length, 0)
        const stop = pyIdx(rawStop, target.v.length, target.v.length)
        return { kind: 'str', v: target.v.slice(start, stop) }
      }
      if (target.kind === 'ref') {
        const obj = state.heap.find((h) => h.id === target.id)
        if (obj && obj.kind === 'list') {
          const len = listLength(obj)
          const start = pyIdx(rawStart, len, 0)
          const stop = pyIdx(rawStop, len, len)
          const id = state.nextHeapId++
          const out: HeapList = { id, kind: 'list', elementType: obj.elementType, slots: [] }
          for (let i = start; i < stop; i++) {
            const v = listGet(obj, i)
            if (v !== undefined) listAppend(out, cloneValue(v))
          }
          state.heap.push(out)
          return { kind: 'ref', id }
        }
      }
      throw new RuntimeErrorSignal(`TypeError on line ${expr.line}: cannot slice ${target.kind}`, expr.line)
    }
    case 'listLit': {
      const id = state.nextHeapId++
      const lst: HeapList = {
        id,
        kind: 'list',
        elementType: 'Any',
        slots: [],
      }
      state.heap.push(lst)
      for (const el of expr.elements) {
        const v = evalExpr(state, el)
        listAppend(lst, v)
      }
      push(
        state,
        snap(
          state,
          expr.line,
          `Created list ID:${id} with ${expr.elements.length} initial element(s).`,
        ),
      )
      return { kind: 'ref', id }
    }
    case 'dictLit': {
      const id = state.nextHeapId++
      const d: HeapDict = { id, kind: 'dict', entries: [] }
      state.heap.push(d)
      for (const entry of expr.entries) {
        const k = evalExpr(state, entry.key)
        const v = evalExpr(state, entry.value)
        dictSet(d, k, v)
      }
      push(
        state,
        snap(
          state,
          expr.line,
          `Created dict ID:${id} with ${expr.entries.length} initial entry(ies).`,
        ),
      )
      return { kind: 'ref', id }
    }
  }
}

// Python-style `x in y`: list → element equality; dict → key presence; str → substring.
function containsValue(state: State, container: Value, needle: Value, line: number): boolean {
  if (container.kind === 'str') {
    if (needle.kind !== 'str') {
      throw new RuntimeErrorSignal(`TypeError on line ${line}: 'in <str>' needs string needle`, line)
    }
    return container.v.includes(needle.v)
  }
  if (container.kind === 'ref') {
    const obj = state.heap.find((h) => h.id === container.id)
    if (obj && obj.kind === 'list') {
      const len = listLength(obj)
      for (let i = 0; i < len; i++) {
        const v = listGet(obj, i)
        if (v !== undefined && valuesEqual(v, needle)) return true
      }
      return false
    }
    if (obj && obj.kind === 'dict') {
      return dictHas(obj, needle)
    }
  }
  throw new RuntimeErrorSignal(`TypeError on line ${line}: 'in' not supported for ${container.kind}`, line)
}

function valuesEqual(a: Value, b: Value): boolean {
  if (a.kind !== b.kind) {
    // int/float cross-equality
    if ((a.kind === 'int' || a.kind === 'float') && (b.kind === 'int' || b.kind === 'float')) {
      return a.v === b.v
    }
    return false
  }
  if (a.kind === 'none') return true
  if (a.kind === 'ref' && b.kind === 'ref') return a.id === b.id
  return (a as { v: unknown }).v === (b as { v: unknown }).v
}

function compareValues(l: Value, r: Value, op: string, line: number): boolean {
  // Normalize booleans to 0/1 for numeric comparisons so `True == 1` behaves
  // the way Python does.
  const toNum = (v: Value): number | null => {
    if (v.kind === 'int' || v.kind === 'float') return v.v
    if (v.kind === 'bool') return v.v ? 1 : 0
    return null
  }
  if (l.kind === 'none' || r.kind === 'none') {
    // Only == / != make sense; both must be none for equality.
    if (op === '==') return l.kind === 'none' && r.kind === 'none'
    if (op === '!=') return !(l.kind === 'none' && r.kind === 'none')
    throw new RuntimeErrorSignal(`TypeError on line ${line}: cannot ${op} with None`, line)
  }
  if (l.kind === 'str' && r.kind === 'str') {
    switch (op) {
      case '==': return l.v === r.v
      case '!=': return l.v !== r.v
      case '<': return l.v < r.v
      case '>': return l.v > r.v
      case '<=': return l.v <= r.v
      case '>=': return l.v >= r.v
    }
  }
  if (l.kind === 'ref' && r.kind === 'ref') {
    if (op === '==') return l.id === r.id
    if (op === '!=') return l.id !== r.id
    throw new RuntimeErrorSignal(`TypeError on line ${line}: cannot ${op} objects`, line)
  }
  const ln = toNum(l)
  const rn = toNum(r)
  if (ln === null || rn === null) {
    throw new RuntimeErrorSignal(
      `TypeError on line ${line}: cannot ${op} ${l.kind} and ${r.kind}`,
      line,
    )
  }
  switch (op) {
    case '==': return ln === rn
    case '!=': return ln !== rn
    case '<': return ln < rn
    case '>': return ln > rn
    case '<=': return ln <= rn
    case '>=': return ln >= rn
  }
  throw new RuntimeErrorSignal(`unknown comparison '${op}'`, line)
}

function evalBinop(state: State, expr: Expr & { kind: 'binop' }): Value {
  const l = evalExpr(state, expr.left)
  const r = evalExpr(state, expr.right)

  // Instance + X: dispatch to the class's __add__ method (Python magic method).
  if (expr.op === '+' && l.kind === 'ref') {
    const obj = state.heap.find((h) => h.id === l.id)
    if (obj && obj.kind === 'instance') {
      const cls = state.classDefs.get(obj.className)
      const add = cls?.methods.find((m) => m.name === '__add__')
      if (cls && add) {
        return callUserFunction(
          state,
          add,
          [{ name: null, value: r }],
          expr.line,
          l,
          `${cls.name}#__add__`,
        )
      }
    }
  }

  // String concatenation.
  if (expr.op === '+' && l.kind === 'str' && r.kind === 'str') {
    return { kind: 'str', v: l.v + r.v }
  }
  // String repetition: "yo" * 2 or 2 * "yo" → "yoyo"
  if (expr.op === '*' && l.kind === 'str' && r.kind === 'int') {
    return { kind: 'str', v: l.v.repeat(Math.max(0, r.v)) }
  }
  if (expr.op === '*' && l.kind === 'int' && r.kind === 'str') {
    return { kind: 'str', v: r.v.repeat(Math.max(0, l.v)) }
  }
  // List repetition: `[0] * 3` → new list `[0, 0, 0]`. A new heap object
  // is created so the repeated elements are independent of the source.
  if (expr.op === '*' && l.kind === 'ref' && r.kind === 'int') {
    const obj = state.heap.find((h) => h.id === l.id)
    if (obj && obj.kind === 'list') return repeatList(state, obj, r.v)
  }
  if (expr.op === '*' && l.kind === 'int' && r.kind === 'ref') {
    const obj = state.heap.find((h) => h.id === r.id)
    if (obj && obj.kind === 'list') return repeatList(state, obj, l.v)
  }
  if (l.kind !== 'int' && l.kind !== 'float') {
    throw new RuntimeErrorSignal(`TypeError on line ${expr.line}: left of '${expr.op}' is ${l.kind}`, expr.line)
  }
  if (r.kind !== 'int' && r.kind !== 'float') {
    throw new RuntimeErrorSignal(`TypeError on line ${expr.line}: right of '${expr.op}' is ${r.kind}`, expr.line)
  }
  const lv = l.v, rv = r.v
  let result: number
  switch (expr.op) {
    case '+': result = lv + rv; break
    case '-': result = lv - rv; break
    case '*': result = lv * rv; break
    case '/': {
      if (rv === 0) throw new RuntimeErrorSignal(`ZeroDivisionError on line ${expr.line}`, expr.line)
      // '/' always yields float in Python 3.
      return { kind: 'float', v: lv / rv }
    }
    case '//': {
      if (rv === 0) throw new RuntimeErrorSignal(`ZeroDivisionError on line ${expr.line}`, expr.line)
      result = Math.floor(lv / rv)
      break
    }
    case '%': {
      if (rv === 0) throw new RuntimeErrorSignal(`ZeroDivisionError on line ${expr.line}`, expr.line)
      result = lv - Math.floor(lv / rv) * rv
      break
    }
    case '**': result = Math.pow(lv, rv); break
  }
  // If either operand is float, result is float.
  if (l.kind === 'float' || r.kind === 'float') return { kind: 'float', v: result }
  return { kind: 'int', v: result }
}

function evalCall(state: State, expr: CallExpr): Value {
  // 1) Method call: `obj.method(args)` → self = obj, look up method on obj's class.
  if (expr.methodOf) {
    const selfVal = evalExpr(state, expr.methodOf)
    if (selfVal.kind !== 'ref') {
      throw new RuntimeErrorSignal(
        `TypeError on line ${expr.line}: '.${expr.callee}' on non-object`,
        expr.line,
      )
    }
    const obj = state.heap.find((h) => h.id === selfVal.id)
    // List methods — v2/v3 supports .append(value), .pop(index?).
    if (obj && obj.kind === 'list') {
      if (expr.callee === 'append') {
        if (expr.args.length !== 1) {
          throw new RuntimeErrorSignal(
            `Function Call Error on Line ${expr.line}: list.append takes exactly 1 arg`,
            expr.line,
          )
        }
        const v = evalExpr(state, expr.args[0].value)
        listAppend(obj, v)
        push(
          state,
          snap(
            state,
            expr.line,
            `Appended ${valueToDisplay(v, state)} to list ID:${obj.id} (now length ${listLength(obj)}).`,
          ),
        )
        return { kind: 'none' }
      }
      if (expr.callee === 'pop') {
        const len = listLength(obj)
        let idx = len - 1
        if (expr.args.length === 1) {
          const v = evalExpr(state, expr.args[0].value)
          if (v.kind !== 'int') throw new RuntimeErrorSignal(`list.pop needs int`, expr.line)
          idx = v.v < 0 ? len + v.v : v.v
        }
        if (idx < 0 || idx >= len) {
          throw new RuntimeErrorSignal(`IndexError on line ${expr.line}: pop index ${idx} out of range`, expr.line)
        }
        const popped = listPop(obj, idx)
        push(
          state,
          snap(
            state,
            expr.line,
            `list ID:${obj.id}.pop(${idx}) removed ${valueToDisplay(popped ?? { kind: 'none' }, state)} (subsequent indexes shifted; old slots struck through).`,
          ),
        )
        return popped ?? { kind: 'none' }
      }
      throw new RuntimeErrorSignal(
        `AttributeError on line ${expr.line}: 'list' has no method '${expr.callee}'`,
        expr.line,
      )
    }
    if (!obj || obj.kind !== 'instance') {
      throw new RuntimeErrorSignal(
        `AttributeError on line ${expr.line}: '.${expr.callee}' on non-instance`,
        expr.line,
      )
    }
    const cls = state.classDefs.get(obj.className)
    if (!cls) {
      throw new RuntimeErrorSignal(
        `NameError on line ${expr.line}: class '${obj.className}' not defined`,
        expr.line,
      )
    }
    const method = cls.methods.find((m) => m.name === expr.callee)
    if (!method) {
      throw new RuntimeErrorSignal(
        `AttributeError on line ${expr.line}: '${obj.className}' has no method '${expr.callee}'`,
        expr.line,
      )
    }
    const argValues = expr.args.map((a) => ({ name: a.name, value: evalExpr(state, a.value) }))
    return callUserFunction(state, method, argValues, expr.line, selfVal, `${obj.className}#${expr.callee}`)
  }

  // Evaluate args left-to-right.
  const argValues = expr.args.map((a) => ({ name: a.name, value: evalExpr(state, a.value) }))

  // Built-ins: no stack frame created.
  if (BUILTINS.has(expr.callee)) {
    return applyBuiltin(state, expr, argValues)
  }

  // Resolve the name in current/global frame.
  const ref = resolveName(state, expr.callee, expr.line)
  if (ref.kind !== 'ref') {
    throw new RuntimeErrorSignal(
      `TypeError on line ${expr.line}: '${expr.callee}' is not callable`,
      expr.line,
    )
  }

  // 2) Class instantiation: callee is a class name.
  const cls = state.classDefs.get(expr.callee)
  if (cls) {
    return instantiateClass(state, cls, argValues, expr.line)
  }

  // 3) Regular user function call.
  const fn = state.funcDefs.get(expr.callee)
  if (!fn) {
    throw new RuntimeErrorSignal(
      `NameError on line ${expr.line}: '${expr.callee}' not callable`,
      expr.line,
    )
  }
  return callUserFunction(state, fn, argValues, expr.line, null, expr.callee)
}

// Create an instance on the heap, invoke __init__ (if any), return the ref.
function instantiateClass(
  state: State,
  cls: ClassDef,
  argValues: { name: string | null; value: Value }[],
  line: number,
): Value {
  const id = state.nextHeapId++
  const instance: HeapInstance = {
    id,
    kind: 'instance',
    className: cls.name,
    attrs: [],
  }
  state.heap.push(instance)
  const selfRef: Value = { kind: 'ref', id }
  push(
    state,
    snap(
      state,
      line,
      `Instantiated ${cls.name}. New heap instance ID:${id} created (empty attrs).`,
    ),
  )
  const init = cls.methods.find((m) => m.name === '__init__')
  if (init) {
    callUserFunction(state, init, argValues, line, selfRef, `${cls.name}#__init__`)
  } else if (argValues.length > 0) {
    throw new RuntimeErrorSignal(
      `Function Call Error on Line ${line}: ${cls.name}() takes no arguments (no __init__ defined)`,
      line,
    )
  }
  return selfRef
}

// Push a frame, bind params, run the body, retire the frame, return RV.
// selfValue is injected as the first parameter when present (method calls).
function callUserFunction(
  state: State,
  fn: FunctionDef,
  argValues: { name: string | null; value: Value }[],
  callLine: number,
  selfValue: Value | null,
  displayName: string,
): Value {
  const activeDepth = state.stack.reduce((n, f) => n + (f.retired ? 0 : 1), 0)
  if (activeDepth >= MAX_CALL_DEPTH) {
    throw new RuntimeErrorSignal(
      `RecursionError on line ${callLine}: maximum recursion depth exceeded (${MAX_CALL_DEPTH})`,
      callLine,
    )
  }
  // When selfValue is provided, the method's first declared param is `self`
  // and it is filled from selfValue rather than argValues.
  const params = fn.params
  let paramsToFill = params
  const preBindings: Binding[] = []
  if (selfValue) {
    if (params.length === 0 || params[0].name !== 'self') {
      throw new RuntimeErrorSignal(
        `SyntaxError on line ${callLine}: method '${fn.name}' must declare 'self' as its first parameter`,
        callLine,
      )
    }
    preBindings.push({ name: 'self', value: selfValue, retired: false })
    paramsToFill = params.slice(1)
  }

  if (argValues.length !== paramsToFill.length) {
    throw new RuntimeErrorSignal(
      `Function Call Error on Line ${callLine}: ${displayName} expects ${paramsToFill.length} arg(s), got ${argValues.length}`,
      callLine,
    )
  }
  const paramValues: Record<string, Value> = {}
  const used = new Set<string>()
  for (let i = 0; i < argValues.length; i++) {
    const { name, value } = argValues[i]
    if (name !== null) {
      const p = paramsToFill.find((p) => p.name === name)
      if (!p) {
        throw new RuntimeErrorSignal(
          `Function Call Error on Line ${callLine}: unknown keyword '${name}' for ${displayName}`,
          callLine,
        )
      }
      if (used.has(name)) {
        throw new RuntimeErrorSignal(
          `Function Call Error on Line ${callLine}: duplicate keyword '${name}'`,
          callLine,
        )
      }
      used.add(name)
      paramValues[name] = value
    } else {
      const p = paramsToFill[i]
      if (!p || used.has(p.name)) {
        throw new RuntimeErrorSignal(
          `Function Call Error on Line ${callLine}: too many positional args for ${displayName}`,
          callLine,
        )
      }
      used.add(p.name)
      paramValues[p.name] = value
    }
  }
  for (const p of paramsToFill) {
    if (!(p.name in paramValues)) {
      throw new RuntimeErrorSignal(
        `Function Call Error on Line ${callLine}: missing argument '${p.name}' for ${displayName}`,
        callLine,
      )
    }
  }

  const bindings: Binding[] = [
    ...preBindings,
    ...paramsToFill.map((p) => ({ name: p.name, value: paramValues[p.name], retired: false })),
  ]

  const newFrame: Frame = {
    name: displayName,
    returnAddress: callLine,
    returnValue: null,
    bindings,
    retired: false,
  }
  state.stack.push(newFrame)
  const argsList = paramsToFill
    .map((p) => `${p.name}=${valueToDisplay(paramValues[p.name], state)}`)
    .join(', ')
  const selfDesc = selfValue ? `self=${valueToDisplay(selfValue, state)}${argsList ? ', ' : ''}` : ''
  push(
    state,
    snap(
      state,
      fn.lineStart,
      `Call ${displayName}(${selfDesc}${argsList}). New frame pushed; jumping to line ${fn.lineStart}.`,
    ),
  )

  let rv: Value = { kind: 'none' }
  try {
    for (const stmt of fn.body) execStmt(state, stmt)
  } catch (e) {
    if (e instanceof ReturnSignal) rv = e.value
    else throw e
  }

  newFrame.returnValue = rv
  newFrame.retired = true
  push(
    state,
    snap(
      state,
      newFrame.returnAddress ?? fn.lineEnd,
      `Return from ${displayName} with RV = ${valueToDisplay(rv, state)}. Frame retained (dimmed, dashed border) as a historical record. Jumping back to line ${newFrame.returnAddress}.`,
    ),
  )
  return rv
}

// Convert any Value into a displayable string, invoking __str__ on instances
// when the class defines one. This mirrors Python's str(obj) behavior and is
// what print, str(), and f-string interpolation all route through.
function toStr(state: State, v: Value, callLine: number): string {
  if (v.kind === 'ref') {
    const obj = state.heap.find((h) => h.id === v.id)
    if (obj && obj.kind === 'list') return listRepr(obj, state)
    if (obj && obj.kind === 'dict') return dictRepr(obj, state)
    if (obj && obj.kind === 'instance') {
      const cls = state.classDefs.get(obj.className)
      const dunder = cls?.methods.find((m) => m.name === '__str__')
      if (cls && dunder) {
        const result = callUserFunction(state, dunder, [], callLine, v, `${cls.name}#__str__`)
        if (result.kind === 'str') return result.v
        return valueToDisplay(result, state)
      }
    }
  }
  return valueToDisplay(v, state)
}

function applyBuiltin(
  state: State,
  expr: CallExpr,
  args: { name: string | null; value: Value }[],
): Value {
  const name = expr.callee
  const values = args.map((a) => a.value)
  switch (name) {
    case 'print': {
      const line = values.map((v) => toStr(state, v, expr.line)).join(' ')
      state.output.push(line)
      push(state, snap(state, expr.line, `Printed '${line}' to Output.`))
      return { kind: 'none' }
    }
    case 'len': {
      if (values.length !== 1) {
        throw new RuntimeErrorSignal(
          `Function Call Error on Line ${expr.line}: len() expects one argument`,
          expr.line,
        )
      }
      const arg = values[0]
      if (arg.kind === 'str') return { kind: 'int', v: arg.v.length }
      if (arg.kind === 'ref') {
        const obj = state.heap.find((h) => h.id === arg.id)
        if (obj && obj.kind === 'list') return { kind: 'int', v: listLength(obj) }
        if (obj && obj.kind === 'dict') return { kind: 'int', v: dictKeys(obj).length }
      }
      throw new RuntimeErrorSignal(
        `Function Call Error on Line ${expr.line}: len() supports string, list, or dict`,
        expr.line,
      )
    }
    case 'int': {
      if (values.length !== 1) throw new RuntimeErrorSignal(`int() takes 1 arg`, expr.line)
      const v = values[0]
      if (v.kind === 'int') return v
      if (v.kind === 'float') return { kind: 'int', v: Math.trunc(v.v) }
      if (v.kind === 'str') {
        const n = Number(v.v)
        if (Number.isNaN(n)) throw new RuntimeErrorSignal(`ValueError: invalid int: '${v.v}'`, expr.line)
        return { kind: 'int', v: Math.trunc(n) }
      }
      throw new RuntimeErrorSignal(`int() on unsupported type`, expr.line)
    }
    case 'float': {
      if (values.length !== 1) throw new RuntimeErrorSignal(`float() takes 1 arg`, expr.line)
      const v = values[0]
      if (v.kind === 'int' || v.kind === 'float') return { kind: 'float', v: v.v }
      if (v.kind === 'str') {
        const n = Number(v.v)
        if (Number.isNaN(n)) throw new RuntimeErrorSignal(`ValueError: invalid float: '${v.v}'`, expr.line)
        return { kind: 'float', v: n }
      }
      throw new RuntimeErrorSignal(`float() on unsupported type`, expr.line)
    }
    case 'str': {
      if (values.length !== 1) throw new RuntimeErrorSignal(`str() takes 1 arg`, expr.line)
      return { kind: 'str', v: toStr(state, values[0], expr.line) }
    }
    case 'range': {
      // range(stop), range(start, stop), range(start, stop, step)
      let start = 0, stop = 0, step = 1
      if (values.length === 1) {
        if (values[0].kind !== 'int') throw new RuntimeErrorSignal(`range() needs int`, expr.line)
        stop = values[0].v
      } else if (values.length === 2) {
        if (values[0].kind !== 'int' || values[1].kind !== 'int') throw new RuntimeErrorSignal(`range() needs ints`, expr.line)
        start = values[0].v; stop = values[1].v
      } else if (values.length === 3) {
        if (values[0].kind !== 'int' || values[1].kind !== 'int' || values[2].kind !== 'int') throw new RuntimeErrorSignal(`range() needs ints`, expr.line)
        start = values[0].v; stop = values[1].v; step = values[2].v
        if (step === 0) throw new RuntimeErrorSignal(`range() step must not be 0`, expr.line)
      } else {
        throw new RuntimeErrorSignal(`range() takes 1-3 args`, expr.line)
      }
      const id = state.nextHeapId++
      const lst: HeapList = { id, kind: 'list', elementType: 'int', slots: [] }
      state.heap.push(lst)
      let i = start
      const cond = (x: number) => (step > 0 ? x < stop : x > stop)
      while (cond(i)) {
        listAppend(lst, { kind: 'int', v: i })
        i += step
      }
      return { kind: 'ref', id }
    }
  }
  throw new RuntimeErrorSignal(`unknown built-in '${name}'`, expr.line)
}

function execStmt(state: State, stmt: Stmt) {
  switch (stmt.kind) {
    case 'funcDef':
      addFuncDef(state, stmt)
      return
    case 'return': {
      const v = stmt.expr ? evalExpr(state, stmt.expr) : ({ kind: 'none' } as Value)
      throw new ReturnSignal(v)
    }
    case 'assert': {
      const cond = evalExpr(state, stmt.condition)
      if (!truthy(cond)) {
        const detail = stmt.message ? `: ${toStr(state, evalExpr(state, stmt.message), stmt.line)}` : ''
        throw new RuntimeErrorSignal(`AssertionError on line ${stmt.line}${detail}`, stmt.line)
      }
      push(state, snap(state, stmt.line, `Assertion passed on line ${stmt.line}.`))
      return
    }
    case 'exprStmt': {
      evalExpr(state, stmt.expr)
      return
    }
    case 'assign': {
      const v = evalExpr(state, stmt.value)
      const frame = currentFrame(state)
      // setBinding retires any existing active binding with this name and
      // pushes a new one — exactly the v0 rule for reassignment.
      setBinding(frame, stmt.target, v)
      const isRebind = frame.bindings.some(
        (b) => b.retired && b.name === stmt.target,
      )
      const verb = stmt.typeAnnotation !== null
        ? `Declared ${stmt.target}: ${stmt.typeAnnotation}`
        : isRebind
          ? `Reassigned ${stmt.target} (old value struck through)`
          : `Assigned ${stmt.target}`
      push(state, snap(state, stmt.line, `${verb} = ${valueToDisplay(v, state)}.`))
      return
    }
    case 'attrAssign': {
      const targetVal = evalExpr(state, stmt.target)
      if (targetVal.kind !== 'ref') {
        throw new RuntimeErrorSignal(
          `TypeError on line ${stmt.line}: cannot assign attribute on non-object`,
          stmt.line,
        )
      }
      const obj = state.heap.find((h) => h.id === targetVal.id)
      if (!obj || obj.kind !== 'instance') {
        throw new RuntimeErrorSignal(
          `AttributeError on line ${stmt.line}: assignment on non-instance`,
          stmt.line,
        )
      }
      const v = evalExpr(state, stmt.value)
      const hadPrior = obj.attrs.some((b) => !b.retired && b.name === stmt.attr)
      setAttr(obj, stmt.attr, v)
      const verb = hadPrior ? 'Reassigned' : 'Set'
      push(
        state,
        snap(
          state,
          stmt.line,
          `${verb} ${obj.className} ID:${obj.id}.${stmt.attr} = ${valueToDisplay(v, state)}${hadPrior ? ' (old value struck through)' : ''}.`,
        ),
      )
      return
    }
    case 'if': {
      for (const br of stmt.branches) {
        const cond = evalExpr(state, br.condition)
        if (truthy(cond)) {
          push(state, snap(state, stmt.line, `Condition true — entering if/elif branch on line ${stmt.line}.`))
          for (const s of br.body) execStmt(state, s)
          return
        }
      }
      if (stmt.elseBody) {
        push(state, snap(state, stmt.line, `All conditions false — entering else branch on line ${stmt.line}.`))
        for (const s of stmt.elseBody) execStmt(state, s)
      } else {
        push(state, snap(state, stmt.line, `All conditions false — skipping if on line ${stmt.line}.`))
      }
      return
    }
    case 'while': {
      const MAX_ITERS = 10000
      let iter = 0
      while (iter++ < MAX_ITERS) {
        const cond = evalExpr(state, stmt.condition)
        if (!truthy(cond)) {
          push(state, snap(state, stmt.line, `while condition false — exiting loop on line ${stmt.line}.`))
          return
        }
        push(state, snap(state, stmt.line, `while condition true — iteration ${iter} enters body.`))
        for (const s of stmt.body) execStmt(state, s)
      }
      throw new RuntimeErrorSignal(
        `RuntimeError on line ${stmt.line}: while loop exceeded ${MAX_ITERS} iterations (suspected infinite loop)`,
        stmt.line,
      )
    }
    case 'for': {
      const iterVal = evalExpr(state, stmt.iter)
      let items: Value[] = []
      if (iterVal.kind === 'ref') {
        const obj = state.heap.find((h) => h.id === iterVal.id)
        if (obj && obj.kind === 'list') {
          const len = listLength(obj)
          for (let i = 0; i < len; i++) {
            const v = listGet(obj, i)
            if (v !== undefined) items.push(v)
          }
        } else if (obj && obj.kind === 'dict') {
          // Iterating a dict yields its keys (Python convention).
          items = dictKeys(obj)
        } else {
          throw new RuntimeErrorSignal(
            `TypeError on line ${stmt.line}: cannot iterate this object`,
            stmt.line,
          )
        }
      } else if (iterVal.kind === 'str') {
        for (const ch of iterVal.v) items.push({ kind: 'str', v: ch })
      } else {
        throw new RuntimeErrorSignal(
          `TypeError on line ${stmt.line}: cannot iterate ${iterVal.kind}`,
          stmt.line,
        )
      }
      let loopIter = 0
      for (const item of items) {
        loopIter++
        const frame = currentFrame(state)
        setBinding(frame, stmt.target, item)
        push(
          state,
          snap(
            state,
            stmt.line,
            `for loop iteration ${loopIter}: ${stmt.target} = ${valueToDisplay(item, state)}.`,
          ),
        )
        for (const s of stmt.body) execStmt(state, s)
      }
      push(state, snap(state, stmt.line, `for loop finished (${loopIter} iteration${loopIter === 1 ? '' : 's'}).`))
      return
    }
    case 'indexAssign': {
      const targetVal = evalExpr(state, stmt.target)
      if (targetVal.kind !== 'ref') {
        throw new RuntimeErrorSignal(
          `TypeError on line ${stmt.line}: cannot index-assign on non-object`,
          stmt.line,
        )
      }
      const obj = state.heap.find((h) => h.id === targetVal.id)
      const idxVal = evalExpr(state, stmt.index)
      const newVal = evalExpr(state, stmt.value)
      if (obj && obj.kind === 'list') {
        if (idxVal.kind !== 'int') {
          throw new RuntimeErrorSignal(
            `TypeError on line ${stmt.line}: list index must be int`,
            stmt.line,
          )
        }
        const len = listLength(obj)
        const i = idxVal.v < 0 ? len + idxVal.v : idxVal.v
        if (i < 0 || i >= len) {
          throw new RuntimeErrorSignal(
            `IndexError on line ${stmt.line}: list index ${idxVal.v} out of range (len=${len})`,
            stmt.line,
          )
        }
        listSet(obj, i, newVal)
        push(
          state,
          snap(
            state,
            stmt.line,
            `Reassigned list ID:${obj.id}[${i}] = ${valueToDisplay(newVal, state)} (old value struck through).`,
          ),
        )
        return
      }
      if (obj && obj.kind === 'dict') {
        const had = dictHas(obj, idxVal)
        dictSet(obj, idxVal, newVal)
        push(
          state,
          snap(
            state,
            stmt.line,
            `${had ? 'Reassigned' : 'Set'} dict ID:${obj.id}[${valueToDisplay(idxVal, state)}] = ${valueToDisplay(newVal, state)}${had ? ' (old value struck through)' : ''}.`,
          ),
        )
        return
      }
      throw new RuntimeErrorSignal(
        `TypeError on line ${stmt.line}: index-assign only supported on lists and dicts`,
        stmt.line,
      )
    }
    case 'classDef': {
      addClassDef(state, stmt)
      return
    }
    case 'sliceAssign': {
      const targetVal = evalExpr(state, stmt.target)
      if (targetVal.kind !== 'ref') {
        throw new RuntimeErrorSignal(
          `TypeError on line ${stmt.line}: slice-assign requires a list target`,
          stmt.line,
        )
      }
      const obj = state.heap.find((h) => h.id === targetVal.id)
      if (!obj || obj.kind !== 'list') {
        throw new RuntimeErrorSignal(
          `TypeError on line ${stmt.line}: slice-assign only supports lists`,
          stmt.line,
        )
      }
      const newVal = evalExpr(state, stmt.value)
      if (newVal.kind !== 'ref') {
        throw new RuntimeErrorSignal(
          `TypeError on line ${stmt.line}: right of slice-assign must be a list`,
          stmt.line,
        )
      }
      const srcList = state.heap.find((h) => h.id === newVal.id)
      if (!srcList || srcList.kind !== 'list') {
        throw new RuntimeErrorSignal(
          `TypeError on line ${stmt.line}: right of slice-assign must be a list`,
          stmt.line,
        )
      }
      // Compute slice bounds on the target list.
      const len = listLength(obj)
      const pyIdx = (e: Expr | null, def: number): number => {
        if (e === null) return def
        const v = evalExpr(state, e)
        if (v.kind !== 'int') throw new RuntimeErrorSignal(`slice indices must be int`, stmt.line)
        let i = v.v
        if (i < 0) i += len
        if (i < 0) i = 0
        if (i > len) i = len
        return i
      }
      const start = pyIdx(stmt.start, 0)
      const stop = pyIdx(stmt.stop, len)
      // Collect indexes being replaced; retire those slots, then collect the
      // surviving (unchanged) values outside the slice, plus the new values
      // from the source list. Rebuild the list's slots array.
      const before: Value[] = []
      for (let i = 0; i < start; i++) {
        const v = listGet(obj, i)
        if (v !== undefined) before.push(v)
      }
      const after: Value[] = []
      for (let i = stop; i < len; i++) {
        const v = listGet(obj, i)
        if (v !== undefined) after.push(v)
      }
      const srcLen = listLength(srcList)
      const middle: Value[] = []
      for (let i = 0; i < srcLen; i++) {
        const v = listGet(srcList, i)
        if (v !== undefined) middle.push(cloneValue(v))
      }
      // Retire every slot then re-append in the new order.
      for (const s of obj.slots) s.retired = true
      const merged = [...before, ...middle, ...after]
      merged.forEach((v, i) => obj.slots.push({ index: i, value: v, retired: false }))
      push(
        state,
        snap(
          state,
          stmt.line,
          `Slice-assigned list ID:${obj.id}[${start}:${stop}] with ${srcLen} element(s). Old slots retired.`,
        ),
      )
      return
    }
  }
}

function addClassDef(state: State, cls: ClassDef) {
  state.classDefs.set(cls.name, cls)
  const id = state.nextHeapId++
  state.heap.push({
    id,
    kind: 'class',
    name: cls.name,
    lineStart: cls.lineStart,
    lineEnd: cls.lineEnd,
    methodNames: cls.methods.map((m) => m.name),
  })
  const frame = currentFrame(state)
  setBinding(frame, cls.name, { kind: 'ref', id })
  push(
    state,
    snap(
      state,
      cls.lineStart,
      `Defined class '${cls.name}' (lines ${cls.lineStart}-${cls.lineEnd}) with methods [${cls.methods.map((m) => m.name).join(', ')}]. Heap ID:${id} created; '${cls.name}' bound in current frame.`,
    ),
  )
}

function addFuncDef(state: State, fn: FunctionDef) {
  state.funcDefs.set(fn.name, fn)
  const id = state.nextHeapId++
  state.heap.push({
    id,
    kind: 'function',
    name: fn.name,
    lineStart: fn.lineStart,
    lineEnd: fn.lineEnd,
  })
  const frame = currentFrame(state)
  setBinding(frame, fn.name, { kind: 'ref', id })
  push(
    state,
    snap(
      state,
      fn.lineStart,
      `Defined function '${fn.name}' (lines ${fn.lineStart}-${fn.lineEnd}). Heap ID:${id} created; '${fn.name}' bound in current frame.`,
    ),
  )
}

export function evaluate(program: Program): Snapshot[] {
  const state: State = {
    stack: [
      {
        name: 'Globals',
        returnAddress: null,
        returnValue: null,
        bindings: [],
        retired: false,
      },
    ],
    heap: [],
    output: [],
    nextHeapId: 0,
    funcDefs: new Map(),
    classDefs: new Map(),
    snapshots: [],
  }

  push(state, snap(state, 1, 'Program start. Globals frame created; beginning line-by-line evaluation.'))

  try {
    for (const stmt of program.body) {
      execStmt(state, stmt)
    }
    push(state, snap(state, 0, 'Program complete.'))
  } catch (e) {
    if (e instanceof RuntimeErrorSignal) {
      push(state, snap(state, e.line, 'Execution halted due to error.', e.message))
    } else if (e instanceof ReturnSignal) {
      // Stray return at module level is a syntax-esque error in v0.
      push(state, snap(state, 0, 'Return at module scope.', 'SyntaxError: return outside function'))
    } else {
      throw e
    }
  }
  return state.snapshots
}

export function run(src: string): Snapshot[] {
  return evaluate(parse(src))
}
