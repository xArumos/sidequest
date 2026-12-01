import { useCallback, useEffect, useState } from 'react'

// Loads data with `load(signal)` whenever `deps` change. Returns the latest
// result, the error from the latest attempt, and reload() for after a write.
// An older request still in flight is aborted, so a slow reply can never overwrite a newer one.
export function useApi(load, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true })
  const [reloadCount, setReloadCount] = useState(0)
  // Callers pass a fresh inline `load` on every render, so it is memoized by the
  // caller's own `deps` instead. oxlint can't check a non-literal dependency list and
  // warns here; that is expected.
  const run = useCallback(load, deps)
  useEffect(() => {
    const controller = new AbortController()
    // Keep the previous data on screen while reloading; only the loading flag changes.
    setState(previous => ({ ...previous, error: null, loading: true }))
    run(controller.signal).then(
      data => { if (!controller.signal.aborted) setState({ data, error: null, loading: false }) },
      error => { if (!controller.signal.aborted) setState({ data: null, error, loading: false }) },
    )
    return () => controller.abort()
  }, [run, reloadCount])
  const reload = useCallback(() => setReloadCount(value => value + 1), [])
  return { ...state, reload }
}
