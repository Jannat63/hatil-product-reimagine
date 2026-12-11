# Reweave: build plan and status

## What it is

A Windows desktop app that turns existing product photos into pictures of the same product in any fabric, so customers can choose a fabric combination before the factory builds the product (made to order).

## Architecture

- **Electron** shell, **React + TypeScript** interface, Node.js backend in the main process. The interface is sandboxed and only calls the typed API in `src/preload`.
- **Image engines**: one OpenAI-compatible client for cloud services and for the local engine, plus adapters for Google Gemini and Black Forest Labs. The local engine is stable-diffusion.cpp's server, installed and run by the app.
- **Storage**: SQLite (`node:sqlite`) for jobs and history; plain folders for pictures and the fabric library (shareable on a network drive, never a shared database).
- **Team server**: optional zero-dependency Node server in `server/` that syncs the library and stock status.
- Keys are encrypted with Windows DPAPI (`safeStorage`) and never reach the interface.

## Status

| # | Phase | Status |
| --- | --- | --- |
| 0 | Foundation, Windows build | Done |
| 1 | Settings: cloud providers, key detection, local model download manager, engine runner | Done |
| 2 | Fabric library, stock status, shared folder | Done |
| 3 | Job setup | Done |
| 4A | Generation engine: queue, retries, cancel, crash safety, cost tracking | Done |
| 4B/4C | Local engine: test generation, managed install and run | Built; needs a real test on target PCs |
| 5 | Review and retry | Done |
| 6 | History, export (ZIP, CSV manifest), output formats, team sync | Done |
| 7 | Fidelity checks (colour and outline hints) | Done |
| 8 | Release packaging, user guide | Done |

## Not verifiable without real hardware or accounts

- Installing and running the packaged app on a real Windows PC (CI runs a smoke test of the packaged app on Windows).
- Picture quality from real cloud accounts and from real local models. Test with your own photos first.
- Downloading real model files from Hugging Face (file lists, sizes and checksums are read live, and the download manager is tested against stand-in servers).

## Tests

`npm test` runs ~110 unit and integration tests, including a real team server with simulated computers. `npm run e2e` drives the real app window against stand-in servers.
