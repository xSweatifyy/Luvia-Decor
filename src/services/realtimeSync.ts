import { createRealtimeClient, type SealedLiveQuery } from '@neon/realtime/client';

type SyncRevision = { id: number; revision: string; updated_at: Date };

let started = false;
let stopSubscription: (() => void) | undefined;
let retryTimer: number | undefined;
let retryDelay = 2000;
let unloadHandlerRegistered = false;

async function fetchSealedQuery(): Promise<SealedLiveQuery<SyncRevision>> {
  const response = await fetch('/api/realtime', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
    body: '{}'
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error || `Realtime endpoint returned HTTP ${response.status}`);
  return result as SealedLiveQuery<SyncRevision>;
}

function scheduleReconnect(): void {
  if (retryTimer !== undefined || !import.meta.env.VITE_NEON_REALTIME_URL) return;
  const delay = retryDelay;
  retryDelay = Math.min(retryDelay * 2, 30000);
  retryTimer = window.setTimeout(() => {
    retryTimer = undefined;
    void startRealtimeSync();
  }, delay);
}

/** Starts one shared Neon Realtime connection and broadcasts database changes to all app data subscriptions. */
export async function startRealtimeSync(): Promise<void> {
  if (started || !import.meta.env.VITE_NEON_REALTIME_URL) return;
  started = true;
  let client: ReturnType<typeof createRealtimeClient> | undefined;
  let subscription: ReturnType<ReturnType<typeof createRealtimeClient>['subscribe']> | undefined;
  let stopRenewing: (() => void) | undefined;

  const cleanup = () => {
    try { stopRenewing?.(); } catch { /* Best-effort subscription cleanup. */ }
    try { subscription?.unsubscribe(); } catch { /* Best-effort subscription cleanup. */ }
    try { client?.close(); } catch { /* Best-effort client cleanup. */ }
    stopSubscription = undefined;
  };

  try {
    client = createRealtimeClient({ url: import.meta.env.VITE_NEON_REALTIME_URL });
    const sealed = await fetchSealedQuery();
    subscription = client.subscribe(sealed, { sealer: { seal: fetchSealedQuery } });
    stopRenewing = subscription.autoRenew();
    let lastRevision: string | undefined;
    stopSubscription = cleanup;

    subscription.onChange((snapshot) => {
      if (!snapshot.data?.length) return;
      const revision = String(snapshot.data[0].revision);
      if (revision === lastRevision) return;
      lastRevision = revision;
      window.dispatchEvent(new Event('luvia:realtime-change'));
    });
    subscription.onStateChange((state) => {
      if (state.status === 'error') {
        console.error('Luvia live sync stopped:', state.error?.message || 'Unknown Realtime error');
        cleanup();
        started = false;
        scheduleReconnect();
      } else if (state.status === 'connected') {
        retryDelay = 2000;
      }
    });

    if (!unloadHandlerRegistered) {
      window.addEventListener('beforeunload', () => stopSubscription?.(), { once: true });
      unloadHandlerRegistered = true;
    }
  } catch (error) {
    cleanup();
    started = false;
    console.warn('Neon Realtime could not start; retrying while periodic refresh remains active:', error);
    scheduleReconnect();
  }
}
