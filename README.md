# EDIN grade lens

The colleague-facing copy of the teacher dashboard, at https://edin-grade-lens.vercel.app.
It is its own app: its own repository, its own Vercel project (`edin-grade-lens`,
prj_fu9qwCsvkG5Nc1aSwbf97vv9YF5u). Nothing here deploys to the student-dashboard project and
nothing there deploys here.

## The three rules this copy has to keep

1. **No sign-in, ever.** There are no accounts, no landing screen and no login form. Any address
   that would reach one (`#/`, `#/signin/*`, `#/signup/*`) lands on the course list.
2. **No data of its own.** No real data and no demo or sample data. The app starts empty; a
   colleague brings a grade file in through Add / Remove Courses, and everything they add stays
   in their own browser (localStorage). `src/config.ts` hard-wires `SAMPLE_MODE = true`,
   `vite.config.ts` always swaps `./supa` for the database-free `src/supa.sample.ts`, and there
   is no database URL or key in this repo, so a build cannot reach the real project.
3. **The survey and the generator always work.** `/survey` and `/survey/responses` are static
   pages in `public/survey/` (rewrites in `vercel.json`), and the Course Outline Generator is
   built into `public/generator/index.html` by `generator/build.mjs` on every build.

The rest of the design and the analysis is the same app as the dashboard: same screens, same
charts, same themes (EDIN included).

## Build and deploy

```
npm install
npm run build          # generator, type check, vite build into dist/
cp vercel.json dist/   # the survey rewrites live at the deployment root
```

Deploy `dist/` to the `edin-grade-lens` project only. Note that `vite build` empties `dist/`,
which removes `dist/.vercel`, so write that link back (or re-run `vercel link --project
edin-grade-lens`) before deploying, or the CLI creates a new project called `dist`.
