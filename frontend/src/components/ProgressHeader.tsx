import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'

import { useJobStream } from '../useJobStream'

/** Stage order and labels, mirroring the backend pipeline stage model. Used for the
 *  friendly stage name shown next to the percent. */
const STAGE_LABELS: Record<string, string> = {
  prepare: 'Prepare',
  transcribe: 'Transcribe',
  highlights: 'Highlights',
  reframe: 'Reframe',
  captions: 'Captions',
  export: 'Export',
}

export function ProgressHeader() {
  const { jobId } = useParams()
  const { job, progress } = useJobStream(jobId)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    if (job) {
      setIsLoading(false)
    }
  }, [job?.id])

  if (isLoading || !job) {
    return <div className="h-10 w-full animate-pulse bg-[--bg-subtle] rounded"/> 
  }

  const percent = Math.round((progress?.overall ?? job.progress) * 100)
  const remaining = ((100 - percent) / 100).toFixed(1)

  return (
    <div className="border-b border-white/[0.07] bg-[#111114] sticky top-0 z-20 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="h-2 w-2 animate-pulse rounded-full bg-violet-400" />
          <span className="text-sm font-medium text-zinc-200">
            {job.source?.title || 'Processing video...'}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-zinc-400">{percent}%</span>
          <span className="text-zinc-600">{remaining}% remaining</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-600">
            {STAGE_LABELS[job.current_stage ?? ''] ?? 'Processing'}
          </span>
          <span className="text-xs text-zinc-700">•</span>
          <span className="text-xs text-zinc-600">
            {job.status}
          </span>
        </div>
      </div>
    </div>
  )
}
