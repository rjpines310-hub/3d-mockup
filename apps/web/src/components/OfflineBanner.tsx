import { WifiOff } from 'lucide-react';
import { useOnline } from '@/lib/offline';

/** Shown while the device is offline: the app keeps working from its cache. */
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-1 text-[11.5px] text-warning">
      <WifiOff className="size-3.5" /> Offline: showing saved data. Saves sync when you reconnect.
    </div>
  );
}
