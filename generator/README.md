# Course Outline Generator (merged into the dashboard)

This is the full source of the UPEI course outline generator, vendored from the
course-outline-generator repo so the dashboard and the generator are one project
and one deploy.

- Edit `src/app.html`, then rebuild with `npm run build` (the generator build runs first).
- `build.mjs` inlines `lib/pdfmake.min.js`, `lib/vfs_fonts.js` and the base64 images into
  `public/generator/index.html` (generated, not committed).
- The visit counters post to `/api/count` (see `api/count.js` at the repo root), same as before.
