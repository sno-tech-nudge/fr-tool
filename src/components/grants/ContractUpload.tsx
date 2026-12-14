import { useRef, useState } from 'react'
import { FileText, RefreshCw, Trash2 } from 'lucide-react'
import { Button, useToast } from '../ui'
import {
  CONTRACT_TYPES, MAX_CONTRACT_BYTES, extractContractStream, readableSize, removeDocument,
  uploadDocument, type ContractFields,
} from '../../lib/documents'

/**
 * Attaches the signed contract or MoU to a grant and reads the terms out of
 * it straight away. The file is kept even if the reading fails (a scanned fax
 * often will), and "Read again" retries without uploading it again.
 */
export function ContractUpload({
  path, fileName = null, onAttached, onExtracted, onPartial,
}: {
  path: string | null
  /** The attached file's name, kept by the parent so it survives moving between steps. */
  fileName?: string | null
  onAttached: (path: string | null, fileName: string | null) => void
  onExtracted: (fields: ContractFields) => void
  /** Values as they are read, before the whole contract is done. */
  onPartial?: (fields: Partial<ContractFields>) => void
}) {
  const toast = useToast()
  const [name, setName] = useState<string | null>(null)
  const [size, setSize] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState<'attach' | 'read' | null>(null)
  const pickRef = useRef<HTMLInputElement>(null)

  async function read(stored: string) {
    setBusy('read')
    try {
      onExtracted(await extractContractStream(stored, (f) => onPartial?.(f)))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not read that contract.')
    } finally {
      setBusy(null)
    }
  }

  async function accept(file: File | undefined) {
    if (!file) return
    if (!CONTRACT_TYPES.includes(file.type)) {
      toast.error('Attach a PDF or a photo of the signed contract.')
      return
    }
    if (file.size > MAX_CONTRACT_BYTES) {
      toast.error(`That file is ${readableSize(file.size)}. Keep it under 12 MB.`)
      return
    }
    setBusy('attach')
    let stored: string
    try {
      stored = await uploadDocument('contracts', file)
      setName(file.name)
      setSize(file.size)
      onAttached(stored, file.name)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not upload that file.')
      setBusy(null)
      return
    }
    // Read as soon as it is up: no second button to press.
    await read(stored)
  }

  function clear() {
    if (path) void removeDocument(path)
    setName(null)
    setSize(0)
    onAttached(null, null)
  }

  if (!path) {
    return (
      <div
        className="dropzone"
        data-dragging={dragging}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void accept(e.dataTransfer.files?.[0])
        }}
      >
        <FileText size={22} />
        <p className="dropzone__title">Signed contract or MoU (optional)</p>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => pickRef.current?.click()}
          disabled={busy === 'attach'}
        >
          {busy === 'attach' ? 'Uploading…' : 'Choose a PDF or photo'}
        </Button>
        <input
          ref={pickRef}
          type="file"
          accept=".pdf,image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => void accept(e.currentTarget.files?.[0])}
        />
      </div>
    )
  }

  return (
    <div className="card stack" style={{ gap: 'var(--space-3)' }}>
      {/* The name takes whatever width is left and wraps inside it; the size
          and Remove never shrink, so a long filename can't push them out. */}
      <div className="row" style={{ gap: 'var(--space-3)', alignItems: 'center' }}>
        <FileText size={15} style={{ flex: 'none' }} />
        <span
          title={name ?? fileName ?? undefined}
          style={{ flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere', fontSize: 'var(--text-sm)' }}
        >
          {name ?? fileName ?? 'Contract attached'}
        </span>
        {size > 0 ? (
          <span className="faint tn-num" style={{ flex: 'none', whiteSpace: 'nowrap', fontSize: 'var(--text-sm)' }}>
            {readableSize(size)}
          </span>
        ) : null}
        <span style={{ flex: 'none' }}>
          <Button size="sm" variant="ghost" iconLeft={<Trash2 size={14} />} onClick={clear} disabled={busy !== null}>
            Remove
          </Button>
        </span>
      </div>
      <div className="row" style={{ gap: 'var(--space-3)', alignItems: 'center' }}>
        {busy === 'read' ? (
          <span className="muted">Reading the contract…</span>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            iconLeft={<RefreshCw size={14} />}
            onClick={() => void read(path)}
            disabled={busy !== null}
          >
            Read again
          </Button>
        )}
      </div>
    </div>
  )
}
