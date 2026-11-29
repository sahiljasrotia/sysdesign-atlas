# SysDesign Atlas

Live: https://systemdesignmadeeasy.vercel.app

Bite-sized, step-by-step lessons for senior (9+ YOE) engineers: distributed systems fundamentals, HLD case studies, LLD/OOD with code, AI/ML system design, AI & LLM fundamentals, growth roadmaps, and a timed mock-interview practice mode.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
```

## Deploy to Vercel

Option A (CLI):

```bash
npx vercel          # preview deploy
npx vercel --prod   # production
```

Option B (Git): push this folder to a GitHub repo, then import it at vercel.com/new. The defaults (Next.js preset) work as-is.

## Adding content

All content is plain TypeScript data, so no CMS is needed:

| File | What |
|---|---|
| `data/fundamentals.ts` | Distributed systems building blocks |
| `data/hld.ts` | HLD case studies |
| `data/lld.ts` | LLD / OOD with code |
| `data/ai.ts` | AI system design + AI fundamentals |
| `data/roadmaps.ts` | Roadmaps (items can link to lessons) |

Each topic becomes a lesson automatically: Overview → one step per `sections` entry → Trade-offs → Staff+ signals → Check yourself. Bullets support `**bold**` and `` `code` ``.
