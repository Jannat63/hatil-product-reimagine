# HATIL Product Reimagine

Windows desktop app that replaces the fabric on existing product photos, so customers can see made-to-order fabric combinations before the factory builds them.

The full plan is in [`docs/PLAN.md`](docs/PLAN.md). Work happens phase by phase.

## Status

| Phase | Name | Status |
| --- | --- | --- |
| 0 | Foundation | In review |
| 1 | Shell and Settings | Next |
| 2-8 | See the plan | Planned |

## Get the Windows app

Every push builds the app on GitHub. Open the **Actions** tab, pick the latest run of **Build Windows app**, and download the `HATIL-Product-Reimagine-windows` artifact. It contains:

- `HATIL-Product-Reimagine-Setup-<version>.exe`: installer
- `HATIL-Product-Reimagine-Portable-<version>.exe`: runs without installing

The app is not code-signed yet, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.

## Develop

Needs Node.js 24 or newer.

```bash
npm install
npm run dev        # run the app with hot reload
npm run typecheck  # TypeScript checks
npm run build      # build the app into ./out
npm run dist       # build the Windows installer and portable exe into ./release (run on Windows)
```

## Security basics

- The interface runs sandboxed with no Node access; it can only call the small API in `src/preload`.
- API keys are handled only in the main process and stored encrypted (from Phase 1).
- Never commit keys or tokens. `.env` files are git-ignored.
