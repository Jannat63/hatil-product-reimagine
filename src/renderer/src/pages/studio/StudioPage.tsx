import { useEffect, useRef, useState } from 'react'
import { quadFor, renderLook, type DesignPart, type FabricPart, type Mask, type Point, type Raster } from '../../../../shared/exact.ts'
import { bounds, brush, emptyMask, wand } from '../../../../shared/masks.ts'
import { Banner, Btn, Card } from '../../components/ui.tsx'
import { lookCode, orderSheetHtml } from '../../../../shared/orderSheet.ts'
import { LibraryPicker } from './LibraryPicker.tsx'
import { download, rasterToDataUrl, readRaster, shareCanvas } from './raster.ts'

type Tool = 'wand' | 'brush' | 'eraser' | 'place'
interface Part {
  id: number
  kind: 'sofa' | 'pillow'
  title: string
  mask: Mask
  swatch: Raster | null
  swatchName: string
  tile: number // swatch width as % of the photo width
  fabricRot: number
  design: Raster | null
  designName: string
  center: Point | null
  size: number // design width as % of the part's width
  dRot: number
  stitch: number
  thread: string | null
  swatchCm: number | null // real width of the swatch picture
  designCm: number | null // real width of the design on the cushion
}
const COLORS = ['#e4572e', '#2e86ab', '#3bb273', '#f2b134', '#9b5de5', '#ef476f', '#118ab2']
const MAX_EDGE = 1400

const hex = (c: string): [number, number, number] => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]

function build(photo: Raster, parts: Part[], pxPerCm: number | null): Raster {
  const fabrics: FabricPart[] = []
  const designs: DesignPart[] = []
  for (const p of parts) {
    if (p.swatch) fabrics.push({ mask: p.mask, swatch: p.swatch, tilePx: p.swatchCm && pxPerCm ? p.swatchCm * pxPerCm : (photo.width * p.tile) / 100, rotationDeg: p.fabricRot })
    const b = bounds(p.mask)
    if (p.design && b) {
      const wPx = p.designCm && pxPerCm ? p.designCm * pxPerCm : ((b.maxX - b.minX + 1) * p.size) / 100
      const hPx = (wPx * p.design.height) / p.design.width
      designs.push({ mask: p.mask, design: p.design, quad: quadFor(p.center?.x ?? b.cx, p.center?.y ?? b.cy, wPx, hPx, p.dRot), stitch: p.stitch / 100, recolor: p.thread ? hex(p.thread) : undefined })
    }
  }
  return renderLook(photo, fabrics, designs)
}

