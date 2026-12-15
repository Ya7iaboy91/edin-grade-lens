# EDIN grade lens

The colleague-facing copy of the teacher dashboard: the standalone app, previewed at
**https://ya7iaboy91.github.io/edin-lens-preview/** (GitHub Pages, repository `edin-lens-preview`).
There is no Vercel project for the preview any more: it was removed on 15 December, so the preview
is Pages only. The live address `edin-grade-lens.vercel.app` is only updated when Yahia says يلا.

Source: `student-dashboard-standalone` at commit 5a35e09, which is the commit the old lens build
came from, so the design is exactly the one he approved. Three changes on top of it:

1. **No data.** `data/courses/` is empty and `src/data/courses.json` carries empty arrays. The app
   opens on its own "Add Your Course Files" empty state; a colleague drops CSV grade files, which
   are read in their own browser. Nothing is baked in, real or invented.
2. **No login.** The standalone app has no accounts, no keys and no network. There is no sign-in
   route and no password field anywhere.
3. **Survey and generator.** A Survey button in the header (beside Add / Remove Courses) opens the
   colleague feedback form at `/survey`; `public/survey/` holds the form and the responses page and
   `vercel.json` carries their rewrites. The Course Outline Generator is built into
   `public/generator/index.html` and served, so the sidebar link works - the old lens deployment
   shipped without it.

## Build and deploy

```
npm install
npm run data            # only if data/courses/ has files: it fails on an empty folder on purpose
node generator/build.mjs
npm run build:single    # single-file build into dist-single/
cp vercel.json dist-single/
```

Deploy `dist-single/` to the `edin-lens-preview` project. The project link lives in
`dist-single/.vercel/project.json` (projectId prj_21w7XO5iGASSVUPpaMQ2akrMQYnv); a rebuild empties
that folder, so write the link back before deploying or the CLI creates a new project named after
the folder. Promoting to production on `edin-grade-lens` happens only on his explicit go.

The survey form posts answers to the `survey_responses` table, as it always has. That is the only
thing in this app that talks to a database; the app itself has no database client.
