# COMP110 Memory Diagrams

Interactive Python & C memory-diagram visualizer and Quiz Practice app for UNC COMP110, implementing the course's v0 memory-diagram ruleset.

**Live:** https://comp110-mem-diag.vercel.app/

Pick a practice problem, press **Run**, and step through execution. Each snapshot renders the three-column diagram students draw by hand:

- **Stack** — call frames with `RA` (return address), `RV` (return value), and bindings; retired frames stay visible as historical context
- **Heap** — typed objects with IDs (functions, classes, instances, lists, dicts)
- **Output** — what `print` / `printf` wrote

When a value is reassigned, the old value is struck through in place, matching the COMP110 grading convention.

## Features

- **Python Memory Diagram Tool**: 39 curated practice problems across Basics, Conditionals, While loops, Functions, Lists, Dictionaries, Recursion, OOP, and OOP magic methods, plus a write-your-own sandbox
- **Canvas View (React Flow + Dagre)**: Drag nodes, fold frames/objects, follow colored reference edges, hover to isolate adjacent edges, and inspect printed output inline
- **C Language Support (MVP)**: 8 built-in C problems covering `int`, `char`, `printf`, `if/else`, `while`, `for`, `++/--`, and recursive function call frames
- **Quiz Practice Mode**: 94 knowledge-organized questions across 12 concept topics (MCQ, Evaluate, Identify Lines, Write Code, and live-interpreter Memory Diagrams), self-grading with partial-credit rubric hints, and a localStorage-backed **Mistakes** review booklet
- **Step Timeline & Playback**: Event-colored step dots (`declare` / `assign` / `call` / `return` / `print` / `flow`), keyboard shortcuts (`←` / `→` / `Space`), adjustable auto-play speed (200–2000 ms), and editor current-line highlighting
- **Iframe Embed Mode**: `?embed=1` strips header / footer / problem prompt / feedback widget; CSP `frame-ancestors` allows `comp110-26s.github.io`, `*.github.io`, and `*.unc.edu`

## Supported Language Subsets

- **Python (v0+)**: `def`, `class`, `return`, `assert`, `if / elif / else`, `while`, `for`, `list`, `dict`, slicing + slice assignment, `+=`, `in`, `is`, ternary expressions, chained comparisons, f-strings, forward-reference string type annotations (`"Node | None"`), `print()`, `len()`, `int()`, `float()`, `str()`, `range()`, `__init__` / `__str__` / `__add__`. Runs in a self-contained tree-walking interpreter with infinite-loop and recursion-depth guards.
- **C (MVP)**: `int`, `char`, `void`, arithmetic/comparison/logical ops, `++/--`, `printf` (`%d`, `%c`, literal `%s`), `if/else`, `while`, `for`, functions & recursion with lexical scoping and recursion-depth guard. Pointers/arrays/`malloc`/`free` are planned next.

## Local Development

```bash
npm install
npm run dev        # Vite dev server at http://localhost:5173
npm run build      # type-check + production bundle into dist/
npm run lint       # ESLint check
npm test -- --run  # run Vitest suites once
npm run typecheck  # tsc -b --noEmit
```

## Architecture

- [`src/interpreter/`](src/interpreter/) — Python tokenizer, parser, tree-walking evaluator (`evaluator.ts`), and snapshot model (`types.ts`)
- [`src/interpreter/c/`](src/interpreter/c/) — C tokenizer, parser, evaluator, and snapshot model
- [`src/components/DiagramCanvas.tsx`](src/components/DiagramCanvas.tsx) & [`src/components/CDiagramCanvas.tsx`](src/components/CDiagramCanvas.tsx) — three-column Stack / Heap / Output list renderers
- [`src/components/CanvasView.tsx`](src/components/CanvasView.tsx) — React Flow + Dagre interactive reference graph
- [`src/components/quiz/`](src/components/quiz/) & [`src/data/quiz/quizBank.ts`](src/data/quiz/quizBank.ts) — Quiz Practice UI, pure grading engine (`grading.ts`), and 94-question bank
- [`src/App.tsx`](src/App.tsx) — top-level mode switch (Memory Diagram Tool ↔ Quiz Practice), language toggle (Python ↔ C), problem picker, timeline, and playback controls

## Credits

Built for [UNC COMP110](https://comp110-26s.github.io/). Implements the v0 memory-diagram rules from the course's [Rules PDF](https://comp110-26s.github.io/static/slides/memory_diagrams_v0.pdf), authored by the COMP110 teaching team.

## License

MIT — see [LICENSE](LICENSE).
