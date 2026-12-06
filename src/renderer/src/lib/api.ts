import { useCallback, useEffect, useRef, useState } from 'react'
import type { Channels, Events } from '../../../shared/ipc.ts'

export function invoke<K extends keyof Channels>(channel: K, payload: Channels[K]['req']): Promise<Channels[K]['res']> {
  return window.api.invoke(channel, payload)
}

export function useEvent<E extends keyof Events>(event: E, handler: (payload: Events[E]) => void): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => window.api.on(event, (p) => ref.current(p)), [event])
}

export interface Async<T> {
  data: T | null
  error: string
  loading: boolean
  reload: () => void
}

// Runs an async function on mount and whenever "key" changes. Late answers from older calls are ignored.
export function useAsync<T>(fn: () => Promise<T>, key: unknown): Async<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const run = useRef(0)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const load = useCallback(() => {
    const id = ++run.current
    setLoading(true)
    setError('')
    fnRef.current().then(
      (d) => {
        if (id === run.current) {
          setData(d)
          setLoading(false)
        }
      },
      (e: unknown) => {
        if (id === run.current) {
          setError(e instanceof Error ? e.message : String(e))
          setLoading(false)
        }
      }
    )
  }, [])
  useEffect(load, [load, key])
  return { data, error, loading, reload: load }
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
