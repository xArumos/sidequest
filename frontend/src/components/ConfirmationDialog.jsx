import { useEffect, useId, useRef } from 'react'

export default function ConfirmationDialog({ title, onCancel, busy, initialFocus, children }) {
  const dialog = useRef(null)
  const heading = useId()
  useEffect(() => {
    const modal = dialog.current
    modal.showModal()
    initialFocus.current?.focus()
    return () => modal.close()
  }, [initialFocus])
  return <dialog ref={dialog} className="card-panel confirmation-dialog" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel() }}>
    <h2 id={heading}>{title}</h2>
    {children}
  </dialog>
}
