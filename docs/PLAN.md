# HATIL Product Reimagine: structural plan

## 1. Goal

A Windows desktop app (`.exe` installer) that takes **existing product photos** and **existing fabric swatches** and produces realistic images of that product in each fabric.

Why: HATIL keeps many fabrics in stock but does not build every sofa, bed or chair in every fabric. Customers need to *see* a fabric combination before ordering. If they like it, they order and the factory builds it to order. The images are a visual catalog of products that do not exist yet.

Because customers order from these images, **accuracy matters**: fabric color and pattern must match the real swatch, and the product's shape, stitching and proportions must not change.

## 2. Scope

**Version 1**
- Settings panel with two image engines: paid cloud API (paste a key) and free local model (downloaded and run on the PC).
- Local fabric library.
- Job setup: SKU, up to 5 photos tagged A1 / A2 / A3, fabrics, texture, detail photos, notes and dimensions.
- Batch generation: 3 angles for every fabric.
- Review, compare and retry.
- Export to files, history.

**Not in version 1:** user accounts, cloud hosting, mobile, macOS / Linux builds.

## 3. Technology

| Area | Choice |
| --- | --- |
| Shell | Electron |
| Interface | React + TypeScript, built with Vite (electron-vite) |
| Backend | Node.js in the Electron main process |
| Storage | SQLite for jobs and history, plain folders for images (added in later phases) |
| Image handling | `sharp` for resizing and conversion (added in later phases) |
| Packaging | electron-builder: NSIS installer + portable `.exe` |
| Build and test | GitHub Actions on `windows-latest` builds the `.exe` on every push |

## 4. Architecture

- **Main process** holds the API key, makes all API calls, runs the generation queue, and reads and writes the database and files.
- **Interface (renderer)** only shows screens and sends requests. It never sees the API key and has no direct Node or file access (`contextIsolation` on, `nodeIntegration` off, `sandbox` on).
- **Preload** exposes a small, typed `window.api` and nothing else.
- **Key storage:** encrypted with Windows' built-in protection (Electron `safeStorage`). The interface only receives "key saved, ends in ••••1234".
- **Engines:** image generation sits behind one provider interface. Cloud (OpenAI first) and Local are two implementations. More can be added later without touching the screens.

### Planned folder structure

```
hatil-product-reimagine/
├─ src/
│  ├─ main/             # backend (Node)
│  │  ├─ services/      # settings, keyvault, library, jobs, export
│  │  ├─ providers/     # provider interface, cloud/, local/
│  │  ├─ queue/         # generation queue, retries, resume
│  │  ├─ db/            # SQLite schema and migrations
│  │  └─ ipc/           # the only bridge to the UI
│  ├─ preload/          # safe API exposed to the UI
│  ├─ renderer/         # screens (React)
│  └─ shared/           # types shared by all three sides
├─ engine/              # local inference runtime (Phase 4B/4C)
├─ docs/
├─ build/               # icons, installer assets
└─ .github/workflows/   # Windows build
```

## 5. Data

- **Fabric:** code, image, thumbnail, date added, last used.
- **Job:** SKU, notes, texture, status, date.
- **Job photo:** file and its angle (A1, A2, A3 or supporting).
- **Task:** one angle for one fabric. Stores version, status, output file, error, DRAFT flag, engine used, cost estimate.
- **Settings:** engine, model, output folder, quality, concurrency, library folder.

Everything lives in the app data folder. The fabric library and output folders can be moved, including to a shared network drive.

## 6. Generation pipeline

1. Prepare inputs: resize, convert, strip metadata.
2. Build the prompt for each angle, fabric and texture, plus SKU notes and dimensions.
3. Send through the queue, a few at a time, retrying on temporary errors.
4. Save as `SKU_FabricCode_A1.jpg` in a folder per SKU.
5. Mark **DRAFT** when no real photo existed for that angle.
6. Show in the gallery. Failed images show their error and can be retried alone.

