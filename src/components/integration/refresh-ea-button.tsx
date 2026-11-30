"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { refreshEaAction, type RefreshState } from "@/server/actions/ea-refresh";
import { cn } from "@/lib/cn";

function ago(ms: number) {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "agora há pouco";
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
}

/** "Atualizar agora" — pulls the latest matches from EA on demand and shows when data was last updated. */
export function RefreshEaButton({ lastAt, serverNow, compact, className }: { lastAt: string | null; serverNow: number; compact?: boolean; className?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [res, setRes] = useState<RefreshState | null>(null);
  const [now, setNow] = useState(serverNow);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(id); }, []);
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  const lastMs = lastAt ? new Date(lastAt).getTime() : null;
  const arrived = waitingSince != null && lastMs != null && lastMs > waitingSince - 5_000;
  const timedOut = waitingSince != null && !arrived && now - waitingSince > 180_000;
  const waiting = waitingSince != null && !arrived && !timedOut;
  useEffect(() => { if (!res || waiting) return; const id = setTimeout(() => setRes(null), 6000); return () => clearTimeout(id); }, [res, waiting]);
  // After asking the GitHub runner to fetch, refresh every 10 s until new data lands (max ~3 min).
  useEffect(() => {
    if (!waiting) return;
    const id = setTimeout(() => { setNow(Date.now()); router.refresh(); }, 10_000);
    return () => clearTimeout(id);
  }, [waiting, now, router]);
  const statusText = arrived && res?.pending ? "Pronto! Dados da EA atualizados."
    : timedOut && res?.pending ? "A busca está demorando mais que o normal. Os dados chegam sozinhos em seguida."
    : res?.message;
  const last = res?.ok && !res.pending ? res.at : lastMs;

  return (
    <div className={cn("flex flex-col items-end gap-1", className)}>
      <button type="button" disabled={pending || waiting}
        onClick={() => start(async () => {
          const r = await refreshEaAction(); setRes(r); setNow(Date.now());
          if (r.pending) setWaitingSince(Date.now()); else if (r.ok) router.refresh();
        })}
        className={cn("btn-secondary gap-1.5", compact ? "min-h-8 px-2.5 py-1 text-xs" : "min-h-9 px-3 text-sm")}
        aria-label="Atualizar agora com a EA">
        <RefreshCw className={cn("size-4", (pending || waiting) && "animate-spin")} />
        {pending ? "Atualizando…" : waiting ? "Buscando…" : "Atualizar agora"}
      </button>
      <p role="status" aria-live="polite" className={cn("max-w-64 text-right text-[11px] leading-tight", statusText ? (timedOut || (res && !res.ok) ? "text-ink-300" : "text-win") : "text-ink-400")}>
        {statusText ?? (last ? `Dados da EA atualizados ${ago(now - last)}` : "Ainda sem sincronização com a EA")}
      </p>
    </div>
  );
}
