import { lazy, Suspense, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { importArtworkFiles, placeAsset } from '../actions';
import { useGarmentCanvas } from '@/designer/garment';

const Designer = lazy(() => import('@/designer/Designer'));

/** Full-screen Artwork Designer over the studio; "Place on garment" sends the page to the shirt. */
export function DesignerOverlay({ projectId, onClose }: { projectId: string | null; onClose(): void }) {
  // Shares the editor with the Pattern panel's design tools: those pause while this is open.
  useEffect(() => {
    useGarmentCanvas.setState({ overlayOpen: true });
    return () => useGarmentCanvas.setState({ overlayOpen: false });
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-40 bg-bg" data-testid="designer-overlay">
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center text-muted">
            <Loader2 className="size-5 animate-spin" />
          </div>
        }
      >
        <Designer
          exitLabel="Studio"
          onExit={onClose}
          onPlace={async (file) => {
            const r = await importArtworkFiles([file], projectId);
            if (r.errors.length) throw new Error(r.errors[0]);
            const a = r.added[0];
            if (a) placeAsset(a.id);
            onClose();
          }}
        />
      </Suspense>
    </div>,
    document.body,
  );
}
