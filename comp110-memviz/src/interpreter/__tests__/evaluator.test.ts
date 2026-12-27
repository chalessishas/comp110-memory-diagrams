import { describe, it, expect } from 'vitest'
import { run } from '../evaluator'
import { QZ00_PROBLEMS } from '../../data/qz00Problems'

const CALZONES = `def total_price(calzones: int, strombolis: int) -> int:
    """Returns the total price for the order of food, including a service fee of $3."""
    return calzones_price(calzones=calzones) + strombolis_price(strombolis=strombolis) + 3

def calzones_price(calzones: int) -> int:
    """Returns the price of the given number of calzones."""
    return 7 * calzones

def strombolis_price(strombolis: int) -> int:
    """Returns the price of the given number of strombolis."""
    return 8 * strombolis

print(total_price(calzones=4, strombolis=2))
`

describe('evaluator — calzones QZ00 example', () => {
  const snapshots = run(CALZONES)
  const last = snapshots[snapshots.length - 1]

  it('produces no error', () => {
    expect(last.error).toBeNull()
  })

  it('prints 47 (7*4 + 8*2 + 3)', () => {
    expect(last.output).toEqual(['47'])
  })

  it('creates 3 heap objects for the 3 function defs', () => {
    expect(last.heap).toHaveLength(3)
    const names = last.heap.map((h) => (h.kind === 'function' ? h.name : ''))
    expect(names).toEqual(['total_price', 'calzones_price', 'strombolis_price'])
    expect(last.heap.map((h) => h.id)).toEqual([0, 1, 2])
  })

  it('ends with Globals + 3 retired frames (v0 keeps frames on strike-through)', () => {
    // v0 rule: returned frames stay visible, crossed out. Only Globals is active.
    expect(last.stack).toHaveLength(4)
    expect(last.stack[0].name).toBe('Globals')
    expect(last.stack[0].retired).toBe(false)
    const retiredNames = last.stack.slice(1).map((f) => f.name).sort()
    expect(retiredNames).toEqual(['calzones_price', 'strombolis_price', 'total_price'])
    expect(last.stack.slice(1).every((f) => f.retired)).toBe(true)
  })

  it('globals frame binds each function name to its heap ref', () => {
    const g = last.stack[0].bindings
    const find = (n: string) => g.find((b) => b.name === n && !b.retired)?.value
    expect(find('total_price')).toEqual({ kind: 'ref', id: 0 })
    expect(find('calzones_price')).toEqual({ kind: 'ref', id: 1 })
    expect(find('strombolis_price')).toEqual({ kind: 'ref', id: 2 })
  })

  it('produces enough intermediate snapshots to step through', () => {
    // At minimum: 3 funcDefs + 2 call entries (total_price, calzones_price, strombolis_price) +
    // 3 returns + 1 print + initial + final.
    expect(snapshots.length).toBeGreaterThan(8)
  })
})

describe('evaluator — circle example', () => {
  const src = `def main() -> None:
    print(circumference(radius=1.0))
    print(area(radius=1.0))
    return None

def area(radius: float) -> float:
    return 3.14 * radius ** 2

def circumference(radius: float) -> float:
    return 2 * 3.14 * radius

main()
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('prints circumference then area', () => {
    expect(last.error).toBeNull()
    expect(last.output).toHaveLength(2)
    expect(parseFloat(last.output[0])).toBeCloseTo(6.28, 5)
    expect(parseFloat(last.output[1])).toBeCloseTo(3.14, 5)
  })
})

describe('evaluator — NameError', () => {
  const src = `print(undefined_name)\n`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('surfaces a NameError on the offending line', () => {
    expect(last.error).toContain('NameError')
    expect(last.error).toContain('undefined_name')
    expect(last.currentLine).toBe(1)
  })
})

describe('evaluator — string indexing', () => {
  const src = `def start_end(word: str) -> str:
    return word[0] + word[len(word)-1]

print(start_end(word="skittles"))
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('prints "ss" (first + last of "skittles")', () => {
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['ss'])
  })
})

