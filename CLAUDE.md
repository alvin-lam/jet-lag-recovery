# Instructions for Claude Code

## QC and bug hunter checks are paused

Do not run the QC or bug hunter checks while making changes, before pull requests, or before
pushing to prod. This covers `node tools/qc/run.mjs` (any options) and the `qc` and `bug-hunter`
agents in `.claude/agents/`.

Run them only when the user asks for a QC pass, a bug hunt, or one of their checks in that request.

Because the checks are paused, still do by hand what they would catch:

- Bump `CACHE` in `docs/sw.js` whenever a file it caches changes, above the version on `prod`.
- Add any new file under `docs/` that the app loads to the `ASSETS` list in `docs/sw.js`.
- Keep inline scripts and inline `style=""` attributes out of the pages (the Content-Security-Policy blocks them).

To resume the checks, delete this section and the "Paused" note in the README.
