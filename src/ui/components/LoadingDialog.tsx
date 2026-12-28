// Session-restore loading dialog: a centred spinner that describes WHAT is being
// restored (per-image), shows progress, and offers a Cancel button. Because the
// decoding runs in a Web Worker (off the main thread), this dialog animates and
// its Cancel button responds instantly \u2014 the main loop is never blocked.

import { useStore } from "@/ui/store.ts";
import { Loader2, X } from "lucide-react";
import { Button } from "./primitives.tsx";

export function LoadingDialog() {
  const hydration = useStore((s) => s.hydration);
  const cancelHydration = useStore((s) => s.cancelHydration);

  if (hydration.status !== "loading") return null;

  const { done, total, current } = hydration;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Restoring your session"
      data-testid="loading-dialog"
    >
      <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-lg border border-border bg-card p-6 text-center shadow-2xl">
        <Loader2 className="h-9 w-9 animate-spin text-primary" aria-hidden />
        <div className="flex flex-col gap-1">
          <span className="font-display text-base font-semibold text-foreground">Restoring your session</span>
          <span className="text-xs text-muted-foreground" aria-live="polite" data-testid="loading-current">
            {current ? `Decoding ${current}\u2026` : "Loading\u2026"}
          </span>
        </div>

        <div className="w-full">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
          </div>
          <span className="mt-1 block text-[11px] text-muted-foreground" data-testid="loading-progress">
            {done} / {total} images
          </span>
        </div>

        <Button variant="outline" size="sm" onClick={cancelHydration} data-testid="loading-cancel">
          <X className="h-4 w-4" /> Cancel
        </Button>
      </div>
    </div>
  );
}