export default function StudioPage(): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [photo, setPhoto] = useState<Raster | null>(null)
  const [parts, setParts] = useState<Part[]>([])
  const [sel, setSel] = useState(0)
  const [tool, setTool] = useState<Tool>('wand')
  const [tolerance, setTolerance] = useState(30)
  const [radius, setRadius] = useState(14)
  const [showResult, setShowResult] = useState(false)
  const [rev, setRev] = useState(0)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [productCm, setProductCm] = useState<number | null>(null)
  const [compare, setCompare] = useState(false)
  const [split, setSplit] = useState(50)
  const drag = useRef<Point | null>(null)
  const history = useRef<{ id: number; data: Uint8Array }[]>([])
  const nextId = useRef(1)
  const part = parts.find((p) => p.id === sel) ?? null
  const touch = (): void => setRev((r) => r + 1)

  const newPart = (kind: Part['kind'], w: number, h: number, title = 'Sofa'): Part => ({ id: nextId.current++, kind, title, mask: emptyMask(w, h), swatch: null, swatchName: '', tile: 12, fabricRot: 0, design: null, designName: '', center: null, size: 55, dRot: 0, stitch: 60, thread: null, swatchCm: null, designCm: null })
  const add = (kind: Part['kind']): void => {
    if (!photo) return
    const others = parts.filter((x) => x.kind === 'sofa').length
    const p = newPart(kind, photo.width, photo.height, others === 0 ? 'Sofa' : `Part ${others + 1}`)
    setParts((ps) => [...ps, p])
    setSel(p.id)
    setShowResult(false)
  }
  const openPhoto = async (f: File | undefined): Promise<void> => {
    if (!f) return
    const r = await readRaster(f, 3, MAX_EDGE)
    const sofa = newPart('sofa', r.width, r.height)
    setPhoto(r)
    setName((n) => n || f.name.replace(/\.[^.]+$/, ''))
    setParts([sofa])
    setSel(sofa.id)
    setShowResult(false)
    history.current = []
  }
  // A new photo (another angle or product) that starts with the same fabrics and designs, with parts still to outline.
  const nextPhoto = async (f: File | undefined): Promise<void> => {
    if (!f) return
    const r = await readRaster(f, 3, MAX_EDGE)
    const carried = parts.map((p) => ({ ...p, id: nextId.current++, mask: emptyMask(r.width, r.height), center: null }))
    setPhoto(r)
    setParts(carried)
    setSel(carried[0]?.id ?? 0)
    setShowResult(false)
    history.current = []
  }
  const change = (patch: Partial<Part>): void => {
    if (part) setParts((ps) => ps.map((p) => (p.id === part.id ? { ...p, ...patch } : p)))
  }
  const pillows = parts.filter((p) => p.kind === 'pillow')
  const refPart = parts.find((p) => p.kind === 'sofa' && bounds(p.mask))
  const refBounds = refPart ? bounds(refPart.mask) : null
  const pxPerCm = productCm && refBounds ? (refBounds.maxX - refBounds.minX + 1) / productCm : null
  const label = (p: Part): string => (p.kind === 'sofa' ? p.title || 'Part' : `P${pillows.indexOf(p) + 1}`)

  // Draw: the photo (or the result) with the outlines tinted on top.
  useEffect(() => {
    const c = canvas.current
    if (!c || !photo) return
    setBusy(showResult)
    const id = window.setTimeout(() => {
      let base = showResult ? build(photo, parts, pxPerCm) : photo
      const cut = Math.round((photo.width * split) / 100)
      if (showResult && compare) {
        const mixed = new Uint8ClampedArray(base.data)
        for (let y = 0; y < photo.height; y++) mixed.set(photo.data.subarray(y * photo.width * 3, (y * photo.width + cut) * 3), y * photo.width * 3)
        base = { ...base, data: mixed }
      }
      c.width = photo.width
      c.height = photo.height
      const img = new ImageData(photo.width, photo.height)
      for (let i = 0; i < photo.width * photo.height; i++) img.data.set([base.data[i * 3], base.data[i * 3 + 1], base.data[i * 3 + 2], 255], i * 4)
      if (!showResult)
        parts.forEach((p, k) => {
          const col = hex(COLORS[k % COLORS.length])
          const a = p.id === sel ? 0.55 : 0.3
          for (let i = 0; i < p.mask.data.length; i++)
            if (p.mask.data[i]) for (let ch = 0; ch < 3; ch++) img.data[i * 4 + ch] = img.data[i * 4 + ch] * (1 - a) + col[ch] * a
        })
      const ctx = c.getContext('2d') as CanvasRenderingContext2D
      ctx.putImageData(img, 0, 0)
      if (showResult && compare) {
        ctx.fillStyle = '#fff'
        ctx.fillRect(cut - 1, 0, 2, photo.height)
      }
      if (!showResult && part?.center) {
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 2
        ctx.strokeRect(part.center.x - 6, part.center.y - 6, 12, 12)
      }
      setBusy(false)
    }, 20)
    return () => window.clearTimeout(id)
  }, [photo, parts, sel, showResult, rev, part?.center, pxPerCm, compare, split])

  const at = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: ((e.clientX - r.left) * (photo?.width ?? 1)) / r.width, y: ((e.clientY - r.top) * (photo?.height ?? 1)) / r.height }
  }
  const down = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!photo || !part || showResult) return
    const p = at(e)
    if (tool === 'place') return change({ center: p })
    history.current = [...history.current.slice(-19), { id: part.id, data: new Uint8Array(part.mask.data) }]
    if (tool === 'wand') wand(photo, part.mask, p.x, p.y, tolerance)
    else {
      drag.current = p
      brush(part.mask, p.x, p.y, p.x, p.y, radius, tool === 'eraser')
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    touch()
  }
  const move = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!drag.current || !part) return
    const p = at(e)
    brush(part.mask, drag.current.x, drag.current.y, p.x, p.y, radius, tool === 'eraser')
    drag.current = p
    touch()
  }
  const undo = (): void => {
    const h = history.current.pop()
    const target = parts.find((p) => p.id === h?.id)
    if (h && target) {
      target.mask.data.set(h.data)
      touch()
    }
  }
  const copyToAll = (): void => {
    if (!part || part.kind !== 'pillow') return
    setParts((ps) => ps.map((p) => (p.kind === 'pillow' && p.id !== part.id ? { ...p, swatch: part.swatch, swatchName: part.swatchName, tile: part.tile, fabricRot: part.fabricRot, design: part.design, designName: part.designName, size: part.size, dRot: part.dRot, stitch: part.stitch, thread: part.thread, center: null } : p)))
  }
  const save = (): void => {
    canvas.current?.toBlob((b) => {
      if (!b) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(b)
      a.download = 'reweave-result.png'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    })
  }
  const rows = parts.map((p) => ({ part: label(p), fabric: p.swatchName || 'not changed', fabricCm: p.swatchCm, design: p.design ? p.designName : 'none', designSize: p.design ? (p.designCm && pxPerCm ? `${p.designCm} cm wide` : `${p.size}% of the pillow`) : '-', thread: p.design ? (p.thread ?? 'as in the file') : '-' }))
  const code = lookCode({ name, rows, productCm })
  const safe = (name || 'look').replace(/[^\w.-]+/g, '-').slice(0, 40)
  const saveSheet = (): void => {
    if (!photo) return
    const html = orderSheetHtml({ name, code, date: new Date().toLocaleDateString(), sofaCm: productCm, rows, before: rasterToDataUrl(photo, 'image/jpeg', 0.85), after: rasterToDataUrl(build(photo, parts, pxPerCm), 'image/jpeg', 0.85) })
    download(new Blob([html], { type: 'text/html' }), `${safe}-${code}.html`)
  }
  const saveShare = (): void => {
    if (!photo) return
    const lines = [`${name || 'Product'} · ${code}`, ...parts.filter((p) => p.swatchName).map((p) => `${label(p)}: ${p.swatchName.replace(/\.[^.]+$/, '')}${p.design ? ` + ${p.designName.replace(/\.[^.]+$/, '')} embroidery` : ''}`)]
    shareCanvas(photo, build(photo, parts, pxPerCm), lines).toBlob((b) => b && download(b, `${safe}-${code}.png`))
  }
  const slider = (name: string, v: number, min: number, max: number, set: (n: number) => void): React.JSX.Element => (
    <label className="field">
      <span className="field-label">{name}: {v}</span>
      <input type="range" min={min} max={max} value={v} onChange={(e) => set(Number(e.target.value))} />
    </label>
  )
  const outlined = (p: Part): boolean => bounds(p.mask) !== null

  return (
    <div>
      <h2>Parts studio</h2>
      <Banner tone="info">Outline the sofa and each pillow, give each its own fabric, and put an embroidery design on the pillows. Nothing is sent anywhere and no model is needed.</Banner>
      <label className="field">
        <span className="field-label">1. Product photo</span>
        <input type="file" accept="image/*" onChange={(e) => void openPhoto(e.target.files?.[0])} />
      </label>
      {photo && (
        <label className="field">
          <span className="field-label">Another photo of this product, keeping the same fabrics and designs (you outline the parts again)</span>
          <input type="file" accept="image/*" onChange={(e) => void nextPhoto(e.target.files?.[0])} />
        </label>
      )}
      {photo && (
        <div className="grid-2">
          <label className="field"><span className="field-label">Product name or code</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field"><span className="field-label">Sofa width in cm (optional: for true-size patterns)</span><input type="number" min={30} max={600} value={productCm ?? ''} onChange={(e) => setProductCm(e.target.value ? Number(e.target.value) : null)} />{productCm && !refBounds && <small className="muted">Outline the sofa to use this.</small>}</label>
        </div>
      )}
      {photo && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <Btn kind={showResult ? 'secondary' : 'primary'} onClick={() => setShowResult(false)}>Outline parts</Btn>
              <Btn kind={showResult ? 'primary' : 'secondary'} onClick={() => setShowResult(true)}>{busy && showResult ? 'Working…' : 'Show result'}</Btn>
              {showResult && <Btn onClick={save}>Save picture</Btn>}
            </div>
            {showResult && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                <label className="check"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> Compare with original</label>
                {compare && <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} aria-label="Before and after divider" />}
                <Btn onClick={saveShare}>Share picture</Btn>
                <Btn onClick={saveSheet}>Order sheet</Btn>
                <small className="muted">Look {code}</small>
              </div>
            )}
            <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={() => (drag.current = null)} style={{ maxWidth: '100%', cursor: showResult ? 'default' : 'crosshair', borderRadius: 8 }} />
          </div>
          <div>
            <Card title={`2. Parts · ${pillows.length} pillow${pillows.length === 1 ? '' : 's'}`}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {parts.map((p, k) => (
                  <Btn key={p.id} kind={p.id === sel ? 'primary' : 'secondary'} onClick={() => setSel(p.id)}>
                    <span style={{ color: COLORS[k % COLORS.length] }}>●</span> {label(p)}{outlined(p) ? '' : ' (empty)'}
                  </Btn>
                ))}
                <Btn onClick={() => add('pillow')}>+ Pillow</Btn>
                <Btn onClick={() => add('sofa')}>+ Wood, legs or other part</Btn>
                {part && parts.length > 1 && <Btn kind="quiet" onClick={() => { setParts((ps) => ps.filter((p) => p.id !== part.id)); setSel(parts.find((p) => p.id !== part.id)?.id ?? 0) }}>Remove {label(part)}</Btn>}
              </div>
            </Card>
            {part && (
              <>
                <Card title={`3. Outline ${label(part)}`}>
                  {part.kind === 'sofa' && <label className="field"><span className="field-label">Part name</span><input value={part.title} onChange={(e) => change({ title: e.target.value })} /></label>}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {(['wand', 'brush', 'eraser'] as const).map((t) => <Btn key={t} kind={tool === t ? 'primary' : 'secondary'} onClick={() => setTool(t)}>{t === 'wand' ? 'Click to select' : t === 'brush' ? 'Brush' : 'Eraser'}</Btn>)}
                    {part.design && <Btn kind={tool === 'place' ? 'primary' : 'secondary'} onClick={() => setTool('place')}>Place design</Btn>}
                    <Btn onClick={undo}>Undo</Btn>
                    <Btn kind="quiet" onClick={() => { part.mask.data.fill(0); touch() }}>Clear</Btn>
                  </div>
                  {tool === 'wand' ? slider('Colour range', tolerance, 5, 90, setTolerance) : slider('Brush size', radius, 2, 60, setRadius)}
                  <p className="muted">Click the part to select the area of similar colour. Click again, or use the brush, to add what was missed. The eraser removes.</p>
                </Card>
                <Card title={`4. Fabric for ${label(part)}`}>
                  <input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readRaster(f, 3, 512).then((r) => change({ swatch: r, swatchName: f.name })) }} />
                  <LibraryPicker kind="fabric" current={part.swatch} currentName={part.swatchName} onPick={(r, n) => change({ swatch: r, swatchName: n })} />
                  {part.swatch && (<>{pxPerCm ? <label className="field"><span className="field-label">Swatch picture width in real cm</span><input type="number" min={1} max={300} value={part.swatchCm ?? ''} onChange={(e) => change({ swatchCm: e.target.value ? Number(e.target.value) : null })} /></label> : slider('Swatch width (% of photo)', part.tile, 2, 60, (n) => change({ tile: n }))}{slider('Weave direction (°)', part.fabricRot, -90, 90, (n) => change({ fabricRot: n }))}</>)}
                </Card>
                {part.kind === 'pillow' && (
                  <Card title={`5. Embroidery on ${label(part)}`}>
                    <input type="file" accept="image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readRaster(f, 4, 600).then((r) => change({ design: r, designName: f.name })) }} />
                    <p className="muted">Use a PNG with a transparent background.</p>
                    <LibraryPicker kind="design" current={part.design} currentName={part.designName} onPick={(r, n) => change({ design: r, designName: n })} />
                    {part.design && (<>
                      {pxPerCm ? <label className="field"><span className="field-label">Design width in real cm</span><input type="number" min={1} max={200} value={part.designCm ?? ''} onChange={(e) => change({ designCm: e.target.value ? Number(e.target.value) : null })} /></label> : null}
                      {part.designCm && pxPerCm ? null : slider('Design size (% of pillow)', part.size, 10, 150, (n) => change({ size: n }))}
                      {slider('Rotation (°)', part.dRot, -180, 180, (n) => change({ dRot: n }))}
                      {slider('Thread texture', part.stitch, 0, 100, (n) => change({ stitch: n }))}
                      <label className="check"><input type="checkbox" checked={part.thread !== null} onChange={(e) => change({ thread: e.target.checked ? '#c9a24a' : null })} /> One thread colour {part.thread && <input type="color" value={part.thread} onChange={(e) => change({ thread: e.target.value })} />}</label>
                      <Btn onClick={() => change({ center: null })}>Centre the design</Btn>{' '}
                      <Btn onClick={copyToAll}>Use this on all pillows</Btn>
                    </>)}
                  </Card>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
