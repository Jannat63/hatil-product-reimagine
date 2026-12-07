import { useState } from 'react'
import type { EngineKind, TestGenerateResult } from '../../../../shared/types.ts'
import { Banner, Btn } from '../../components/ui.tsx'
import { errorText, invoke } from '../../lib/api.ts'

// Makes one picture from a built-in drawing, to prove that the chosen engine really works.
export function TestGenerate({ engine, disabled }: { engine: EngineKind; disabled?: boolean }): React.JSX.Element {
  const [phase, setPhase] = useState<'idle' | 'confirm' | 'running'>('idle')
  const [result, setResult] = useState<TestGenerateResult | null>(null)
  const [error, setError] = useState('')

  const run = async (): Promise<void> => {
    setPhase('running')
    setResult(null)
    setError('')
    try {
      setResult(await invoke('engine:testGenerate', { engine }))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPhase('idle')
    }
  }

  return (
    <div className="test-gen">
      <div className="row wrap">
        {phase === 'idle' && (
          <Btn disabled={disabled} onClick={() => (engine === 'cloud' ? setPhase('confirm') : void run())}>
            Test generation
          </Btn>
        )}
        {phase === 'confirm' && (
          <Banner tone="warn">
            This makes <strong>one real image</strong> at the lowest quality from a built-in drawing of a sofa. Paid services may charge a few cents for it.{' '}
            <Btn small kind="primary" onClick={() => void run()}>Make the test image</Btn>{' '}
            <Btn small kind="quiet" onClick={() => setPhase('idle')}>Cancel</Btn>
          </Banner>
        )}
        {phase === 'running' && <span className="muted">Making a test image… {engine === 'local' ? 'The first one can take a few minutes while the model loads.' : ''}</span>}
      </div>
      {error && <Banner tone="bad">{error}</Banner>}
      {result && (
        <>
          <Banner tone={result.ok ? 'ok' : 'bad'}>
            <strong>{result.engineLabel}:</strong> {result.message}
          </Banner>
          {result.sampleDataUrl && (
            <div className="test-pair">
              <figure>
                <img src={result.sampleDataUrl} alt="The built-in sample drawing that was sent" />
                <figcaption>Sent: a simple drawing + a red swatch</figcaption>
              </figure>
              {result.imageDataUrl && (
                <figure>
                  <img src={result.imageDataUrl} alt="The image the engine made" />
                  <figcaption>Result{result.ms ? ` · ${(result.ms / 1000).toFixed(1)}s` : ''}</figcaption>
                </figure>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
