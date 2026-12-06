import { Card } from '../components/ui.tsx'

export default function Placeholder({ title, phase, text }: { title: string; phase: number; text: string }): React.JSX.Element {
  return (
    <div className="page">
      <h1>{title}</h1>
      <Card eyebrow={`COMING IN PHASE ${phase}`} title={title}>
        <p className="muted">{text}</p>
      </Card>
    </div>
  )
}
