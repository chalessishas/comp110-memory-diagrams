# Project Status — `comp110-memory-diagrams`

## [2026-12-27 08:17 EST] Comprehensive Fleet Audit & Closure (completed)

Full repository audit across flagship app `comp110-memviz/` and sibling monorepo modules (`course-video/`, `course-hub/`, `arknights-sim/`). All locally closeable bugs, security issues, ESLint failures, missing tests, bundle warnings, and missing/template documentation are resolved and verified.

### Fixes & Improvements

#### 1. `comp110-memviz` — Python Interpreter (`src/interpreter/`)
- Added `assert <expr>[, <msg>]` statement support (`AssertStmt` + `AssertionError` runtime handling + `inferEvent` `'control'` classification), fixing Quiz Practice memory-diagram `md-q02-5`.
- Added string-quoted forward-reference type annotations (e.g. `next: "Node | None"` in `parser.ts`), fixing Quiz Practice memory-diagram `md-q04-4`.
- Added `len(dict)` support and multi-arg / zero-arg `print()` support in `evaluator.ts`.
- Added recursion depth guard (`MAX_CALL_DEPTH = 200`) raising clean `RecursionError` snapshots instead of uncaught JS stack overflow.
- Fixed `prefer-const` lint error in `parser.ts`.

#### 2. `comp110-memviz` — C Interpreter (`src/interpreter/c/` & `src/data/cProblems.ts`)
- Fixed dynamic-scope leakage bug in `c/evaluator.ts` `lookupBinding()`: variable lookup now strictly checks only the active stack frame and `Globals` (never intermediate caller frames).
- Added prefix & postfix `++` / `--` (`CUpdateExpr`) parsing and evaluation, plus `'assign'` snapshot emission on `assignExpr` / `updateExpr` so `for` loop updates appear on the timeline.
- Added recursion depth guard (`MAX_CALL_DEPTH = 200`) raising clean `CRuntimeError`.
- Fixed `stripComments` in `c/tokenizer.ts` so `/*` inside string/char literals or `//` comments is preserved verbatim.
- Fixed `for` loop singular/plural narration (`1 iteration`), escaped control chars in `char` narration display, guarded unclosed `{` loops against EOF, and fixed `\\\'A\\\'` prompt typo in `cProblems.ts`.

#### 3. `comp110-memviz` — Quiz Practice & Question Bank (`src/components/quiz/`, `src/data/quiz/quizBank.ts`)
- Extracted pure grading engine to `src/components/quiz/grading.ts`.
- **Fixed critical `per-line` scoring bug**: replaced hardcoded `correct * 0.3` (which made all 8 `per-line` questions with 2–3 lines impossible to pass) with exact-match + proportional `(correct - 0.5 * wrong) / targetSet.size` partial credit, and passed `matchedAnswer` to `IdentifyLinesAnswer` so valid alternate answers highlight green.
- **Fixed `isError` grading bug**: blank/wrong answers no longer receive a free 50% `typeScore`; accepts case-insensitive `Error` / `TypeError`.
- **Fixed multi-line `evaluate` UX**: `EvaluateAnswer` renders a `<textarea>` for multi-line printed outputs and accepts newline-, comma-, or space-separated token answers; `te-q00-2.1` accepts both single and double quotes at full credit; `ll-q04-2.4` accepts `None` or `NoneType`.
- **Fixed `cb-q01-1.6` factual MCQ error**: corrected highest-precedence operator answer from `not` (index 3) to `>` (index 1) to match Python precedence and its own explanation.
- **Fixed `write-code` validator bugs**: `cb-q01-3.4` now rejects nested `if` inside `else`; `rc-q01-3.1` accepts negative args (`inquire(-5)`); `rc-q01-3.3` accepts 3-digit ints (`inquire(100)`); `fwf-q02-4` accepts arbitrary dict variable names; string validators accept single or double quotes.
- **Fixed `QuizPractice` UI bugs**: added `key={q.id}` on `MemoryDiagramAnswer` (resets step to 0 when switching questions), surfaced interpreter parse/runtime errors instead of silent console logs, rendered `explanation` for `evaluate` and `identify-lines` (not only `mcq`), stabilized `Mistakes` tab with a session queue + index clamping + valid-ID filtering + `try/catch` around `localStorage.setItem`.

