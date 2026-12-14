import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { ArrowRight, Building2, Check, Factory, Layers3, Loader2, MailCheck, PenTool, Ruler, Scissors, Shirt, Sparkles, WifiOff } from 'lucide-react';
import { Aurora, ColorwayStage, Counter, EASE, FloatChip, FloatingPieces, GlowCard, MagneticButton, MeshField, RotatingText, Spotlight, TextReveal } from '@/components/motion';
import type { AccountType, SessionDto } from '@loomcad/shared-types';
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { Button, Input, Label } from '@/components/ui';
import { Logo, Wordmark } from '@/components/Logo';
import { ApiError, ApiOfflineError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { handlePlanLimit } from '@/lib/upgrade';
import { cn, featureText } from '@/lib/utils';

const TAGLINES = ['Patterns and 3D, always in sync.', 'Graded from XS to 5XL.', 'Tech packs in one click.', 'Real fabric, real drape.'];

function AuthLayout({ title, subtitle, children, wide }: { title: string; subtitle?: string; children: React.ReactNode; wide?: boolean }) {
  const { offline } = useSession();
  const [cw, setCw] = useState(0);
  return (
    <div className="relative min-h-full overflow-hidden bg-[#07100b] text-fg">
      <Aurora />
      <MeshField opacity={0.07} />
      <Spotlight />
      <div className="relative z-10 grid min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="flex flex-col px-6 py-8 sm:px-12">
          <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE }}>
            <Link to="/" className="inline-flex items-center gap-2.5">
              <motion.span initial={{ rotate: -90, scale: 0.4 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 180, damping: 14, delay: 0.1 }}>
                <Logo size={32} />
              </motion.span>
              <Wordmark size={19} />
            </Link>
          </motion.div>
          <div className="flex flex-1 items-center justify-center py-10">
            <motion.div initial={{ opacity: 0, y: 30, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.7, ease: EASE, delay: 0.1 }} className={cn('w-full', wide ? 'max-w-[480px]' : 'max-w-[400px]')}>
              <GlowCard>
                <div className="auth-stagger p-7 sm:p-8">
                  <TextReveal as="h1" text={title} className="text-[26px] font-semibold tracking-[-0.02em]" delay={0.25} />
                  {subtitle && (
                    <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }} className="mb-6 mt-1.5 text-[13.5px] text-muted">
                      {subtitle}
                    </motion.p>
                  )}
                  {offline && (
                    <div className="mb-4 flex gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-[12px] text-warning">
                      <WifiOff className="mt-0.5 size-3.5 shrink-0" />
                      <span>The server is not reachable right now. Try again in a moment.</span>
                    </div>
                  )}
                  {children}
                </div>
              </GlowCard>
            </motion.div>
          </div>
          <p className="text-[11.5px] text-faint">
            © {new Date().getFullYear()} DropMesh ·{' '}
            <Link to="/terms" className="hover:text-muted">
              Terms
            </Link>{' '}
            ·{' '}
            <Link to="/privacy" className="hover:text-muted">
              Privacy
            </Link>
          </p>
        </div>

        <div className="relative hidden items-center justify-center px-10 py-10 lg:flex">
          <div className="relative w-full max-w-[560px]">
            <div className="mb-8">
              <motion.div initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.3 }} className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11.5px] text-brand-cream/75 backdrop-blur">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand-sage opacity-60" />
                  <span className="relative inline-flex size-2 rounded-full bg-brand-sage" />
                </span>
                Rendered live in the DropMesh studio
              </motion.div>
              <TextReveal text="Design Beyond the Fabric." highlight={/Fabric/} className="font-display text-[46px] font-semibold leading-[1.02] tracking-[-0.045em] text-brand-cream xl:text-[56px]" delay={0.35} />
              <div className="mt-4 text-[16px] text-brand-cream/60">
                <RotatingText items={TAGLINES} />
              </div>
            </div>
            <div className="relative">
              <FloatingPieces className="-inset-16" />
              <motion.div initial={{ opacity: 0, y: 50, rotate: -2 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ duration: 1, ease: EASE, delay: 0.3 }} className="relative mx-auto w-[78%]">
                <ColorwayStage className="aspect-[4/5]" onIndex={setCw} />
                <FloatChip className="-left-14 top-[16%]" delay={1.1} icon={<Layers3 className="size-3.5" />}>
                  Cotton jersey · 180 gsm
                </FloatChip>
                <FloatChip className="-right-12 top-[42%]" delay={1.35} icon={<Ruler className="size-3.5" />}>
                  Chest <Counter value={[52, 53.5, 51][cw] ?? 52} suffix=" cm" />
                </FloatChip>
                <FloatChip className="-left-8 bottom-[12%]" delay={1.6} icon={<Scissors className="size-3.5" />}>
                  {['Forest', 'Oat', 'Clay'][cw]} · synced to pattern
                </FloatChip>
              </motion.div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function SubmitButton({ busy, children, disabled }: { busy?: boolean; children: React.ReactNode; disabled?: boolean }) {
  return (
    <MagneticButton
      type="submit"
      disabled={disabled || busy}
      strength={0.15}
      className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-sage to-[#b8d4c4] text-[14px] font-semibold text-brand-deep shadow-[0_10px_40px_-10px_rgba(143,168,154,0.7)] transition-[filter] hover:brightness-110 disabled:opacity-50"
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : null}
      {children}
      {!busy && <ArrowRight className="size-4" />}
    </MagneticButton>
  );
}

