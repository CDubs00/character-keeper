// Setup.jsx — first-run setup: make the admin account (ux-playbook round, step 8).
//
// Same page as sign-in. Under the password a live count says how many
// characters are still needed. The length (10) matches the server's rule in
// backend/validatePassword.js; the server still has the final say, and its
// message (for example a too-common password) shows under the password box.

import React, { useState, useRef, useEffect } from 'react';
import { PasswordField, shake, readError } from './Login';

const MIN_PASSWORD = 10;   // keep in step with backend/validatePassword.js
const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;   // same rule as backend/validateUsername.js

export default function Setup({ onSetup }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm,  setConfirm]  = useState('');
  const [show,     setShow]     = useState(false);
  const [error,    setError]    = useState(null);   // { at: 'user' | 'pw' | 'pw2', text }
  const [loading,  setLoading]  = useState(false);
  const formRef = useRef(null);
  const refs = { user: useRef(null), pw: useRef(null), pw2: useRef(null) };

  useEffect(() => { refs.user.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fail = (at, text) => {
    setError({ at, text });
    shake(formRef.current);
    setTimeout(() => refs[at].current?.focus(), 0);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    const name = username.trim();
    if (!name) return fail('user', 'Type a username.');
    if (!USERNAME_RE.test(name) || name === '.' || name === '..') return fail('user', 'Use 3 to 32 letters, numbers, dots, dashes or underscores.');
    if (password.length < MIN_PASSWORD) return fail('pw', `The password needs at least ${MIN_PASSWORD} characters.`);
    if (password !== confirm) return fail('pw2', "The two passwords aren't the same.");
    setLoading(true);
    try {
      const res = await fetch('/api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name, password }),
      });
      if (res.ok) { setLoading(false); onSetup(await res.json()); return; }
      const msg = await readError(res, "Couldn't make the account. Try again.");
      setLoading(false);
      // Username problems go under the username; everything else (a weak
      // password, setup already done) under the password.
      return fail(/username/i.test(msg) ? 'user' : 'pw', msg);
    } catch {
      setLoading(false);
      return fail('pw', "Can't reach Keep right now. Check your connection and try again.");
    }
  };

  const clear = (at) => { if (error?.at === at) setError(null); };
  const left = MIN_PASSWORD - password.length;

  return (
    <main className="ck-auth ck">
      <form ref={formRef} onSubmit={handleSubmit} noValidate>
        <p className="mark">Keep</p>
        <h1>Make the admin account to get started.</h1>

        <label className="ck-lbl" htmlFor="auth-user">Username</label>
        <div className="ck-field">
          <input ref={refs.user} id="auth-user" name="username" autoComplete="username" autoCapitalize="off" spellCheck={false}
            value={username} aria-invalid={error?.at === 'user' || undefined} aria-describedby="auth-user-say"
            onChange={(e) => { setUsername(e.target.value); clear('user'); }} />
        </div>
        {error?.at === 'user' && <div className="say err" id="auth-user-say" role="alert">{error.text}</div>}

        <label className="ck-lbl" htmlFor="auth-pw">Password</label>
        <PasswordField id="auth-pw" inputRef={refs.pw} value={password} show={show} onToggle={() => setShow((s) => !s)}
          autoComplete="new-password" invalid={error?.at === 'pw'}
          onChange={(v) => { setPassword(v); clear('pw'); }} />
        {error?.at === 'pw'
          ? <div className="say err" id="auth-pw-say" role="alert">{error.text}</div>
          : <div className={'say' + (left <= 0 ? ' ok' : '')} id="auth-pw-say">
              {left <= 0 ? 'Long enough.' : `At least ${MIN_PASSWORD} characters.${password ? ` ${left} to go.` : ''}`}
            </div>}

        <label className="ck-lbl" htmlFor="auth-pw2">Type it again</label>
        <PasswordField id="auth-pw2" inputRef={refs.pw2} value={confirm} show={show}
          autoComplete="new-password" invalid={error?.at === 'pw2'}
          onChange={(v) => { setConfirm(v); clear('pw2'); }} />
        <div className={'say' + (error?.at === 'pw2' ? ' err' : '')} id="auth-pw2-say" role={error?.at === 'pw2' ? 'alert' : undefined}>
          {error?.at === 'pw2' ? error.text : ''}
        </div>

        <button type="submit" className="ck-primary go" disabled={loading}>{loading ? 'Making it…' : 'Create admin account'}</button>
      </form>
    </main>
  );
}
