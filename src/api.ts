import { useEffect, useState } from 'react'

export type User = { id: string; role: string; full_name: string }

export async function api<T = { ok: true }>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api' + path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
    signal,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || result === null && path !== '/me') {
    throw new Error(result?.error ?? 'The service is unavailable. Try again.')
  }
  return result
}

export function useRemote<T>(path: string | null) {
  const [value, setValue] = useState<T>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(Boolean(path))
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    api<T>(path, undefined, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setValue(result)
      setError('')
      setLoading(false)
    }).catch((error: Error) => {
      if (controller.signal.aborted) return
      setError(error.message)
      setLoading(false)
    })
    return () => controller.abort()
  }, [path, revision])

  return { value, setValue, error, loading, reload: () => {
    setLoading(true)
    setRevision(revision => revision + 1)
  } }
}
