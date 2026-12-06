import type { JobPreview } from '../../../../shared/types.ts'
import { Badge, Banner, Btn } from '../../components/ui.tsx'

export function SummaryDialog({ preview, busy, error, onBack, onGenerate }: { preview: JobPreview; busy: boolean; error: string; onBack: () => void; onGenerate: () => void }): React.JSX.Element {
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Confirm generation" onClick={onBack}>
      <div className="lightbox-body summary" onClick={(e) => e.stopPropagation()}>
        <div>
          <p className="eyebrow">BATCH SETUP</p>
          <h2>Confirm generation</h2>
        </div>
        {preview.errors.length > 0 && (
          <Banner tone="bad">
            <strong>Fix these first:</strong>
            <ul className="result-list">
              {preview.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Banner>
        )}
        {preview.warnings.length > 0 && (
          <Banner tone="warn">
            <ul className="result-list tight">
              {preview.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </Banner>
        )}
        <dl className="facts">
          <div><dt>Product</dt><dd>{preview.sku || '—'}</dd></div>
          <div><dt>Images</dt><dd>{preview.imageCount} images across {preview.fabricLabels.length} fabric{preview.fabricLabels.length === 1 ? '' : 's'}</dd></div>
          <div><dt>Fabrics</dt><dd>{preview.fabricLabels.join(', ') || '—'}</dd></div>
          <div><dt>Made by</dt><dd>{preview.engineLabel}</dd></div>
          {preview.angles.map((a) => (
            <div key={a.angle}>
              <dt>{a.angle}</dt>
              <dd>
                {a.photoName ?? 'no photo'} {a.draft ? <Badge tone="warn">DRAFT · reconstructed</Badge> : <Badge tone="ok">Matched</Badge>}
              </dd>
            </div>
          ))}
          <div><dt>Cost</dt><dd>{preview.costNote}</dd></div>
        </dl>
        {error && <Banner tone="bad">{error}</Banner>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Btn onClick={onBack} disabled={busy}>Back</Btn>
          <Btn kind="primary" disabled={!preview.ok || busy} onClick={onGenerate}>
            {busy ? 'Starting…' : 'Generate batch'}
          </Btn>
        </div>
      </div>
    </div>
  )
}
