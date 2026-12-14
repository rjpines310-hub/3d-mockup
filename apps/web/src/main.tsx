import { lazy, StrictMode, Suspense, useEffect, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation, useParams } from 'react-router-dom';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import './index.css';
import { SessionProvider, useSession } from './lib/session';
import { AppShell } from './components/AppShell';
import { UpgradeModal } from './components/UpgradeModal';
import { PageSkeleton, StudioSkeleton } from './components/Skeleton';
import { loaders, mark, prefetchLikelyNext } from './lib/perf';
import { registerServiceWorker } from './lib/offline';
import { handlePlanLimit } from './lib/upgrade';

mark('boot');

// Route code is split per page: the first screen loads only what it shows (the 3D studio, three.js and
// the cloth engine stay out of the marketing, login and dashboard bundles).
const page = <K extends keyof typeof loaders, N extends string>(k: K, name: N) =>
  lazy(() => loaders[k]().then((m) => ({ default: (m as unknown as Record<N, ComponentType>)[name]! })));

const MarketingLayout = page('marketing', 'MarketingLayout');
const HomePage = page('marketing', 'HomePage');
const FeaturesPage = page('marketing', 'FeaturesPage');
const PricingPage = page('marketing', 'PricingPage');
const FaqPage = page('marketing', 'FaqPage');
const ContactPage = page('marketing', 'ContactPage');
const TermsPage = page('marketing', 'TermsPage');
const PrivacyPage = page('marketing', 'PrivacyPage');
const LoginPage = page('auth', 'LoginPage');
const RegisterPage = page('auth', 'RegisterPage');
const ForgotPasswordPage = page('auth', 'ForgotPasswordPage');
const ResetPasswordPage = page('auth', 'ResetPasswordPage');
const VerifyEmailPage = page('auth', 'VerifyEmailPage');
const OnboardingPage = page('auth', 'OnboardingPage');
const DashboardPage = page('dashboard', 'DashboardPage');
const ProjectsPage = page('projects', 'ProjectsPage');
const ProjectDetailPage = page('projectDetail', 'ProjectDetailPage');
const GarmentLibraryPage = page('library', 'GarmentLibraryPage');
const FabricLibraryPage = page('library', 'FabricLibraryPage');
const MeasurementStudioPage = page('library', 'MeasurementStudioPage');
const ExportsPage = page('production', 'ExportsPage');
const TechPacksPage = page('production', 'TechPacksPage');
const BillingPage = page('billing', 'BillingPage');
const InvoicePage = page('billing', 'InvoicePage');
const SettingsPage = page('settings', 'SettingsPage');
const AssetLibraryPage = page('assets', 'AssetLibraryPage');
const PatternStudioPage = page('patterns', 'PatternStudioPage');
const SupportPage = page('support', 'SupportPage');
const TicketPage = page('support', 'TicketPage');
const LocalStudioPage = page('studio', 'LocalStudioPage');
const ProjectStudioPage = page('studio', 'ProjectStudioPage');
const DesignerPage = page('designer', 'DesignerPage');

const inPage = (el: ReactNode) => <Suspense fallback={<PageSkeleton />}>{el}</Suspense>;
const inStudio = (el: ReactNode) => <Suspense fallback={<StudioSkeleton />}>{el}</Suspense>;
const bare = (el: ReactNode) => <Suspense fallback={<div className="h-full bg-[#07100b]" />}>{el}</Suspense>;

if (import.meta.env.DEV) {
  // Dev-only hooks for automated browser tests (scripts/e2e-studio.mjs).
  void Promise.all([import('./studio/store'), import('./studio/bridge')]).then(([s, b]) => {
    (window as unknown as Record<string, unknown>).__loomcad = { store: s.useStudio, bridge: b.bridge };
  });
}

// Any request the plan does not allow (HTTP 402 plan_limit) opens the upgrade modal.
const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false } },
  queryCache: new QueryCache({ onError: (e) => void handlePlanLimit(e) }),
  mutationCache: new MutationCache({ onError: (e) => void handlePlanLimit(e) }),
});

