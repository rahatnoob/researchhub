// =============================================================
// TURNSTILE WIDGET — Cloudflare's bot check, inside a form.
// It puts a hidden "cf-turnstile-response" field into the form; the
// server checks it (src/lib/turnstile.ts).
//   mode "real" → loads Cloudflare's script (explicit rendering) and draws the widget
//   mode "mock" → (tests) a hidden field with the token "mock-pass"
//   mode "off"  → nothing
// `resetKey` changes after each submit, so the widget makes a fresh token
// (tokens are single use).
// The script is added by this component's code, which the CSP allows
// through 'strict-dynamic' (no 'unsafe-inline' needed).
// =============================================================
"use client";

import { useEffect, useRef, useState } from "react";

type TurnstileApi = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;
function loadScript() {
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load the bot check"));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function Turnstile({ mode, siteKey, resetKey }: { mode: "real" | "mock" | "off"; siteKey?: string; resetKey?: unknown }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (mode !== "real" || !siteKey || !box.current) return;
    const el = box.current;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !window.turnstile) return;
        widget.current = window.turnstile.render(el, { sitekey: siteKey, theme: "auto", size: "flexible" });
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [mode, siteKey]);

  // A new token after every submit
  useEffect(() => {
    if (resetKey !== undefined && widget.current && window.turnstile) window.turnstile.reset(widget.current);
  }, [resetKey]);

  if (mode === "off") return null;
  if (mode === "mock") return <input type="hidden" name="cf-turnstile-response" value="mock-pass" />;
  return (
    <div>
      <div ref={box} className="min-h-[65px]" />
      {failed && <p className="text-sm text-rose-600">The bot check couldn&apos;t load. Check your connection and reload the page.</p>}
    </div>
  );
}
