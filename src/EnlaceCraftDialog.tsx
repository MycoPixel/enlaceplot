import { useCallback, useEffect, useRef, useState } from 'react'
import { Glyph } from './Glyph'
import { t, useLang } from './i18n'
import { centreView, editorUrl, hasDrawing, needsPicture, PNG_SCALE, svgToDrawing } from './enlacecraft'
import type { EditorStart, EnlaceCraftDrawing } from './enlacecraft'

const READY_TIMEOUT_MS = 20_000

type Reply = { enlacecraft?: number; id?: number; event?: string; ok?: boolean; result?: unknown; error?: string }

/** The EnlaceCraft editor in a full-window dialog. Mount it only while it is open. */
export function EnlaceCraftDialog({
  start,
  editing,
  onClose,
  onDone,
}: {
  start: EditorStart
  editing: boolean
  onClose: () => void
  onDone: (drawing: EnlaceCraftDrawing) => void
}) {
  useLang()
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const pending = useRef(new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>())
  const nextId = useRef(1)
  /** Changes that arrive after this time are the person's own, not the initial load. */
  const dirtyFrom = useRef(Infinity)
  const dirty = useRef(false)
  const startRef = useRef(start)
  const [url] = useState(() => editorUrl(window.location.origin))
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const call = useCallback(
    (op: string, args?: Record<string, unknown>) =>
      new Promise<unknown>((resolve, reject) => {
        const id = nextId.current++
        const timer = window.setTimeout(() => {
          pending.current.delete(id)
          reject(new Error(t('EnlaceCraft did not answer.')))
        }, 15_000)
        pending.current.set(id, {
          resolve: (v) => {
            window.clearTimeout(timer)
            resolve(v)
          },
          reject: (e) => {
            window.clearTimeout(timer)
            reject(e)
          },
        })
        frame.current?.contentWindow?.postMessage({ enlacecraft: 1, id, op, args }, new URL(url).origin)
      }),
    [url],
  )

  useEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal()
  }, [])

  useEffect(() => {
    const origin = new URL(url).origin
    let loaded = false
    const slow = window.setTimeout(() => {
      if (!loaded) setError(t('EnlaceCraft is taking too long to load. Check your connection.'))
    }, READY_TIMEOUT_MS)

    const onMessage = async (e: MessageEvent<Reply>) => {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow || e.data?.enlacecraft !== 1) return
      const msg = e.data
      if (msg.event === 'change') {
        if (Date.now() > dirtyFrom.current) dirty.current = true
      } else if (msg.event === 'ready' && !loaded) {
        loaded = true
        window.clearTimeout(slow)
        setError(null)
        try {
          // A light theme keeps the exported lines dark on the figure.
          await call('setTheme', { theme: 'light' })
          const first = startRef.current
          if (first) await call('set', first)
          if (first?.format === 'smiles' && frame.current) {
            const { json } = (await call('export', { format: 'json' })) as { json: string }
            // The canvas is what is left of the frame beside the tool palette and under the top bars.
            const centred = centreView(json, frame.current.clientWidth - 200, frame.current.clientHeight - 140)
            if (centred) await call('set', { format: 'json', text: centred })
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
          return
        }
        dirtyFrom.current = Date.now() + 500
        setReady(true)
      } else if (typeof msg.id === 'number') {
        const waiting = pending.current.get(msg.id)
        pending.current.delete(msg.id)
        if (msg.ok) waiting?.resolve(msg.result)
        else waiting?.reject(new Error(msg.error ?? t('EnlaceCraft did not answer.')))
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.clearTimeout(slow)
      window.removeEventListener('message', onMessage)
    }
  }, [url, call])

  const close = () => {
    if (dirty.current && !window.confirm(t('Discard the changes to this drawing?'))) return
    onClose()
  }

  const insert = async () => {
    setBusy(true)
    setError(null)
    try {
      const { json } = (await call('export', { format: 'json' })) as { json: string }
      if (!hasDrawing(json)) throw new Error(t('Draw something first.'))
      const { svg } = (await call('export', { format: 'svg' })) as { svg: string }
      const png = needsPicture(svg) ? ((await call('picture', { scale: PNG_SCALE })) as { png: string }).png : undefined
      onDone(svgToDrawing(svg, json, png))
    } catch (err) {
      setError(err instanceof Error ? t(err.message) : String(err))
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="dialog dialog-editor"
      aria-label={t('Draw in EnlaceCraft')}
      // Escape must not throw a drawing away without asking.
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClose={onClose}
    >
      <header className="dialog-head">
        <h2>{t('Draw in EnlaceCraft')}</h2>
        <span className={error ? 'note error' : 'note'} role="status">
          {error ?? (ready ? '' : t('Loading EnlaceCraft…'))}
        </span>
        <button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={() => void insert()}>
          {editing ? t('Update figure') : t('Add to figure')}
        </button>
        <button type="button" className="icon-btn" aria-label={t('Close')} onClick={close}>
          <Glyph name="close" />
        </button>
      </header>
      <iframe ref={frame} src={url} title="EnlaceCraft" allow="clipboard-read; clipboard-write" />
    </dialog>
  )
}
