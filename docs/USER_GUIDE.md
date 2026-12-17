# Reweave user guide

## 1. First start

1. Open **Settings → Image engine**. Choose how pictures are made:
   - **Cloud API** — pick the service, paste its key, press **Save & test**. Reweave recognises most keys by their shape and switches the service for you. Press **Test generation** to make one small sample picture and see that everything works (a paid service may charge a few cents).
   - **Local model (free)** — see section 6.
2. Open **Settings → Output & storage** and choose the picture format (WebP is the default), quality and size, and the folders for finished pictures and the fabric library.

## 2. The fabric library

Open **Fabrics**. Drop fabric pictures anywhere on the page, or press **Add fabrics…**. The file name becomes the fabric code (`HF-217.jpg` → HF-217). Fabrics can be searched, renamed and removed.

**Out of stock.** Each fabric has an *In stock* switch. Switch it off when the factory cannot make products in that fabric. You can select several fabrics and mark them together. Out-of-stock fabrics are dimmed and, when you pick fabrics for a batch, they need an extra click and are warned about in the summary.

**Sharing the library with your team** — see section 7.

## 3. Making a batch (Studio)

1. **Product** — type the product name or SKU. Add 1 to 5 photos of the real product and tag each with its angle (A1 front three-quarter, A2 straight front, A3 rear three-quarter). File names like `Front`, `Side`, `Back` are tagged for you.
2. **Fabrics** — choose from the library, or add swatch files directly. Up to 8 per batch.
3. **Options** — fabric texture (soft, natural, detailed), picture format and size, and which engine makes the pictures. Detail photos and dimensions are optional.
4. Press **Review batch setup**. Reweave lists anything missing, which angles are matched to photos and which will be **DRAFT** reconstructions, and the cost estimate. Press **Generate batch**.

Pictures appear as they finish. Click one to see it large, compare it with the original photo and swatch, switch between versions and save a copy (in any format).

**Drafts.** An angle without its own photo is rebuilt from the other photos and marked DRAFT. Always check drafts against the real product before using them on a website.

**A "Check" label** means Reweave's automatic check noticed that the fabric colour or the product outline looks different from the swatch or photo. It is a hint, not a verdict. Compare the picture with the swatch.

## 4. Retrying

Under the results press **Adjust size or framing**, **Retry the fabric** or **Fix a product detail**. Choose the pictures, describe the change, and press **Regenerate**. Nothing is preselected, so nothing is billed by accident. Earlier versions are kept.

## 5. Saving and exporting

Finished pictures are saved automatically into `<output folder>/<product>/`, with a `manifest.csv` listing every picture (opens in Excel). **Export…** makes a ZIP in the format you choose. Converting always starts from a lossless original, so changing format never loses quality twice. **History** reopens any past batch.

## 6. The free local model

**Settings → Local models** guides you through three steps:

1. **Engine program** — downloads a small open-source program (stable-diffusion.cpp) and checks its checksum. Choose *NVIDIA (CUDA)* for NVIDIA cards, otherwise *Any GPU (Vulkan)*.
2. **Models** — shows each model with its license, exact files, sizes and sources. Download shows progress and can be paused or resumed; every file is checked against its published checksum. Some models need a free Hugging Face token (**Download access**).
3. **Run** — press **Start engine**, then **Test generation**.

A free model needs a capable graphics card and large downloads, and its quality for fabric changes should be tested on your own product photos before you rely on it.

## 7. Sharing with a team

**Settings → Team sharing** explains both ways:

- **Shared folder** (simplest): put the library on a network drive and choose that same folder on every computer. Stock changes show up within seconds.
- **Team server** (for people in different places): host the small server in the `server` folder once ([guide](../server/README.md)), then enter its address and the team token on each computer. Every computer keeps a local copy, so it keeps working offline and catches up later.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| "API key needed" | Settings → Image engine, paste the key and press Save & test. |
| "The key is accepted, but is not allowed to list models" | Type the model name yourself. Generation will confirm it works. |
| "No credit / billing" | Add credit or enable billing in your provider's dashboard. |
| A batch stopped after the first picture | The key or account was rejected. The rest were not started, to avoid wasted requests. Fix it and press Try again. |
| Local engine will not start | Open **Show engine messages** in Settings → Local models for the reason. Try the Vulkan engine, turn on *Save video memory*, or choose the compact model. |
| Windows says "protected your PC" | The app is not code-signed yet: More info → Run anyway. |

## Parts studio: sofa fabric and pillow embroidery
Open **Parts** in the left menu. It works on this PC with no model and no internet.
1. Choose a product photo. Optionally type the sofa's real width in cm, to show patterns at their true size.
2. Add a part for each pillow with **+ Pillow**. Add wood, legs or anything else with **+ Wood, legs or other part**.
3. Select a part, then outline it: **Click to select** picks the area of similar colour (raise or lower *Colour range*), **Brush** adds what was missed and **Eraser** removes. **Undo** reverses the last stroke.
4. Give each part its own fabric swatch. Give each pillow an embroidery design: a PNG with a transparent background. Use **Save to library** to reuse a fabric or design later.
5. **Show result** previews the picture. Tick **Compare with original** to slide between before and after.
6. **Save picture**, **Share picture** (before and after with the look code) or **Order sheet** (a page you can print or save as PDF, for the factory).

**Outlining tips:** zoom with the slider, press W, B or E for wand, brush or eraser, and [ or ] to change the brush size. Hold Shift while clicking with the wand to take an area away. **Grow**, **Shrink**, **Smooth edges**, **Fill holes** and **Invert** tidy an outline. Ctrl+Z undoes.

**Matching the photo:** for each fabric you can change fold strength, brightness and warmth, and tick *Hide seams* if copies of the swatch show lines. Designs can be flipped. Under *Shop and order details* you can add your contact line, logo, customer, delivery date and notes; they appear on the share picture and order sheet.

To make the same look on another angle, use *Another photo of this product*: fabrics and designs carry over and you outline the parts again.

## Free cloud pictures (Cloudflare)
In **Settings, Image engine**, choose *Cloudflare Workers AI*. Create a free Cloudflare account, copy your Account ID and an API token with Workers AI permission, and paste both. The free daily allowance is about 80 pictures.