#### 4. `comp110-memviz` — UI, Build, Lint & Security
- `StepControl.tsx`: fixed keyboard shortcuts hijacking `<input>`, `<textarea>`, `<select>`, `contentEditable`, and modifier-key shortcuts; refactored auto-play/progress effects to eliminate both `react-hooks/set-state-in-effect` ESLint errors.
- `CanvasView.tsx` / `CanvasView.css`: formatted dict edge labels with `dictKeyDisplay()` (no longer leaks raw `'S:key'` prefix); added `'collapsed-out'` source handle when folding nodes with outgoing refs; added compact inline `Output` panel; resolved 3 `no-useless-assignment` lint errors.
- `FeedbackButton.tsx`: unified `Skip` and `Send` auto-collapse timer with unmount cleanup.
- `CodeEditor.tsx` & `App.tsx`: gated `@codemirror/lang-python` highlighting to Python mode, memoized CodeMirror extensions, and cleaned student-facing `brand-tag`.
- `qz00Problems.ts` & `scripts/audit.test.ts`: fixed all 29 remaining ESLint errors (`no-useless-escape` + `no-useless-assignment`).
- `vite.config.ts`: configured Rolldown `codeSplitting` vendor groups (`react`, `xyflow`, `codemirror`), shrinking main `index` chunk from `1,086 kB` to `179.17 kB` with 0 chunk-size warnings.
- `vercel.json`: added `X-Content-Type-Options: nosniff`.

#### 5. Sibling Modules, Hygiene & Documentation
- `course-video/src/pipeline.ts`: replaced shell-interpolated `execSync("ffmpeg ...")` with argument-array `execFileSync("ffmpeg", [...])` to eliminate shell injection, and escaped single quotes in FFmpeg `concat.txt`.
- `course-video/src/tts.ts` & `script-generator.ts`: added `AbortSignal.timeout(...)` on all `fetch` calls, bound temporary WAV server to `127.0.0.1`, guarded WebSocket `JSON.parse` with `try/catch` and a 60s timeout.
- Hygiene: removed stray unrelated root asset `automation-HkelDGOo.js` (`git rm`); hardened root `.gitignore` with `.env*`, `.venv/`, `__pycache__/`, `*.pyc`, `.pytest_cache/`, `coverage/`.
- Docs: created root `README.md` & `STATUS.md`; updated `comp110-memviz/README.md` to cover Python + C + Canvas + Quiz Practice (without exam citation leakage); replaced default `create-next-app` template in `course-hub/README.md`.

### Verification Evidence (Fresh Run)

| Target | Command | Result | Exit Code |
|---|---|---|---|
| `comp110-memviz` typecheck | `npm run typecheck` (`tsc -b --noEmit`) | 0 errors | `0` |
| `comp110-memviz` lint | `npm run lint` (`eslint .`) | 0 errors, 0 warnings (down from 35 errors) | `0` |
| `comp110-memviz` unit & UX tests | `npx vitest run` | **8/8 files, 138/138 tests passed** (+35 new tests; 94/94 quiz questions, 6/6 memory diagrams, 39/39 Python problems, 8/8 C problems verified) | `0` |
| `comp110-memviz` production build | `npm run build` (`tsc -b && vite build`) | Built in 298 ms (`index` 179.17 kB, `react` 178.35 kB, `xyflow` 258.32 kB, `codemirror` 473.53 kB; 0 warnings) | `0` |
| `comp110-memviz` bundle privacy | `grep -rnE "QZ0[0-9]" dist/assets/` | 0 matches in built bundle | `0` |
| `course-video` TS syntax | `ts.transpileModule` on edited `pipeline.ts`, `tts.ts`, `script-generator.ts` | 0 syntax diagnostics | `0` |
| `arknights-sim` v1 suite | `pytest -q` | 72 passed in 3.33 s | `0` |
| `arknights-sim` v2 ECS suite | `pytest tests/ -q` | 3586 passed in 52.54 s | `0` |

### Remaining External / Manual Items
1. **Git push & Vercel production deploy**: Push local commit to `origin/main` and deploy `comp110-memviz` (`vercel deploy --prod`) — and optionally reconnect the GitHub integration in Vercel dashboard (prior chronicle `2026-04-29.md` noted GitHub→Vercel webhook stopped auto-deploying).
2. **`course-hub` GitHub Actions CI/CD** (optional): Configure `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` repository secrets to activate `.github/workflows/deploy-course-hub.yml`.
