import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { api, type Job } from "../api";

/**
 * Tracks the most recent running/queued job so every page's header can show a
 * live "video is processing" pill. Clicking it navigates to that job — job
 * progress while running, the clip review once done.
 */
export function ActiveJobPill({ compact = false }: { compact?: boolean }) {
  const [job, setJob] = useState<Job | null>(null);
  const location = useLocation();

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let retryDelay = 4000;

    const tick = async () => {
      try {
        const jobs = await api.listJobs(12);
        if (cancelled) return;
        // Newest job that still deserves a header pill: anything in flight,
        // or a job that just finished so the user can click into its clips.
        const active =
          jobs.find((candidate) => candidate.status === "running" || candidate.status === "queued" || candidate.status === "paused") ??
          jobs.find((candidate) => {
            if (candidate.status !== "done") return false;
            const finishedAt = candidate.finished_at ? Date.parse(candidate.finished_at) : 0;
            return Date.now() - finishedAt < 5 * 60 * 1000;
          }) ??
          null;
        setJob(active);
        retryDelay = 4000;
      } catch {
        retryDelay = Math.min(retryDelay * 2, 16_000);
      } finally {
        if (!cancelled) timer = window.setTimeout(() => void tick(), retryDelay);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  // No pill on the job's own pages — the page itself is the destination.
  if (!job || location.pathname.startsWith(`/jobs/${job.id}`)) return null;

  const running = job.status === "running" || job.status === "queued" || job.status === "paused";
  const percent = Math.round((job.progress ?? 0) * 100);
  const title = job.source?.title || "Untitled video";
  const href = job.status === "done" ? `/jobs/${job.id}/clips` : `/jobs/${job.id}`;
  const stageLabel = job.current_stage ? job.current_stage.charAt(0).toUpperCase() + job.current_stage.slice(1) : "";

  return (
    <Link to={href} title={`${title} — ${running ? `${stageLabel} ${percent}%` : job.status}`} className="group flex min-w-0 items-center gap-2 rounded-full border border-violet-300/25 bg-violet-400/[0.08] py-1.5 pl-2.5 pr-3 text-[10px] font-semibold text-violet-200 transition hover:border-violet-300/50 hover:bg-violet-400/[0.16] sm:max-w-[300px]">
      {running ? (
        <span className="relative flex size-2 shrink-0">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-violet-400 opacity-60" />
          <span className="relative inline-flex size-2 rounded-full bg-violet-400" />
        </span>
      ) : (
        <span className="size-2 shrink-0 rounded-full bg-emerald-400" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate leading-3">{title}</span>
        {!compact && <span className="numeric block truncate text-[9px] leading-3 text-violet-300/70">{running ? `${stageLabel} · ${percent}%` : job.status === "done" ? "Ready to review" : job.status}</span>}
      </span>
      {running && <span className="numeric shrink-0 text-[10px] font-bold text-violet-100">{percent}%</span>}
      <span className="shrink-0 text-violet-300/60 transition group-hover:translate-x-0.5 group-hover:text-violet-200">→</span>
    </Link>
  );
}