describe('evaluator — variable assignment (Basic 00)', () => {
  const src = `b: str = "Partner"
a: str = "Howdy "
a = a + b
print(a)
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('prints "Howdy Partner"', () => {
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['Howdy Partner'])
  })

  it('retires the old `a` binding after reassignment (strike-through rule)', () => {
    const g = last.stack[0].bindings
    const aBindings = g.filter((b) => b.name === 'a')
    expect(aBindings).toHaveLength(2)
    expect(aBindings[0].retired).toBe(true) // old "Howdy "
    expect(aBindings[0].value).toEqual({ kind: 'str', v: 'Howdy ' })
    expect(aBindings[1].retired).toBe(false) // new "Howdy Partner"
    expect(aBindings[1].value).toEqual({ kind: 'str', v: 'Howdy Partner' })
  })
})

describe('evaluator — Basic 01 Mardi Gras', () => {
  const src = `a: str = "Mardi"
b: str = "Gras"
c: str = a[0] + a[len(b)]
a = "yay!"
print(c)
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('prints "Mi" — c is locked in before a is reassigned', () => {
    expect(last.error).toBeNull()
    // c = a[0] + a[len(b)] = "M" + a[4] = "M" + "i" = "Mi"
    expect(last.output).toEqual(['Mi'])
  })
})

describe('evaluator — if/elif/else', () => {
  const src = `def grade(score: int) -> str:
    if score >= 90:
        return "A"
    elif score >= 80:
        return "B"
    elif score >= 70:
        return "C"
    else:
        return "F"

print(grade(score=85))
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('picks the elif branch for 85 and prints "B"', () => {
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['B'])
  })
})

describe('evaluator — class instantiation + __str__ + f-string', () => {
  const src = `class Point:
    x: int
    y: int

    def __init__(self, x: int, y: int):
        self.x = x
        self.y = y

    def __str__(self) -> str:
        return f"({self.x}, {self.y})"

p: Point = Point(3, 4)
print(p)
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('creates one class + one instance on the heap', () => {
    expect(last.error).toBeNull()
    const kinds = last.heap.map((h) => h.kind).sort()
    expect(kinds).toEqual(['class', 'instance'])
  })

  it('prints the f-string "(3, 4)"', () => {
    expect(last.output).toEqual(['(3, 4)'])
  })

  it('instance attrs x and y are both active (not retired)', () => {
    const inst = last.heap.find((h) => h.kind === 'instance')
    expect(inst && inst.kind === 'instance').toBe(true)
    if (inst && inst.kind === 'instance') {
      const x = inst.attrs.find((a) => a.name === 'x' && !a.retired)
      const y = inst.attrs.find((a) => a.name === 'y' && !a.retired)
      expect(x?.value).toEqual({ kind: 'int', v: 3 })
      expect(y?.value).toEqual({ kind: 'int', v: 4 })
    }
  })
})

