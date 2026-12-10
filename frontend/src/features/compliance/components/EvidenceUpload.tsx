import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/shared/lib/utils'
import { complianceService, ComplianceHttpError } from '../services/compliance-http.service'
import { EvidenceFileChip } from './EvidenceFileChip'

const EVIDENCE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp']

export const EVIDENCE_ACCEPT = EVIDENCE_TYPES.join(',')

/**
 * File picker for evidence: drag-and-drop or click, filtered by type. Files are
 * uploaded to the backend immediately; only the returned URLs are saved, with
 * the assessment they support.
 */
export function EvidenceUpload({
  files,
  onUploaded,
  onRemove,
  uploading,
  onUploading,
  disabled,
}: {
  files: string[]
  onUploaded: (urls: string[]) => void
  onRemove: (url: string) => void
  uploading: boolean
  onUploading: (value: boolean) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)


  const addFiles = async (files: FileList | File[]) => {
    if (disabled || uploading) return
    const pending = Array.from(files)
    const valid = pending.filter((f) => EVIDENCE_TYPES.includes(f.type) && f.size <= 10 * 1024 * 1024)
    if (valid.length !== pending.length) toast.error(t('compliance.evidence.formats'))
    if (!valid.length) return
    onUploading(true)
    try {
      const results = await Promise.allSettled(valid.map((file) => complianceService.uploadFile(file)))
      const urls: string[] = []
      for (const [i, result] of results.entries()) {
        if (result.status === 'fulfilled') urls.push(result.value.url)
        else toast.error(valid[i].name + ' — ' + (result.reason instanceof ComplianceHttpError ? result.reason.message : t('compliance.evidence.uploadError')))
      }
      if (urls.length) onUploaded(urls)
    } finally {
      onUploading(false)
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={EVIDENCE_TYPES.join(',')}
        onChange={(e) => {
          if (e.target.files?.length) void addFiles(e.target.files)
          e.target.value = ''
        }}
        className="hidden"
      />
      <div
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled) setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (!disabled && e.dataTransfer.files.length) void addFiles(e.dataTransfer.files)
        }}
        className={cn(
          'flex flex-col gap-2 rounded-md border border-dashed p-3 transition-colors',
          dragging ? 'border-primary bg-primary/5' : 'border-input bg-background/40 hover:border-primary/50',
          (disabled || uploading) && 'pointer-events-none opacity-60',
        )}
      >
        <button type="button" disabled={disabled || uploading} onClick={() => inputRef.current?.click()} className="flex w-full flex-col items-center justify-center gap-1.5 rounded-md py-2 text-center hover:bg-muted/40">
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : (
            <Upload size={15} className="text-muted-foreground" />
          )}
          <span className="text-xs text-muted-foreground">
            {t('compliance.evidence.drop', { defaultValue: 'Drop files here or click to browse' })}
          </span>
          <span className="text-[10px] text-muted-foreground/70">
            {t('compliance.evidence.formats', { defaultValue: 'PDF, PNG, JPEG, GIF, WebP — max 10MB' })}
          </span>
        </button>
        {files.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {files.map((url) => (
              <div key={url} className="relative">
                <EvidenceFileChip url={url} className="w-48" />
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    onRemove(url)
                  }}
                  disabled={disabled}
                  aria-label={t('compliance.evidence.remove')}
                  className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-popover text-muted-foreground shadow-sm hover:text-foreground disabled:opacity-50"
                >
                  <X size={9} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
