import { createRealtimeClient, type SealedLiveQuery } from '@neon/realtime/client';

type SyncRevision = { id: number; revision: string; updated_at: Date };

let started = false;
let stopSubscription: (() => void) | undefined;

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

/** Starts one shared Neon Realtime connection and broadcasts database changes to all app data subscriptions. */
export async function startRealtimeSync(): Promise<void> {
  if (started || !import.meta.env.VITE_NEON_REALTIME_URL) return;
  started = true;
  try {
    const client = createRealtimeClient({ url: import.meta.env.VITE_NEON_REALTIME_URL });
    const sealed = await fetchSealedQuery();
    const subscription = client.subscribe(sealed, { sealer: { seal: fetchSealedQuery } });
    const stopRenewing = subscription.autoRenew();
    let lastRevision: string | undefined;
    subscription.onChange((snapshot) => {
      if (!snapshot.data?.length) return;
      const revision = String(snapshot.data[0].revision);
      if (revision === lastRevision) return;
      lastRevision = revision;
      window.dispatchEvent(new Event('luvia:realtime-change'));
    });
    subscription.onStateChange((state) => {
      if (state.status === 'error') console.error('Luvia live sync stopped:', state.error?.message || 'Unknown Realtime error');
    });
    stopSubscription = () => {
      stopRenewing?.();
      subscription.unsubscribe();
      client.close();
    };
    window.addEventListener('beforeunload', () => stopSubscription?.(), { once: true });
  } catch (error) {
    started = false;
    console.warn('Neon Realtime could not start; periodic refresh remains active:', error);
  }
}