Every task is saved before it runs, so a crash or closed app never loses a batch and never charges twice.

## 7. Image engines (Settings)

**Cloud (paid API)**
- Provider, API key field (hidden by default), **Save & test**, model dropdown.
- Cost estimate shown before each batch.

**Local (free)**
- Hardware check: GPU and VRAM, with a recommendation for what fits.
- Model choice and **Download** with progress, pause, resume and integrity check.
- Model folder setting, **Delete model**, **Test generate**.
- Models are downloaded on first use and are not bundled in the installer.

**Both**
- Default engine setting; the job screen can switch engine per job.
- Automatic fallback from one engine to the other is **off** by default, so a batch never spends money unexpectedly.

### Local model notes (checked December 2026, verify before shipping)

- **License matters.** Downloadable weights are not automatically free for company use. FLUX.2 klein 4B and the Qwen-Image-Edit releases up to 2511 are listed as Apache 2.0 (commercial use allowed). FLUX.2 dev and klein 9B use a non-commercial license that needs a paid license for commercial deployment. Re-check the exact license of any model before adding it.
- **Hardware.** Needs an NVIDIA GPU with a lot of memory. klein 4B is stated at about 13 GB VRAM; Qwen-Image-Edit is a much larger model, with compressed (GGUF) versions available. Without a suitable GPU, expect very slow generation.
- **Quality is unproven for this job.** Phase 4B tests candidate models on real HATIL photos before we commit to a local engine.

## 8. Phases

Each phase ends with something you can run and test. A phase closes only when the "Done when" check passes.

| # | Phase | Done when |
| --- | --- | --- |
| 0 | **Foundation.** Repository, plan, tooling, empty app window, Windows build running. | A "hello world" `.exe` installs and opens. |
| 1 | **Shell and Settings.** Navigation, styling, settings panel for both engines (key paste, Save & test, masked display, remove key, model choice, local model download manager UI, hardware check). Live API badge. | A valid key shows Live API; a wrong key shows a clear error. |
| 2 | **Fabric library.** Drag-and-drop import, thumbnails, search by code, recently used, manage, remove. | 200+ fabrics load fast and survive restarts. |
| 3 | **Job setup.** SKU, photos with angle tags, fabric selection (max 8), texture, detail photos, notes, validation, confirmation summary with image count and cost estimate. | A complete job can be built and confirmed. |
| 4A | **Cloud engine.** Provider adapter, prompts, queue, progress, retries, resume after crash. | A real batch generates and saves all images. |
| 4B | **Local engine test.** Run candidate local models on real HATIL photos on office PCs, compare with the cloud results. | Go / no-go decision recorded. |
| 4C | **Local engine integration.** Model runs as a separate background process; download manager, GPU checks, clear errors. | A batch generates locally with no internet. |
| 5 | **Review and retry.** Gallery, enlarge, side-by-side with original photo and swatch, retry for framing / fabric / detail, versions, open folder. | A retried image keeps the earlier version. |
| 6 | **History and export.** Job history, ZIP export, CSV manifest for the website team, usage and cost totals. | Any past batch can be reopened and exported. |
| 7 | **Fidelity checks (optional).** Color-match score between swatch and result, warning when it drifts. | Off-color results are flagged. |
| 8 | **Release.** Installer and portable build, icon, optional auto-update from GitHub, optional code signing, user guide. | A non-technical staff member installs and finishes a batch alone. |

## 9. Working method

- One branch and pull request per phase (`phase-0`, `phase-1`, ...).
- GitHub Actions attaches a ready-to-run Windows `.exe` to every build; test the real app from the Actions artifact.
- Merge the pull request only after the phase's "Done when" check passes.

## 10. Assumptions

- Windows only, English interface.
- OpenAI first for the cloud engine, with the model as a setting.
- Output is square, white-background images. Final size is decided in Phase 3.
- Unsigned installer at first, so Windows shows a "Windows protected your PC" warning on first run. A code-signing certificate removes it (Phase 8, optional).
