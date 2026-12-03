import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, useSession } from '../api.js';
import { Brand } from '../ui.jsx';

export function Auth({ register = false }) {
  const user = useSession((state) => state.user);
  const save = useSession((state) => state.save);
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const next = location.state?.next || '/';
  if (user && !user.isGuest) return <Navigate to={next} replace />;
  const heading = register ? 'Create your account' : 'Welcome back';
  async function submit(event) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    if (register && input.password !== input.confirm) return setError('Passwords must match.');
    if (new TextEncoder().encode(input.password).length > 72) return setError('Use a password of at most 72 bytes.');
    setError('');
    setPending(true);
    try {
      save(await api.post('/auth/' + (register ? 'register' : 'login'), input));
      navigate(next, { replace: true, state: { create: location.state?.create } });
    } catch (err) { setError(err.message); }
    finally { setPending(false); }
  }
  return <section className="auth-wrap">
    <div className="auth-card"><Brand /><h1>{heading}</h1><p>{register ? 'Join a room and listen together.' : 'Sign in to your listening rooms.'}</p>
      <form className="form" onSubmit={submit}>
        {register && <label>Name<input required name="name" minLength="2" maxLength="60" autoComplete="name" /></label>}
        <label>Email<input required name="email" type="email" autoComplete="email" /></label>
        <label>Password<input required name="password" type="password" minLength="8" maxLength="72" autoComplete={register ? 'new-password' : 'current-password'} /></label>
        {register && <label>Confirm password<input required name="confirm" type="password" minLength="8" maxLength="72" autoComplete="new-password" /></label>}
        {error && <p role="alert" className="error">{error}</p>}
        <button className="button primary" disabled={pending}>{pending ? 'Please wait…' : register ? 'Create account' : 'Sign in'}</button>
      </form>
      <p>{register ? 'Already have an account? ' : 'New to SyncBeat? '}<Link to={register ? '/login' : '/register'} state={location.state}>{register ? 'Sign in' : 'Create an account'}</Link></p>
    </div>
  </section>;
}
