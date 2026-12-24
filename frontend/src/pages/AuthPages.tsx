import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { InlineError } from '../components/States';

function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const { login, signup } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = mode === 'login' ? await login(form.email, form.password) : await signup(form.name, form.email, form.password);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from ?? (user.role === 'admin' ? '/admin/dashboard' : '/'), { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (field: string) =>
    error instanceof ApiError ? error.details?.find((d) => d.field === field)?.message : undefined;

  return (
    <div className="mx-auto max-w-sm">
      <h1 className="mb-6 text-2xl font-bold">{mode === 'login' ? 'Log in' : 'Create your account'}</h1>
      <form onSubmit={submit} className="card space-y-4 p-6" noValidate>
        {mode === 'signup' && (
          <div>
            <label className="label" htmlFor="name">Name</label>
            <input id="name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            {fieldError('name') && <p className="mt-1 text-xs text-red-600">{fieldError('name')}</p>}
          </div>
        )}
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          {fieldError('email') && <p className="mt-1 text-xs text-red-600">{fieldError('email')}</p>}
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            className="input"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            required
          />
          {mode === 'signup' && <p className="mt-1 text-xs text-slate-500">At least 8 characters, with a letter and a number.</p>}
          {fieldError('password') && <p className="mt-1 text-xs text-red-600">{fieldError('password')}</p>}
        </div>
        {!(error instanceof ApiError && error.details) && <InlineError error={error} />}
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Sign up'}
        </button>
        <p className="text-center text-sm text-slate-600">
          {mode === 'login' ? (
            <>No account? <Link className="text-indigo-700" to="/signup">Sign up</Link></>
          ) : (
            <>Already registered? <Link className="text-indigo-700" to="/login">Log in</Link></>
          )}
        </p>
      </form>
    </div>
  );
}

export const LoginPage = () => <AuthForm mode="login" />;
export const SignupPage = () => <AuthForm mode="signup" />;
