// Login.jsx — the sign-in page (ux-playbook round, step 8).
//
// No box: the "Keep" title, one line, two fields and one filled button sit on
// the page itself. Errors appear under the field they're about. A wrong
// password clears that field and puts the cursor back in it. The fields carry
// autocomplete hints so password managers fill them, and it's a real <form>,
// so Enter submits.

import React, { useState, useRef, useEffect } from 'react';
import { EyeIcon, EyeOffIcon } from './Icons';

// Shake the form once to say "that didn't work" (skipped for reduced motion in CSS).
export function shake(form) {
  if (!form) return;
  form.classList.remove('shake');
  void form.offsetWidth;   // restart the animation
  form.classList.add('shake');
}

// Read the server's error without assuming the reply is JSON (a rate-limit
// reply or a proxy error page may not be).
export async function readError(res, fallback) {
  try { const data = await res.json(); return data?.error || fallback; } catch { return fallback; }
}

// A password field with the show/hide eye. `show` is shared by the caller so
// Setup's two boxes show and hide together.
export function PasswordField({ id, inputRef, value, onChange, show, onToggle, autoComplete, onKeyDown, onKeyUp, invalid }) {
  return (
    <div className="ck-field">
      <input ref={inputRef} id={id} type={show ? 'text' : 'password'} value={value} autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} onKeyUp={onKeyUp}
        aria-invalid={invalid || undefined} aria-describedby={`${id}-say`} />
      {onToggle && (
        <button type="button" className="ck-icon-btn" onClick={onToggle} aria-pressed={show}
          aria-label={show ? 'Hide password' : 'Show password'} title={show ? 'Hide password' : 'Show password'}>
          {show ? <EyeOffIcon size={17} /> : <EyeIcon size={17} />}
        </button>
      )}
    </div>
  );
}

export default function Login({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show,     setShow]     = useState(false);
  const [error,    setError]    = useState(null);   // { at: 'user' | 'pw', text }
  const [caps,     setCaps]     = useState(false);
  const [loading,  setLoading]  = useState(false);
  const formRef = useRef(null);
  const userRef = useRef(null);
  const passwordRef = useRef(null);

  useEffect(() => { userRef.current?.focus(); }, []);

  const fail = (at, text) => {
    setError({ at, text });
    shake(formRef.current);
    // Deferred a tick so it runs after React has re-rendered the field.
    setTimeout(() => (at === 'user' ? userRef : passwordRef).current?.focus(), 0);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    if (!username.trim()) return fail('user', 'Type your username.');
    if (!password) return fail('pw', 'Type your password.');
    setLoading(true);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      if (res.ok) { setLoading(false); onLogin(await res.json()); return; }
      const msg = res.status === 401 ? "That username and password don't match."
        : res.status === 429 ? 'Too many tries. Wait a few minutes, then try again.'
        : await readError(res, "Couldn't sign in. Try again.");
      setPassword('');
      fail('pw', msg);
    } catch {
      fail('pw', "Can't reach Keep right now. Check your connection and try again.");
    }
    setLoading(false);
  };

  // Caps Lock note: read from the key events in the password box.
  const onPwKey = (e) => { if (e.getModifierState) setCaps(e.getModifierState('CapsLock')); };

  return (
    <main className="ck-auth ck">
      <form ref={formRef} onSubmit={handleSubmit} noValidate>
        <p className="mark">Keep</p>
        <h1>Sign in</h1>

        <label className="ck-lbl" htmlFor="auth-user">Username</label>
        <div className="ck-field">
          <input ref={userRef} id="auth-user" name="username" autoComplete="username" autoCapitalize="off" spellCheck={false}
            value={username} aria-invalid={error?.at === 'user' || undefined} aria-describedby="auth-user-say"
            onChange={(e) => { setUsername(e.target.value); if (error?.at === 'user') setError(null); }} />
        </div>
        {error?.at === 'user' && <div className="say err" id="auth-user-say" role="alert">{error.text}</div>}

        <label className="ck-lbl" htmlFor="auth-pw">Password</label>
        <PasswordField id="auth-pw" inputRef={passwordRef} value={password} show={show} onToggle={() => setShow((s) => !s)}
          autoComplete="current-password" onKeyDown={onPwKey} onKeyUp={onPwKey} invalid={error?.at === 'pw'}
          onChange={(v) => { setPassword(v); if (error?.at === 'pw') setError(null); }} />
        {error?.at === 'pw'
          ? <div className="say err" id="auth-pw-say" role="alert">{error.text}</div>
          : <div className="say" id="auth-pw-say">{caps ? 'Caps Lock is on.' : ''}</div>}

        <button type="submit" className="ck-primary go" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}
