export interface SheetRow { part: string; fabric: string; fabricCm: number | null; design: string; designSize: string; thread: string }
export interface SheetInput { name: string; code: string; date: string; before: string; after: string; sofaCm: number | null; rows: SheetRow[]; contact?: string; logo?: string; customer?: string; delivery?: string; notes?: string }

export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

// A short code that is the same for the same choices, so a customer and the factory can refer to one look.
export function lookCode(payload: unknown): string {
  const text = JSON.stringify(payload)
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0
  return `LK-${h.toString(36).toUpperCase().padStart(7, '0').slice(-6)}`
}

export function orderSheetHtml(i: SheetInput): string {
  const rows = i.rows
    .map((r) => `<tr><td>${esc(r.part)}</td><td>${esc(r.fabric)}${r.fabricCm ? ` (swatch ${r.fabricCm} cm wide)` : ''}</td><td>${esc(r.design)}</td><td>${esc(r.designSize)}</td><td>${esc(r.thread)}</td></tr>`)
    .join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(i.name || 'Order sheet')} ${esc(i.code)}</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#222}h1{font-size:22px;margin:0}small{color:#666}
.pics{display:flex;gap:16px;margin:16px 0}.pics figure{margin:0;flex:1}.pics img{width:100%;border-radius:6px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:6px 8px;text-align:left}th{background:#f3f3f3}
@media print{body{margin:10mm}}</style></head><body>
${i.logo ? `<img src="${esc(i.logo)}" alt="" style="max-height:48px;float:right">` : ''}<h1>${esc(i.name || 'Order sheet')}</h1>${i.contact ? `<div><small>${esc(i.contact)}</small></div>` : ''}<small>Look ${esc(i.code)} · ${esc(i.date)}${i.sofaCm ? ` · sofa width ${i.sofaCm} cm` : ''}</small>
<div class="pics"><figure><img src="${esc(i.before)}" alt="Before"><figcaption>Before</figcaption></figure><figure><img src="${esc(i.after)}" alt="After"><figcaption>After</figcaption></figure></div>
<table><thead><tr><th>Part</th><th>Fabric</th><th>Embroidery design</th><th>Design size</th><th>Thread</th></tr></thead><tbody>${rows}</tbody></table>
${i.customer || i.delivery ? `<p><b>Customer:</b> ${esc(i.customer ?? '')} &nbsp; <b>Delivery:</b> ${esc(i.delivery ?? '')}</p>` : ''}${i.notes ? `<p><b>Notes:</b> ${esc(i.notes).replace(/\n/g, '<br>')}</p>` : ''}
<p><small>A picture made on a screen is a guide. Colours can look different on paper and on other screens. Confirm with a physical sample.</small></p></body></html>`
}