describe('evaluator — attribute reassignment strikes through old value', () => {
  const src = `class Castle:
    open: bool

    def __init__(self, open: bool):
        self.open = open

    def shut(self) -> None:
        self.open = False

c: Castle = Castle(True)
c.shut()
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]
  const inst = last.heap.find((h) => h.kind === 'instance')

  it('has two `open` attr bindings — old True retired, new False active', () => {
    expect(last.error).toBeNull()
    expect(inst && inst.kind === 'instance').toBe(true)
    if (inst && inst.kind === 'instance') {
      const openBindings = inst.attrs.filter((a) => a.name === 'open')
      expect(openBindings).toHaveLength(2)
      expect(openBindings[0].retired).toBe(true)
      expect(openBindings[0].value).toEqual({ kind: 'bool', v: true })
      expect(openBindings[1].retired).toBe(false)
      expect(openBindings[1].value).toEqual({ kind: 'bool', v: false })
    }
  })
})

describe('evaluator — list + while + += (v2)', () => {
  const src = `def create() -> list[int]:
    list_1: list[int] = []
    i: int = 0
    while i < 3:
        list_1.append(i)
        i += 1
    return list_1

def increase(a_list: list[int], x: int) -> None:
    i: int = 0
    while i < len(a_list):
        a_list[i] += x
        i += 1
    return None

def main() -> None:
    list_1: list[int] = create()
    list_2: list[int] = list_1
    list_1 = create()
    increase(list_1, 2)
    print(list_1)
    print(list_2)

main()
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('runs with no error', () => {
    expect(last.error).toBeNull()
  })

  it('prints [2, 3, 4] then [0, 1, 2] (reference aliasing preserved)', () => {
    expect(last.output).toEqual(['[2, 3, 4]', '[0, 1, 2]'])
  })

  it('heap contains two distinct list objects', () => {
    const lists = last.heap.filter((h) => h.kind === 'list')
    expect(lists.length).toBe(2)
  })

  it('increase-mutated list shows strikethrough on old slot values', () => {
    const lists = last.heap.filter((h) => h.kind === 'list')
    // The list that was mutated via a_list[i] += 2 should have retired slots
    // for each of its three indexes (old values crossed out).
    const mutated = lists.find((l) => l.kind === 'list' && l.slots.some((s) => s.retired))
    expect(mutated && mutated.kind === 'list').toBe(true)
    if (mutated && mutated.kind === 'list') {
      // Three retired slots (0→2, 1→3, 2→4), three active slots.
      const retired = mutated.slots.filter((s) => s.retired)
      const active = mutated.slots.filter((s) => !s.retired)
      expect(retired).toHaveLength(3)
      expect(active).toHaveLength(3)
      expect(active.map((s) => s.value)).toEqual([
        { kind: 'int', v: 2 },
        { kind: 'int', v: 3 },
        { kind: 'int', v: 4 },
      ])
    }
  })
})

