# CourseHub

AI-powered course learning platform built with Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, Supabase PostgreSQL (with RLS), and FSRS spaced repetition (`ts-fsrs`).

## Key Features

- **Syllabus-to-Course Pipeline**: Upload or paste a syllabus to extract a hierarchical knowledge-point tree (`outline_nodes`), study tasks, and initial practice questions
- **Evidence-Based Mastery System**: Tracks per-concept mastery (`element_mastery`) combining attempt accuracy, non-MCQ performance, teach-back challenges, cross-concept transfer, and FSRS retrievability
- **Exam-Mode Spaced Repetition**: Exam-date countdown, FSRS retrievability sorting (`getExamPriorityCards`), interleaved review queues, exam scope filtering, and cross-device FSRS sync
- **Interactive Lessons & Notes**: Progressive chunked lessons (SSE streaming), inline key-term cards, voice notes, study time tracker, wrong-answer notebook, and Anki TSV export
- **Bilingual UI (EN / ZH)**: Built-in i18n context covering dashboard, course overview, knowledge tree, review, progress, and profile pages

## Local Development

Copy environment variables into `.env.local` (Supabase URL/keys, DashScope API key, optional Upstash Redis keys for rate limiting), then run:

```bash
npm install
npm run dev        # Next.js dev server at http://localhost:3000
npm run lint       # ESLint check
npx tsc --noEmit   # TypeScript type-check
npm run build      # Production build
```

## Documentation

- [`CLAUDE.md`](CLAUDE.md) — project overview and data model summary
- [`STATUS.md`](STATUS.md) — phase history, migrations, and deployment status
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — routing, auth, and AI pipeline architecture
- [`docs/API_REFERENCE.md`](docs/API_REFERENCE.md) — API endpoints, parameters, and status codes
- [`docs/COMPONENTS.md`](docs/COMPONENTS.md) — React component catalog
- [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md) — design tokens and component styling
