# Third-party software

Reweave includes or downloads the following. Each keeps its own licence.

## Shipped with the app
- Electron (MIT), https://www.electronjs.org
- sharp 0.35.6 (Apache-2.0), image processing
- yauzl 2.10.0 (MIT), reads zip files
- electron-updater 6.8.11 (MIT), checks for new versions
- yazl 3.3.1 (MIT)
- React and the other interface libraries in package.json; run `npm ls --omit=dev --all` for the full list.

## Downloaded by the user on request
- stable-diffusion.cpp (MIT), the local engine: https://github.com/leejet/stable-diffusion.cpp
- Image models and text models for the local engine. Each model has its own licence on its Hugging Face page; read it before you use pictures commercially.

Cloud services (OpenAI, Google, Black Forest Labs, Cloudflare and others) are used through the user's own account and are covered by those providers' terms.
