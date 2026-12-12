import { ImageIcon } from 'lucide-react'
import type { Angle, FileInfo } from '../../../../shared/types.ts'
import { ANGLES } from '../../../../shared/types.ts'
import { pickBase } from '../../../../shared/jobs.ts'
import { Badge } from '../../components/ui.tsx'

export interface PlanFabric {
  key: string
  label: string
  thumb: string
}

// A preview of the batch before anything is made: which photo each picture will start from.
export function PlanBoard({ photos, fabrics }: { photos: { info: FileInfo; angle: Angle | null }[]; fabrics: PlanFabric[] }): React.JSX.Element {
  const tagged = photos.map((p) => ({ angle: p.angle }))
  const rows = fabrics.length > 0 ? fabrics : [{ key: 'none', label: 'Choose fabrics to see the plan', thumb: '' }]
  return (
    <div className="batch" aria-label="Batch plan">
      {rows.map((f) => (
        <section key={f.key} className="fabric-row">
          <h3>
            {f.thumb && <img className="fabric-dot" src={f.thumb} alt="" />}
            {f.label}
          </h3>
          <div className="plan-grid">
            {ANGLES.map((a) => {
              const pick = pickBase(a.code, tagged)
              const photo = pick ? photos[pick.index] : null
              return (
                <div key={a.code} className="ghost">
                  {photo?.info.thumb ? <img src={photo.info.thumb} alt="" /> : (
                    <div className="ghost-empty"><ImageIcon size={26} strokeWidth={1.4} aria-hidden="true" /></div>
                  )}
                  {f.thumb && <img className="swatch-pip" src={f.thumb} alt="" />}
                  <div className="ghost-cap">
                    <span>
                      <strong>{a.code}</strong> · {a.name}
                    </span>
                    {photo ? pick?.draft ? <Badge tone="warn">Draft</Badge> : <Badge tone="ok">Matched</Badge> : <Badge>No photo</Badge>}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
