import { useEffect, useRef, useState } from 'react';
import { CheckIcon, XIcon } from './icons';

/**
 * Registers the generated service worker in production builds and surfaces a
 * small prompt when a new deploy is waiting. The prompt is what prevents a tab
 * from being stranded on an old service worker/cache forever.
 */
export function PwaUpdater() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [applying, setApplying] = useState(false);
  const applyingRef = useRef(false);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

    let disposed = false;
    let interval: number | undefined;
    let onVisible: (() => void) | null = null;

    const watch = (reg: ServiceWorkerRegistration) => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        setWaiting(reg.waiting);
        setDismissed(false);
      }
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && reg.waiting) {
            setWaiting(reg.waiting);
            setDismissed(false);
          }
        });
      });
    };

    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        if (disposed) return;
        watch(reg);
        // Check immediately so a deploy that landed while this tab was closed is
        // picked up on the next load, not only after the 30-minute interval.
        void reg.update().catch(() => {});
        // Pick up a deploy without forcing the user to close every tab.
        interval = window.setInterval(() => {
          void reg.update().catch(() => {});
        }, 30 * 60 * 1000);
        onVisible = () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => {});
        };
        document.addEventListener('visibilitychange', onVisible);
      })
      .catch(() => {
        // Service workers are an enhancement; the app works without one.
      });

    const onControllerChange = () => {
      if (!applyingRef.current) return;
      applyingRef.current = false;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    return () => {
      disposed = true;
      if (interval !== undefined) window.clearInterval(interval);
      if (onVisible) document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  if (!waiting || dismissed) return null;

  const apply = () => {
    setApplying(true);
    applyingRef.current = true;
    waiting.postMessage({ type: 'SKIP_WAITING' });
    // Safety net if the browser does not emit controllerchange promptly.
    window.setTimeout(() => window.location.reload(), 1_500);
  };

  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[70] flex items-start gap-3 rounded-xl border border-indigo-400/30 bg-ink-900/95 px-4 py-3 text-sm text-slate-200 shadow-2xl shadow-ink-950/70 backdrop-blur-xl sm:left-auto sm:right-5 sm:w-[22rem]"
    >
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-400/25 bg-emerald-400/10">
        <CheckIcon className="h-4 w-4 text-emerald-300" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-white">A new version is ready</p>
        <p className="mt-0.5 text-[12px] leading-relaxed text-slate-400">
          Reload to pick up the latest fixes. Your open cards are saved.
        </p>
        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            className="rounded-lg bg-indigo-500 px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-indigo-400 disabled:opacity-60"
            onClick={apply}
            disabled={applying}
          >
            {applying ? 'Reloading…' : 'Reload'}
          </button>
          <button
            type="button"
            className="rounded-lg px-2 py-1.5 text-[12px] font-medium text-slate-400 transition hover:text-slate-200"
            onClick={() => setDismissed(true)}
          >
            Later
          </button>
        </div>
      </div>
      <button
        type="button"
        className="btn-icon -mr-1 -mt-1 h-7 w-7 shrink-0"
        aria-label="Dismiss update"
        onClick={() => setDismissed(true)}
      >
        <XIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