export function errorText(e: unknown) {
  if (e instanceof ApiOfflineError) return 'Cannot reach the server.';
  if (e instanceof ApiError) {
    const fields = (e.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors;
    const first = fields && Object.values(fields).flat()[0];
    return first ?? e.message;
  }
  return 'Something went wrong.';
}

/** Where to go after signing in: onboarding first, then the requested page. */
export function afterAuth(s: SessionDto, next: string | null) {
  if (!s.user.onboarded) return '/app/onboarding';
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/app';
}

function GoogleButton() {
  const cfg = useQuery({ queryKey: ['auth-config'], queryFn: api.authConfig, staleTime: 5 * 60_000 });
  if (!cfg.data?.googleEnabled) return null;
  return (
    <>
      <a href="/api/auth/google/start" className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-border-strong bg-panel text-[13px] font-medium hover:bg-elevated">
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
          <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.8-5.5 3.8-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12s4.4 9.8 9.8 9.8c5.7 0 9.4-4 9.4-9.6 0-.6-.1-1.1-.2-1.6H12z" />
        </svg>
        Continue with Google
      </a>
      <div className="my-5 flex items-center gap-3 text-[11px] uppercase tracking-wide text-faint">
        <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}

export function LoginPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const m = useMutation({
    mutationFn: () => api.login(email, password),
    onSuccess: (s) => {
      qc.setQueryData(['session'], s);
      nav(afterAuth(s, params.get('next')), { replace: true });
    },
  });
  const urlError = params.get('error');
  return (
    <AuthLayout title="Sign in" subtitle="Welcome back to your design workspace.">
      <GoogleButton />
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="auth-input" />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="pw">Password</Label>
            <Link to={`/forgot-password${email ? `?email=${encodeURIComponent(email)}` : ''}`} className="text-[12px] text-accent hover:underline">
              Forgot password?
            </Link>
          </div>
          <Input id="pw" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="auth-input" />
        </div>
        {(m.error || urlError) && <p className="text-[12.5px] text-danger">{m.error ? errorText(m.error) : urlError!.slice(0, 200)}</p>}
        <SubmitButton busy={m.isPending}>Sign in</SubmitButton>
        <p className="text-center text-[12.5px] text-muted">
          New to DropMesh?{' '}
          <Link to="/register" className="text-accent hover:underline">
            Create an account
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}

const ACCOUNT_TYPES: { id: AccountType; label: string; hint: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'INDIVIDUAL', label: 'Individual Designer', hint: 'Freelance or personal projects', icon: PenTool },
  { id: 'BRAND', label: 'Clothing Brand', hint: 'Collections and drops', icon: Shirt },
  { id: 'MANUFACTURER', label: 'Manufacturer', hint: 'Production and sampling', icon: Factory },
];

function AccountTypePicker({ value, onChange }: { value: AccountType; onChange: (v: AccountType) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Account type">
      {ACCOUNT_TYPES.map((t) => (
        <button
          type="button"
          role="radio"
          aria-checked={value === t.id}
          key={t.id}
          onClick={() => onChange(t.id)}
          className={cn('flex flex-col items-center gap-1.5 rounded-lg border p-3 text-center transition', value === t.id ? 'border-accent bg-accent/10 text-fg' : 'border-border text-muted hover:border-border-strong')}
          title={t.hint}
        >
          <t.icon className="size-4" />
          <span className="text-[11.5px] font-medium leading-tight">{t.label}</span>
        </button>
      ))}
    </div>
  );
}

export function RegisterPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const cfg = useQuery({ queryKey: ['auth-config'], queryFn: api.authConfig, staleTime: 5 * 60_000 });
  const [f, setF] = useState({ name: '', email: '', password: '', confirmPassword: '', companyName: '' });
  const [accountType, setAccountType] = useState<AccountType>('INDIVIDUAL');
  const [agree, setAgree] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const mismatch = f.confirmPassword.length > 0 && f.password !== f.confirmPassword;
  const weak = f.password.length > 0 && !(f.password.length >= 8 && /[a-z]/i.test(f.password) && /\d/.test(f.password));
  const m = useMutation({
    mutationFn: () => api.register({ ...f, accountType, companyName: f.companyName || undefined }),
    onSuccess: (s) => {
      qc.setQueryData(['session'], s);
      nav(params.get('plan') === 'premium' ? '/app/onboarding?plan=premium' : '/app/onboarding', { replace: true });
    },
  });
  if (cfg.data && !cfg.data.registrationOpen)
    return (
      <AuthLayout title="Registration is closed" subtitle="New sign-ups are paused for maintenance. Please check back soon.">
        <Link to="/login" className="text-[13px] text-accent hover:underline">
          Sign in to an existing account
        </Link>
      </AuthLayout>
    );
  return (
    <AuthLayout title="Create your account" subtitle="Free forever. Upgrade to Premium only when you need it." wide>
      <GoogleButton />
      <form className="space-y-3.5" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        <div className="space-y-1.5">
          <Label>I am a</Label>
          <AccountTypePicker value={accountType} onChange={setAccountType} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="name">Full name</Label>
            <Input id="name" required maxLength={100} autoComplete="name" value={f.name} onChange={set('name')} className="auth-input" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="org">{accountType === 'INDIVIDUAL' ? 'Studio name' : 'Company'}</Label>
            <Input id="org" placeholder="Optional" maxLength={100} autoComplete="organization" value={f.companyName} onChange={set('companyName')} className="auth-input" />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" required value={f.email} onChange={set('email')} className="auth-input" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="pw">Password</Label>
            <Input id="pw" type="password" autoComplete="new-password" minLength={8} required value={f.password} onChange={set('password')} className="auth-input" aria-invalid={weak} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw2">Confirm password</Label>
            <Input id="pw2" type="password" autoComplete="new-password" required value={f.confirmPassword} onChange={set('confirmPassword')} className="auth-input" aria-invalid={mismatch} />
          </div>
        </div>
        <p className={cn('text-[11.5px]', weak || mismatch ? 'text-danger' : 'text-faint')}>{mismatch ? 'Passwords do not match.' : 'At least 8 characters, with a letter and a number.'}</p>
        <label className="flex items-start gap-2 text-[12px] text-muted">
          <input type="checkbox" className="mt-0.5 accent-[var(--color-accent)]" checked={agree} onChange={(e) => setAgree(e.target.checked)} required />
          <span>
            I agree to the{' '}
            <Link to="/terms" target="_blank" className="text-accent hover:underline">
              Terms
            </Link>{' '}
            and{' '}
            <Link to="/privacy" target="_blank" className="text-accent hover:underline">
              Privacy Policy
            </Link>
            .
          </span>
        </label>
        {m.error && <p className="text-[12.5px] text-danger">{errorText(m.error)}</p>}
        <SubmitButton busy={m.isPending} disabled={mismatch || weak || !agree}>
          Create account
        </SubmitButton>
        <p className="text-center text-[12.5px] text-muted">
          Already have an account?{' '}
          <Link to="/login" className="text-accent hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const m = useMutation({ mutationFn: () => api.forgotPassword(email) });
  return (
    <AuthLayout title="Reset your password" subtitle="We’ll email you a link to choose a new one.">
      {m.isSuccess ? (
        <div className="rounded-lg border border-success/30 bg-success/10 p-4 text-[13px]">
          <MailCheck className="mb-2 size-5 text-success" />
          If an account exists for <strong>{email}</strong>, a reset link is on its way. It expires in 1 hour.
        </div>
      ) : (
        <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="auth-input" />
          </div>
          {m.error && <p className="text-[12.5px] text-danger">{errorText(m.error)}</p>}
          <SubmitButton busy={m.isPending}>Send reset link</SubmitButton>
        </form>
      )}
      <p className="mt-6 text-center text-[12.5px] text-muted">
        <Link to="/login" className="text-accent hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const token = params.get('token') ?? '';
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const m = useMutation({
    mutationFn: () => api.resetPassword(token, pw, pw2),
    // All sessions were revoked server-side; forget the cached one.
    onSuccess: () => qc.setQueryData(['session'], null),
  });
  if (!token)
    return (
      <AuthLayout title="Invalid link" subtitle="This reset link is incomplete.">
        <Link to="/forgot-password" className="text-[13px] text-accent hover:underline">
          Request a new link
        </Link>
      </AuthLayout>
    );
  return (
    <AuthLayout title="Choose a new password" subtitle="You’ll be signed out everywhere else.">
      {m.isSuccess ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-success/30 bg-success/10 p-4 text-[13px]">Password updated. Sign in with your new password.</div>
          <Link to="/login">
            <Button size="lg" className="w-full">
              Sign in
            </Button>
          </Link>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
          <div className="space-y-1.5">
            <Label htmlFor="pw">New password</Label>
            <Input id="pw" type="password" autoComplete="new-password" minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} className="auth-input" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw2">Confirm password</Label>
            <Input id="pw2" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} className="auth-input" />
          </div>
          {pw2 && pw !== pw2 && <p className="text-[12px] text-danger">Passwords do not match.</p>}
          {m.error && (
            <p className="text-[12.5px] text-danger">
              {errorText(m.error)}{' '}
              <Link to="/forgot-password" className="underline">
                Request a new link
              </Link>
            </p>
          )}
          <SubmitButton busy={m.isPending} disabled={pw !== pw2}>
            Update password
          </SubmitButton>
        </form>
      )}
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { session, refresh } = useSession();
  const sent = useRef(false);
  const m = useMutation({ mutationFn: () => api.verifyEmail(token), onSuccess: () => refresh() });
  useEffect(() => {
    if (token && !sent.current) {
      sent.current = true;
      m.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  return (
    <AuthLayout title="Email verification">
      <div className="mt-4">
        {!token && <p className="text-[13px] text-danger">This verification link is incomplete.</p>}
        {m.isPending && (
          <p className="flex items-center gap-2 text-[13px] text-muted">
            <Loader2 className="size-4 animate-spin" /> Verifying…
          </p>
        )}
        {m.isSuccess && (
          <div className="space-y-4">
            <div className="flex gap-2 rounded-lg border border-success/30 bg-success/10 p-4 text-[13px]">
              <Check className="size-4 text-success" /> Your email is verified.
            </div>
            <Link to={session ? '/app' : '/login'}>
              <Button size="lg" className="w-full">
                {session ? 'Go to workspace' : 'Sign in'}
              </Button>
            </Link>
          </div>
        )}
        {m.error && (
          <div className="space-y-3">
            <p className="text-[13px] text-danger">{errorText(m.error)}</p>
            {session && <ResendVerification />}
          </div>
        )}
      </div>
    </AuthLayout>
  );
}

export function ResendVerification({ className }: { className?: string }) {
  const m = useMutation({ mutationFn: api.resendVerification });
  return (
    <button className={cn('text-[12.5px] font-medium text-accent hover:underline disabled:opacity-50', className)} disabled={m.isPending || m.isSuccess} onClick={() => m.mutate()}>
      {m.isSuccess ? 'Email sent. Check your inbox.' : m.error ? errorText(m.error) : m.isPending ? 'Sending…' : 'Resend verification email'}
    </button>
  );
}

// ───────────── onboarding ─────────────

const STEP_TITLES = ['Account type', 'Business', 'Plan', 'Workspace', 'First project'];

export function OnboardingPage() {
  const { session, currentOrg, refresh } = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [step, setStep] = useState(0);
  const [accountType, setAccountType] = useState<AccountType>(session?.user.accountType ?? 'INDIVIDUAL');
  const [biz, setBiz] = useState({ companyName: '', website: '', country: '' });
  const [plan, setPlan] = useState<'free' | 'premium'>(params.get('plan') === 'premium' ? 'premium' : 'free');
  const [project, setProject] = useState({ name: 'My first tee', template: 'tshirt-classic' });
  const plans = useQuery({ queryKey: ['plans'], queryFn: api.plans, staleTime: 5 * 60_000 });
  const save = useMutation({
    mutationFn: (complete: boolean) => api.onboarding({ accountType, ...Object.fromEntries(Object.entries(biz).filter(([, v]) => v.trim())), complete }),
    onSuccess: (s) => qc.setQueryData(['session'], s),
  });
  const create = useMutation({
    mutationFn: async () => {
      await save.mutateAsync(true);
      return api.createProject(currentOrg!.organizationId, { name: project.name, garmentTemplateId: project.template });
    },
    onSuccess: (p) => nav(`/app/studio/${p.id}`, { replace: true }),
    onError: (e) => handlePlanLimit(e),
  });
  const finish = async (to: string) => {
    await save.mutateAsync(true);
    await refresh();
    nav(to, { replace: true });
  };
  const free = GARMENT_TEMPLATES.filter((t) => t.status === 'available');
  const freeIds = plans.data?.find((p) => p.id === 'free')?.limits.templates;
  const next = () => setStep((s) => Math.min(s + 1, STEP_TITLES.length - 1));
  return (
    <div className="relative flex min-h-full items-center justify-center overflow-hidden bg-[#07100b] p-6">
      <Aurora />
      <MeshField opacity={0.06} />
      <Spotlight />
      <FloatingPieces layout="scatter" className="opacity-40" />
      <div className="relative z-10 w-full max-w-[560px]">
        <div className="mb-8 flex items-center gap-2.5">
          <Logo size={28} />
          <Wordmark size={17} />
          <span className="ml-auto text-[12px] text-faint">
            Step {step + 1} of {STEP_TITLES.length}
          </span>
        </div>
        <div className="mb-8 flex gap-1.5">
          {STEP_TITLES.map((t, i) => (
            <div key={t} className="h-1 flex-1 overflow-hidden rounded-full bg-border">
              <motion.div className="h-full bg-accent" initial={false} animate={{ width: i <= step ? '100%' : '0%' }} transition={{ duration: 0.35 }} />
            </div>
          ))}
        </div>
        <motion.div key={step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.3 }}>
          {step === 0 && (
            <>
              <h1 className="text-[22px] font-semibold tracking-tight">Welcome, {session?.user.name.split(' ')[0]}</h1>
              <p className="mb-6 mt-1 text-[13px] text-muted">How will you use DropMesh?</p>
              <div className="space-y-2">
                {ACCOUNT_TYPES.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setAccountType(t.id)}
                    className={cn('flex w-full items-center gap-3 rounded-xl border p-4 text-left transition', accountType === t.id ? 'border-accent bg-accent/10' : 'border-border hover:border-border-strong')}
                  >
                    <t.icon className="size-5 text-accent" />
                    <div className="flex-1">
                      <div className="text-[13.5px] font-medium">{t.label}</div>
                      <div className="text-[12px] text-muted">{t.hint}</div>
                    </div>
                    {accountType === t.id && <Check className="size-4 text-accent" />}
                  </button>
                ))}
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <h1 className="text-[22px] font-semibold tracking-tight">{accountType === 'INDIVIDUAL' ? 'Your studio' : 'Your business'}</h1>
              <p className="mb-6 mt-1 text-[13px] text-muted">Optional. Used on tech packs and invoices.</p>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>{accountType === 'INDIVIDUAL' ? 'Studio or brand name' : 'Company name'}</Label>
                  <Input className="auth-input" maxLength={100} placeholder={currentOrg?.organizationName} value={biz.companyName} onChange={(e) => setBiz({ ...biz, companyName: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Website</Label>
                    <Input className="auth-input" maxLength={200} placeholder="https://" value={biz.website} onChange={(e) => setBiz({ ...biz, website: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Country</Label>
                    <Input className="auth-input" maxLength={60} value={biz.country} onChange={(e) => setBiz({ ...biz, country: e.target.value })} />
                  </div>
                </div>
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <h1 className="text-[22px] font-semibold tracking-tight">Choose a plan</h1>
              <p className="mb-6 mt-1 text-[13px] text-muted">Start free. You can upgrade any time from Billing.</p>
              <div className="grid grid-cols-2 gap-3">
                {(plans.data ?? []).map((p) => (
                  <button key={p.id} onClick={() => setPlan(p.id)} className={cn('rounded-xl border p-4 text-left transition', plan === p.id ? 'border-accent bg-accent/10' : 'border-border hover:border-border-strong')}>
                    <div className="flex items-center justify-between">
                      <span className="text-[13.5px] font-semibold">{p.name}</span>
                      {p.id === 'premium' && <Sparkles className="size-4 text-accent" />}
                    </div>
                    <div className="mt-2 text-[22px] font-semibold tabular-nums">
                      {p.price}
                      <span className="text-[12px] font-normal text-muted">{p.priceCents ? ' / month' : ''}</span>
                    </div>
                    <ul className="mt-3 space-y-1 text-[11.5px] text-muted">
                      {p.features
                        .filter((f) => f.value !== 'false')
                        .slice(0, 5)
                        .map((f) => (
                          <li key={f.key} className="text-fg/80">
                            {featureText(f)}
                          </li>
                        ))}
                    </ul>
                  </button>
                ))}
              </div>
              {plan === 'premium' && <p className="mt-3 text-[12px] text-muted">{session?.user.emailVerified ? 'You’ll go to secure checkout after setup.' : 'Verify your email first (check your inbox), then upgrade from Billing.'}</p>}
            </>
          )}
          {step === 3 && (
            <>
              <h1 className="text-[22px] font-semibold tracking-tight">Your workspace</h1>
              <p className="mb-6 mt-1 text-[13px] text-muted">{currentOrg?.organizationName} is ready.</p>
              <div className="grid grid-cols-2 gap-3 text-[12.5px]">
                {[
                  ['Projects', 'Each garment design with its versions.'],
                  ['Design Studio', 'Edit the pattern and 3D garment together.'],
                  ['Asset Library', 'Logos, artwork and textures for every project.'],
                  ['Exports', 'Mockups, patterns and tech packs.'],
                ].map(([t, d]) => (
                  <div key={t} className="rounded-xl border border-border bg-panel p-4">
                    <div className="font-medium">{t}</div>
                    <div className="mt-1 text-muted">{d}</div>
                  </div>
                ))}
              </div>
              <p className="mt-4 flex items-center gap-1.5 text-[12px] text-muted">
                <Building2 className="size-3.5" /> Invite teammates later from Settings → Members.
              </p>
            </>
          )}
          {step === 4 && (
            <>
              <h1 className="text-[22px] font-semibold tracking-tight">Start your first project</h1>
              <p className="mb-6 mt-1 text-[13px] text-muted">Pick a garment. You can change everything later.</p>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Project name</Label>
                  <Input className="auth-input" maxLength={120} value={project.name} onChange={(e) => setProject({ ...project, name: e.target.value })} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {free.map((t) => {
                    const locked = Array.isArray(freeIds) && !freeIds.includes(t.id) && plan === 'free';
                    return (
                      <button
                        key={t.id}
                        onClick={() => setProject({ ...project, template: t.id })}
                        className={cn('relative rounded-lg border p-3 text-left text-[12px] transition', project.template === t.id ? 'border-accent bg-accent/10' : 'border-border hover:border-border-strong')}
                      >
                        <Shirt className="mb-1.5 size-4 text-accent" />
                        {t.name}
                        {locked && <span className="absolute right-1.5 top-1.5 rounded bg-accent/15 px-1 text-[9px] font-semibold uppercase text-accent">Premium</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
              {create.error && !(create.error instanceof ApiError && create.error.status === 402) && <p className="mt-3 text-[12.5px] text-danger">{errorText(create.error)}</p>}
            </>
          )}
        </motion.div>
        {save.error && <p className="mt-3 text-[12.5px] text-danger">{errorText(save.error)}</p>}
        <div className="mt-8 flex items-center gap-2">
          {step > 0 && (
            <Button variant="ghost" onClick={() => setStep(step - 1)}>
              Back
            </Button>
          )}
          <button className="ml-auto text-[12.5px] text-muted hover:text-fg" onClick={() => finish('/app')}>
            Skip setup
          </button>
          {step < 2 && (
            <Button size="lg" onClick={() => (step === 1 ? save.mutate(false) : undefined, next())}>
              Continue <ArrowRight />
            </Button>
          )}
          {step === 2 && (
            <Button size="lg" onClick={() => (plan === 'premium' && session?.user.emailVerified ? finish('/app/billing?upgrade=1') : next())}>
              {plan === 'premium' && session?.user.emailVerified ? 'Continue to checkout' : 'Continue'} <ArrowRight />
            </Button>
          )}
          {step === 3 && (
            <Button size="lg" onClick={next}>
              Continue <ArrowRight />
            </Button>
          )}
          {step === 4 && (
            <Button size="lg" disabled={create.isPending || !project.name.trim() || !currentOrg} onClick={() => create.mutate()}>
              {create.isPending ? <Loader2 className="animate-spin" /> : <ArrowRight />} Create & open studio
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
