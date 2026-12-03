import { useState, type FormEvent } from 'react';

interface Props {
  /** The previous attempt failed. */
  failed: boolean;
  onSubmit: (token: string) => void;
}

export function LoginForm({ failed, onSubmit }: Props) {
  const [token, setToken] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (token.trim()) onSubmit(token.trim());
  };

  return (
    <main className="screen">
      <form className="login card" onSubmit={submit}>
        <h1>Knowledge base</h1>
        <label htmlFor="token">Access token</label>
        <input
          id="token"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          aria-describedby="token-hint"
          aria-invalid={failed}
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
        {failed && (
          <p role="alert" className="error">
            Wrong token
          </p>
        )}
        <button type="submit" className="button primary">
          Log in
        </button>
        <p id="token-hint" className="muted small">
          The API_TOKEN value from the .env file
        </p>
      </form>
    </main>
  );
}
