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

## Checks

No test framework, no dependency: the checks are node scripts over the same source the build reads.
They need `npm ci` once (for `tsc` and the fixture), then:

```
npm run check           # the CSV reader, the grade maths, the file round trip
npm run check:diff      # the same grade file through origin/preview and the working tree
npm run build && npm run check:deploy   # is the live page the build that was just made
```

- `scripts/check-csv.mjs` reads the shapes a D2L export comes in.
- `scripts/check-store.mjs` opens the page as several tabs over one storage: a file added in one tab
  is not lost when another tab writes, and a synced course keeps its address and its place in the list.
- `scripts/check-fonts.mjs` holds the Cairo fallback in place: every stack that names Cairo names the
  face carrying its measurements, so the swap from the system font moves nothing.
- `scripts/check-architecture.mjs` holds the shape the other checks depend on: the CSV reader and the
  grade scale import nothing, the data layer imports no screen and no React, and the files that touch
  the browser's storage are exactly the ones listed there.
- `scripts/check-grades.mjs` puts forty generated gradebooks through the app and asserts the rules
  that must hold for all of them: percentages between 0 and 100, ties sharing a rank, quartiles in
  order, the student page and the class page agreeing, dropping the lowest never lowering a score.
  The seed is printed, so a failure can be replayed.
- `scripts/check-roundtrip.mjs` takes a file in, sets the things that live beside it, exports the
  dashboard copy, and opens that copy on a machine that has never seen the course.
- `scripts/diff-builds.mjs` is the guard against the maths drifting: it runs one grade file through a
  git worktree of the base ref and through the working tree and prints every number that differs.
- `scripts/verify-deploy.mjs` reads the live page, takes the bundle name out of it, and compares it
  with `dist/`. It exits 2 when there is no build to compare with.

`git config core.hooksPath .githooks` once per clone turns on the pre-push hook, which runs the
typecheck and `npm run check` before anything leaves the machine.