function RequireAuth() {
  const { session, loading } = useSession();
  const { pathname, search } = useLocation();
  if (loading) return <PageSkeleton />;
  if (!session) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
  if (!session.user.onboarded && pathname !== '/app/onboarding') return <Navigate to="/app/onboarding" replace />;
  return <Outlet />;
}

/** Login / register: signed-in users go straight to their workspace. */
function GuestOnly() {
  const { session, loading } = useSession();
  if (loading) return <div className="h-full bg-[#07100b]" />;
  if (session) return <Navigate to={session.user.onboarded ? '/app' : '/app/onboarding'} replace />;
  return <Outlet />;
}

function Root() {
  const { pathname } = useLocation();
  // Once the first screen is up, warm the next likely route in idle time.
  useEffect(() => {
    mark('first-route');
    prefetchLikelyNext(pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <SessionProvider>
      <MotionConfig reducedMotion="user">
        <Outlet />
        <UpgradeModal />
      </MotionConfig>
    </SessionProvider>
  );
}

/** Old URLs (before the /app move) keep working. */
const Legacy = ({ to }: { to: string }) => {
  const { id } = useParams();
  return <Navigate to={to.replace(':id', id ?? '')} replace />;
};

const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      {
        element: bare(<MarketingLayout />),
        children: [
          { path: '/', element: bare(<HomePage />) },
          { path: '/features', element: bare(<FeaturesPage />) },
          { path: '/pricing', element: bare(<PricingPage />) },
          { path: '/faq', element: bare(<FaqPage />) },
          { path: '/contact', element: bare(<ContactPage />) },
          { path: '/terms', element: bare(<TermsPage />) },
          { path: '/privacy', element: bare(<PrivacyPage />) },
        ],
      },
      {
        element: <GuestOnly />,
        children: [
          { path: '/login', element: bare(<LoginPage />) },
          { path: '/register', element: bare(<RegisterPage />) },
        ],
      },
      { path: '/forgot-password', element: bare(<ForgotPasswordPage />) },
      { path: '/reset-password', element: bare(<ResetPasswordPage />) },
      { path: '/verify-email', element: bare(<VerifyEmailPage />) },
      { path: '/studio', element: inStudio(<LocalStudioPage />) },
      { path: '/designer', element: inStudio(<DesignerPage />) },
      {
        element: <RequireAuth />,
        children: [
          { path: '/app/onboarding', element: bare(<OnboardingPage />) },
          { path: '/app/studio/:id', element: inStudio(<ProjectStudioPage />) },
          { path: '/app/studio', element: inStudio(<LocalStudioPage />) },
          { path: '/app/designer', element: inStudio(<DesignerPage />) },
          {
            element: <AppShell />,
            children: [
              { path: '/app', element: inPage(<DashboardPage />) },
              { path: '/app/projects', element: inPage(<ProjectsPage />) },
              { path: '/app/projects/:projectId', element: inPage(<ProjectDetailPage />) },
              { path: '/app/garments', element: inPage(<GarmentLibraryPage />) },
              { path: '/app/fabrics', element: inPage(<FabricLibraryPage />) },
              { path: '/app/measurements', element: inPage(<MeasurementStudioPage />) },
              { path: '/app/technical-packs', element: inPage(<TechPacksPage />) },
              { path: '/app/exports', element: inPage(<ExportsPage />) },
              { path: '/app/billing', element: inPage(<BillingPage />) },
              { path: '/app/billing/invoices/:invoiceId', element: inPage(<InvoicePage />) },
              { path: '/app/settings', element: inPage(<SettingsPage />) },
              { path: '/app/assets', element: inPage(<AssetLibraryPage />) },
              { path: '/app/patterns', element: inPage(<PatternStudioPage />) },
              { path: '/app/support', element: inPage(<SupportPage />) },
              { path: '/app/support/:ticketId', element: inPage(<TicketPage />) },
            ],
          },
        ],
      },
      { path: '/projects', element: <Legacy to="/app/projects" /> },
      { path: '/projects/:id', element: <Legacy to="/app/studio/:id" /> },
      { path: '/library', element: <Legacy to="/app/garments" /> },
      { path: '/fabrics', element: <Legacy to="/app/fabrics" /> },
      { path: '/measurements', element: <Legacy to="/app/measurements" /> },
      { path: '/settings', element: <Legacy to="/app/settings" /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
