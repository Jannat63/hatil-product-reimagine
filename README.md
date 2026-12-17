# Reweave

**See every fabric on every product.** Reweave is a Windows desktop app that turns the product photos you already have into pictures of the same product in any fabric, so customers can choose a combination before the factory builds it.

- Add 1 to 5 photos of a product (front, side, back) and choose up to 8 fabrics from your fabric library.
- Reweave makes the front three-quarter, straight front and rear three-quarter picture for every fabric.
- Use a paid or trial cloud service (OpenAI, Google Gemini, Black Forest Labs, or any OpenAI-compatible address), **or** a free model that runs on your own PC.
- Save pictures as **WebP, JPEG, PNG or AVIF**, at the size and quality you want.
- Keep a **fabric library** with out-of-stock marking that your whole team sees, through a shared folder or an optional team server.

Start with the [user guide](docs/USER_GUIDE.md). Developers: see [docs/PLAN.md](docs/PLAN.md) and [server/README.md](server/README.md).

## Get the Windows app

Every push builds the app on GitHub. Open the **Actions** tab, pick the latest run of **Build and test**, and download the `Reweave-windows` artifact:

- `Reweave-Setup-<version>.exe` — installer
- `Reweave-Portable-<version>.exe` — runs without installing

Tagged releases (`v1.0.0`, and so on) are published under **Releases**. The app is not code-signed yet, so Windows may show "Windows protected your PC": choose **More info**, then **Run anyway**.

## Develop

Needs Node.js 24 or newer.

```bash
npm install
npm run dev        # run the app with hot reload
npm run typecheck  # TypeScript checks
npm test           # unit and integration tests
npm run build      # build the app into ./out
npm run e2e        # drive the real app window (needs a display; use xvfb-run on Linux)
npm run dist       # build the Windows installer and portable exe into ./release (run on Windows)
```

## Security basics

- The interface is sandboxed with no Node access; it can only call the small API in `src/preload`.
- API keys are handled only in the main process and stored encrypted with Windows' built-in protection.
- Never commit keys or tokens. `.env` files are git-ignored.

---
Created by [Ahsan Jannat](https://github.com/Jannat63).
