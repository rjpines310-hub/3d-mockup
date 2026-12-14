import { lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';

const Designer = lazy(() => import('@/designer/Designer'));

export function DesignerPage() {
  const nav = useNavigate();
  return (
    <div className="h-full">
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center text-muted">
            <Loader2 className="size-5 animate-spin" />
          </div>
        }
      >
        <Designer onExit={() => (history.length > 1 ? nav(-1) : nav('/'))} />
      </Suspense>
    </div>
  );
}
