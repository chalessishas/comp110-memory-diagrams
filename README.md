# comp110-memory-diagrams

Monorepo anchored by **COMP110 Memory Diagrams** (`comp110-memviz/`), an interactive Python & C memory-diagram visualizer and Quiz Practice web app for UNC COMP110, alongside sibling learning and simulation projects from the same workspace.

**Live App:** https://comp110-mem-diag.vercel.app/

## Repository Layout

| Directory | Stack | Purpose |
|---|---|---|
| [`comp110-memviz/`](comp110-memviz/) | React 19, TypeScript, Vite 8, React Flow, CodeMirror, Vitest | Flagship COMP110 Memory Diagram visualizer (Python + C MVP), Canvas reference graph, and 94-question Quiz Practice mode |
| [`course-hub/`](course-hub/) | Next.js 16, React 19, Supabase, Tailwind v4, `ts-fsrs` | AI-assisted course learning platform with syllabus parsing, adaptive review, and mastery tracking |
| [`course-video/`](course-video/) | TypeScript, Revideo, MathJax, DashScope TTS | Automated blackboard-style lecture video generator CLI |
| [`arknights-sim/`](arknights-sim/) | Python, pytest | Arknights ECS combat simulator (v1 + v2 suites) |
| [`docs/`](docs/) | Markdown, HTML | Architecture specs, COMP110 redesign mockups, research notes, chronicles, and cross-project lessons ([`docs/experience.md`](docs/experience.md)) |
| [`writing-process-flowchart.html`](writing-process-flowchart.html) | Standalone HTML/CSS/JS | Interactive 7-phase writing process flowchart |

## Quick Start (Flagship App: `comp110-memviz`)

```bash
cd comp110-memviz
npm install
npm run dev        # Start dev server at http://localhost:5173
npm run typecheck  # TypeScript check
npm run lint       # ESLint check
npm test -- --run  # Run Vitest unit & UX test suites
npm run build      # Production build
```

## Running Sibling Test Suites

```bash
# Arknights simulator (v1 + v2)
cd arknights-sim
pytest -q          # v1 suite
pytest tests/ -q   # v2 ECS suite
```

## Project Status

See [`STATUS.md`](STATUS.md) for the latest audit summary, verification results, and remaining manual deployment items.
