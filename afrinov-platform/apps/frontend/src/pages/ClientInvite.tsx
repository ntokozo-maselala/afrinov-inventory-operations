// The page an invite link opens (ADR-086): /client-invite#<token>. The token is
// in the address's fragment, so it never reaches a server log or another site.
// With no sign-in it shows what the client's person is invited to sign: the
// project, the plan and its steps. With no account for the address they give
// their name and choose a password; with a client account already, its
// password. Accepting signs them in and opens the plan.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, isApiError } from '../api/client';
import { useAuth } from '../auth';
import { Logo } from '../components/Logo';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { Field, Input } from '../components/Field';
import { presentError } from '../lib/errorPresentation';
import { formatDateTime } from '../lib/format';
import { CHECK_LABEL, type QualityCheck } from '../lib/quality';

interface InvitePreview {
  email: string; state: 'WAITING' | 'EXPIRED' | 'ACCEPTED' | 'REVOKED'; superseded: boolean;
  projectNumber: string; projectName: string | null; client: string | null; planNumber: string; revision: number;
  invitedBy: string; expiresAt: string; account: 'NEW' | 'EXISTING';
  steps: Array<{ id: string; number: string; description: string; clientCheck: QualityCheck | null }>;
}

/** The token from the link: everything after '#'. */
export const tokenFromHash = (hash: string) => {
  const raw = hash.replace(/^#/, '');
  // A stray % in a hand-copied link isn't an escape: use the fragment as it is.
  try { return decodeURIComponent(raw).trim(); } catch { return raw.trim(); }
};

export function ClientInvite() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout, acceptClientInvite } = useAuth();
  const token = tokenFromHash(location.hash);
  // What the preview answered, for the token it was asked about: another link opened in
  // the same tab shows nothing of the last one's.
  const [loaded, setLoaded] = useState<{ token: string; preview: InvitePreview | null; failed: string | null } | null>(null);
  const preview = loaded?.token === token ? loaded.preview : null;
  const failed = loaded?.token === token ? loaded.failed : null;
  const loadError = token ? failed : 'This link is incomplete. Open it again from the email Afrinov sent you, or ask for a new one.';
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Nor does the form: what was typed for one link is never sent for another, and
  // an acceptance still under way for the last link neither holds the form nor opens its plan.
  const [formFor, setFormFor] = useState(token);
  if (formFor !== token) {
    setFormFor(token);
    setName('');
    setPassword('');
    setConfirm('');
    setError(null);
    setBusy(false);
  }
  const tokenNow = useRef(token);
  useEffect(() => { tokenNow.current = token; }, [token]);

  useEffect(() => {
    document.title = 'Invitation · Afrinov OMS';
    if (!token) return;
    let live = true;
    api.post<InvitePreview>('/client-invites/preview', { token })
      .then((p) => { if (live) setLoaded({ token, preview: p, failed: null }); })
      .catch((err: unknown) => {
        if (!live) return;
        setLoaded({ token, preview: null, failed: isApiError(err) && err.code === 'NOT_FOUND' ? "This invite link isn't valid any more. It may have been sent again with a new link: use the latest email, or ask Afrinov for a new one." : presentError(err).message });
      });
    return () => { live = false; };
  }, [token]);

  async function accept(e: FormEvent) {
    e.preventDefault();
    if (!preview) return;
    setError(null);
    const isNew = preview.account === 'NEW';
    if (isNew && !name.trim()) { setError('Give your name, as it is to show beside your sign-offs.'); return; }
    if (isNew && password.length < 8) { setError('Choose a password of at least 8 characters.'); return; }
    if (isNew && password !== confirm) { setError('The two passwords are not the same.'); return; }
    if (!isNew && !password) { setError('Enter your password.'); return; }
    setBusy(true);
    try {
      const target = `/quality/${encodeURIComponent(preview.projectNumber)}`;
      await acceptClientInvite(token, isNew ? name.trim() : null, password, target);
      if (tokenNow.current !== token) return;
      navigate(target, { replace: true });
    } catch (err) {
      if (tokenNow.current !== token) return;
      // A wrong password, or too many tries, as the sign-in words it; anything else as the app presents errors.
      setError(isApiError(err) && (err.code === 'UNAUTHENTICATED' || err.code === 'TOO_MANY_REQUESTS') ? err.message : presentError(err).message);
      setBusy(false);
    }
  }

  const closedWhy = preview && (preview.superseded ? 'The plan has been revised since this invite was sent. Ask Afrinov for a new invite.'
    : preview.state === 'EXPIRED' ? 'This invite has expired. Ask Afrinov to send it again.'
      : preview.state === 'REVOKED' ? 'This invite was withdrawn by Afrinov.'
        : preview.state === 'ACCEPTED' ? 'This invite is already accepted. Sign in to see the plan.' : null);

  return (
    <div className="min-h-screen bg-surface-50 flex items-start justify-center p-4 sm:p-10">
      <main className="w-full max-w-2xl surface-card p-6 sm:p-8" aria-labelledby="invite-title">
        <div className="flex items-center gap-3 mb-6">
          <Logo size={36} />
          <span className="text-h3 font-semibold">Afrinov OMS</span>
        </div>
        <h1 id="invite-title" className="text-h2 font-semibold mb-1">Invitation to sign a quality plan</h1>
        {!preview && !loadError && <p className="text-surface-500">Loading the invite…</p>}
        {loadError && <Alert tone="danger" title="Invite not found">{loadError}</Alert>}
        {preview && (
          <>
            <p className="text-surface-600 mb-4">
              {preview.invitedBy} of Afrinov invites <span className="font-medium">{preview.email}</span> to sign
              {' '}{preview.steps.length === 1 ? 'a step' : `${preview.steps.length} steps`} of the Quality Control Plan for
              {' '}<span className="font-medium">{preview.projectNumber}{preview.projectName ? ` · ${preview.projectName}` : ''}</span>
              {preview.client ? `, for ${preview.client}` : ''}.
            </p>
            <section className="mb-5" aria-label="Steps to sign">
              <h2 className="text-sm text-surface-500 mb-1">{preview.planNumber} Rev {preview.revision}: the steps you sign, in column C</h2>
              <ul className="divide-y divide-surface-100 border border-surface-200 rounded text-sm">
                {preview.steps.map((s) => (
                  <li key={s.id} className="p-2 flex gap-3">
                    <span className="text-num text-surface-600 w-10">{s.number}</span>
                    <span className="flex-1">{s.description}</span>
                    {s.clientCheck && <span className="font-mono font-semibold text-surface-600" title={CHECK_LABEL[s.clientCheck]}>{s.clientCheck} <span className="font-sans font-normal text-surface-500">{CHECK_LABEL[s.clientCheck]}</span></span>}
                  </li>
                ))}
              </ul>
            </section>
            {closedWhy ? (
              <Alert tone={preview.state === 'ACCEPTED' ? 'info' : 'warning'} title={closedWhy}>
                {preview.state === 'ACCEPTED' && <Button size="sm" variant="primary" className="mt-2" onClick={() => navigate('/login')}>Sign in</Button>}
              </Alert>
            ) : user ? (
              <Alert tone="info" title={`You're signed in as ${user.name}`}>
                Sign out first, then open this link again to accept the invite as {preview.email}.
                <div className="mt-2"><Button size="sm" variant="secondary" onClick={logout}>Sign out</Button></div>
              </Alert>
            ) : (
              <form onSubmit={(e) => void accept(e)} className="space-y-3" noValidate>
                <p className="text-sm text-surface-600">
                  {preview.account === 'NEW'
                    ? 'Choose a password to make your account. You sign in with this address and password from now on.'
                    : 'You already have an Afrinov account with this address: enter its password to add this plan to it.'}
                  {' '}The link expires {formatDateTime(preview.expiresAt)}.
                </p>
                <Field label="Email" htmlFor="invite-email"><Input id="invite-email" value={preview.email} readOnly disabled /></Field>
                {preview.account === 'NEW' && (
                  <Field label="Your name" htmlFor="invite-name" required help="Shown beside your sign-offs">
                    <Input id="invite-name" autoComplete="name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
                  </Field>
                )}
                <Field label={preview.account === 'NEW' ? 'Choose a password' : 'Password'} htmlFor="invite-password" required help={preview.account === 'NEW' ? 'At least 8 characters' : undefined}>
                  <Input id="invite-password" type="password" autoComplete={preview.account === 'NEW' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
                {preview.account === 'NEW' && (
                  <Field label="Confirm password" htmlFor="invite-confirm" required>
                    <Input id="invite-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                  </Field>
                )}
                {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
                <Button type="submit" variant="primary" loading={busy}>Accept and open the plan</Button>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