describe('evaluator — list.append grows length', () => {
  const src = `numbers: list[int] = []
i: int = 0
while i < 5:
    numbers.append(i * 2)
    i += 1
print(numbers)
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('prints [0, 2, 4, 6, 8]', () => {
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['[0, 2, 4, 6, 8]'])
  })

  it('has one list heap object with 5 active slots, no retired', () => {
    const lists = last.heap.filter((h) => h.kind === 'list')
    expect(lists).toHaveLength(1)
    const lst = lists[0]
    if (lst.kind === 'list') {
      expect(lst.slots).toHaveLength(5)
      expect(lst.slots.every((s) => !s.retired)).toBe(true)
    }
  })
})

describe('evaluator — for + range (v3)', () => {
  const src = `total: int = 0
for i in range(1, 5):
    total += i
print(total)
`
  const last = run(src).at(-1)!
  it('sums 1+2+3+4 = 10 via for/range', () => {
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['10'])
  })
})

describe('evaluator — dict (v3)', () => {
  const src = `d: dict[str, int] = {"a": 1, "b": 2}
d["a"] = 99
d["c"] = 3
print(d)
`
  const last = run(src).at(-1)!
  it('prints updated dict in insertion order', () => {
    expect(last.error).toBeNull()
    expect(last.output).toEqual(["{'a': 99, 'b': 2, 'c': 3}"])
  })
  it('retired entry for key "a" stays on heap', () => {
    const d = last.heap.find((h) => h.kind === 'dict')
    expect(d && d.kind === 'dict').toBe(true)
    if (d && d.kind === 'dict') {
      const aEntries = d.entries.filter((e) => e.name === 'S:a')
      expect(aEntries).toHaveLength(2)
      expect(aEntries[0].retired).toBe(true)
      expect(aEntries[1].retired).toBe(false)
    }
  })
})

describe('evaluator — `in` operator (v3)', () => {
  it('returns True when key in dict, False otherwise', () => {
    const src1 = `d: dict[str, int] = {"a": 1}\nprint("a" in d)\nprint("b" in d)\n`
    const last = run(src1).at(-1)!
    expect(last.output).toEqual(['True', 'False'])
  })
  it('returns True when item in list', () => {
    const src2 = `lst: list[int] = [1, 2, 3]\nprint(2 in lst)\nprint(4 in lst)\nprint(4 not in lst)\n`
    const last = run(src2).at(-1)!
    expect(last.output).toEqual(['True', 'False', 'True'])
  })
})

describe('evaluator — __add__ magic method (v3)', () => {
  const src = `class Counter:
    n: int

    def __init__(self, n: int):
        self.n = n

    def __add__(self, x: int) -> Counter:
        return Counter(self.n + x)

    def __str__(self) -> str:
        return f"Counter({self.n})"

c: Counter = Counter(5)
d: Counter = c + 10
print(c)
print(d)
`
  const last = run(src).at(-1)!
  it('instance + int invokes __add__ returning a new instance', () => {
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['Counter(5)', 'Counter(15)'])
  })
})

describe('evaluator — str * int repetition (v3)', () => {
  const last = run(`print("ab" * 3)\n`).at(-1)!
  it('repeats the string', () => {
    expect(last.output).toEqual(['ababab'])
  })
})

describe('evaluator — is / is not + union types + bare type hints (v3.1)', () => {
  it('is/is not behaves like ==/!= for None checks', () => {
    const src = `x: int = 0
y = None
if y is None:
    print("y is None")
if x is not None:
    print("x is not None")
`
    const last = run(src).at(-1)!
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['y is None', 'x is not None'])
  })

  it('union type annotations `A | B` are accepted on params and decls', () => {
    const src = `class Box:
    val: int | None

    def __init__(self, v: int | None):
        self.val = v

b: Box = Box(5)
print(b.val)
c: Box = Box(None)
print(c.val)
`
    const last = run(src).at(-1)!
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['5', 'None'])
  })

  it('bare type hint `rest: str` with no assignment is a no-op', () => {
    const src = `def f() -> str:
    rest: str
    rest = "hello"
    return rest

print(f())
`
    const last = run(src).at(-1)!
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['hello'])
  })

  it('`from __future__ import annotations` is silently ignored', () => {
    const src = `from __future__ import annotations
x: int = 42
print(x)
`
    const last = run(src).at(-1)!
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['42'])
  })
})

describe('evaluator — Python extras (v3.2)', () => {
  it('list * int produces a new repeated list', () => {
    const src = `zeros: list[int] = [0] * 3
print(zeros)
`
    const last = run(src).at(-1)!
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['[0, 0, 0]'])
  })
  it('int * list also works (reversed operands)', () => {
    const src = `xs: list[int] = 3 * [7]
print(xs)
`
    const last = run(src).at(-1)!
    expect(last.output).toEqual(['[7, 7, 7]'])
  })
  it('string slicing [a:b] / [:b] / [a:] / [:]', () => {
    const src = `s: str = "abcdef"
print(s[1:4])
print(s[:3])
print(s[3:])
print(s[:])
print(s[-2:])
`
    const last = run(src).at(-1)!
    expect(last.output).toEqual(['bcd', 'abc', 'def', 'abcdef', 'ef'])
  })
  it('list slicing returns a new list', () => {
    const src = `xs: list[int] = [10, 20, 30, 40]
ys: list[int] = xs[1:3]
print(ys)
ys[0] = 99
print(xs)
print(ys)
`
    const last = run(src).at(-1)!
    expect(last.output).toEqual(['[20, 30]', '[10, 20, 30, 40]', '[99, 30]'])
  })
  it('ternary x if cond else y', () => {
    const src = `def sign(n: int) -> str:
    return "pos" if n > 0 else "neg"

print(sign(5))
print(sign(-2))
`
    const last = run(src).at(-1)!
    expect(last.output).toEqual(['pos', 'neg'])
  })
  it('chained comparison 1 < x < 10', () => {
    const src = `x: int = 5
if 1 < x < 10:
    print("in range")
if 0 <= x <= 4:
    print("no")
else:
    print("out")
`
    const last = run(src).at(-1)!
    expect(last.output).toEqual(['in range', 'out'])
  })
  it('dict key True / 1 collide (Python hash equivalence)', () => {
    const src = `d: dict[int, str] = {}
d[True] = "bool"
d[1] = "int"
print(d)
`
    const last = run(src).at(-1)!
    // After d[True]="bool" the key is stored as int 1; then d[1]="int"
    // retires the prior entry and the active value is "int".
    expect(last.output).toEqual(["{1: 'int'}"])
  })
})

describe('evaluator — slice assignment + performance', () => {
  it('xs[:] = other replaces in place (same list id)', () => {
    const src = `xs: list[int] = [1, 2, 3]
ys: list[int] = xs
xs[:] = [9, 8]
print(xs)
print(ys)
`
    const last = run(src).at(-1)!
    expect(last.error).toBeNull()
    // Both variables still point to the same list object, which now holds
    // [9, 8] — this is the distinctive behaviour students learn about
    // aliasing + in-place replacement.
    expect(last.output).toEqual(['[9, 8]', '[9, 8]'])
  })

  it('xs[1:3] = [99] partial replace', () => {
    const src = `xs: list[int] = [1, 2, 3, 4, 5]
xs[1:3] = [99]
print(xs)
`
    const last = run(src).at(-1)!
    expect(last.output).toEqual(['[1, 99, 4, 5]'])
  })

  it('100-iteration while loop completes quickly', () => {
    const src = `total: int = 0
i: int = 0
while i < 100:
    total += i
    i += 1
print(total)
`
    const t0 = performance.now()
    const snapshots = run(src)
    const dt = performance.now() - t0
    expect(snapshots.at(-1)!.output).toEqual(['4950'])
    // Guard against catastrophic regression — plenty of headroom on any
    // dev machine. COMP110 practice problems stay well under this budget.
    expect(dt).toBeLessThan(500)
    expect(snapshots.length).toBeGreaterThan(200)
  })
})

describe('evaluator — arity mismatch', () => {
  const src = `def f(x: int) -> int:
    return x + 1

print(f())
`
  const snapshots = run(src)
  const last = snapshots[snapshots.length - 1]

  it('raises Function Call Error', () => {
    expect(last.error).toContain('Function Call Error')
  })
})

describe('evaluator — assert, forward-ref types, dict len, multi-arg print, recursion guard', () => {
  it('supports passing and failing assert statements', () => {
    const ok = run(`x: int = 3\nassert x == 3\nprint("ok")\n`).at(-1)!
    expect(ok.error).toBeNull()
    expect(ok.output).toEqual(['ok'])

    const bad = run(`x: int = 3\nassert x == 4, "mismatch"\n`).at(-1)!
    expect(bad.error).toContain('AssertionError')
    expect(bad.error).toContain('mismatch')
  })

  it('accepts string-quoted forward-reference type annotations like "Node | None"', () => {
    const src = `class Node:
    val: int
    next: "Node | None"

    def __init__(self, val: int, next: "Node | None"):
        self.val = val
        self.next = next

a: Node = Node(1, None)
b: Node = Node(2, a)
print(b.next.val)
`
    const last = run(src).at(-1)!
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['1'])
  })

  it('supports len() on dicts and multi-arg/zero-arg print()', () => {
    const src = `d: dict[str, int] = {"a": 1, "b": 2}
print(len(d))
print("x", 1, True)
print()
`
    const last = run(src).at(-1)!
    expect(last.error).toBeNull()
    expect(last.output).toEqual(['2', 'x 1 True', ''])
  })

  it('catches infinite recursion with RecursionError instead of JS stack overflow', () => {
    const src = `def inf(n: int) -> int:
    return inf(n + 1)

inf(0)
`
    const last = run(src).at(-1)!
    expect(last.error).toContain('RecursionError')
  })

  it('runs every curated problem in QZ00_PROBLEMS without parse or runtime error', () => {
    for (const p of QZ00_PROBLEMS) {
      const snaps = run(p.source)
      const last = snaps[snaps.length - 1]
      expect(last.error, `${p.id} failed with ${last.error}`).toBeNull()
    }
  })
})
