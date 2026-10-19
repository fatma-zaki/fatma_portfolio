"use client";

import { useState } from "react";
import { LockKeyhole } from "lucide-react";

export default function AdminLoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      window.location.href = "/admin";
      return;
    }
    const json = await res.json().catch(() => ({}));
    setError(json.error ?? "Couldn't sign in");
    setBusy(false);
  };

  return (
    <main className="grid min-h-screen place-items-center bg-abyss px-4 font-body text-primary">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-5 rounded-card border border-line bg-surface/70 p-6 shadow-card"
      >
        <div className="space-y-1">
          <p className="flex items-center gap-2 font-tech text-[11px] uppercase tracking-[0.2em] text-gold-ink">
            <LockKeyhole size={13} /> Portfolio admin
          </p>
          <h1 className="font-display text-xl">Sign in</h1>
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-secondary">Password</span>
          <input
            type="password"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-brand border border-line bg-abyss/50 px-3 py-2 text-sm text-primary outline-none
                       transition focus:border-gold/60 focus:shadow-focus-gold"
          />
        </label>
        {error && <p className="text-sm text-danger">{error}</p>}
        <button
          type="submit"
          disabled={busy || !password}
          className="w-full rounded-brand bg-gold px-4 py-2 text-sm font-semibold text-abyss transition disabled:opacity-40"
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
