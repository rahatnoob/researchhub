"use client";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { authorize, manage } from "./actions";
import { refreshNext, syncItem } from "../zotero-actions";
type Scope = { slug: string; actor: string };
const primary = "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50";
const secondary = "rounded-lg border border-slate-300 px-3 py-2 text-sm text-indigo-700 disabled:opacity-50";
export function Account({
  slug,
  actor,
  ready,
  oauth,
  account,
  username,
  automatic,
}: Scope & { ready: boolean; oauth: boolean; account?: string; username?: string; automatic?: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  function run(fd: FormData) {
    setError("");
    start(async () => {
      try {
        const result = await authorize(slug, actor, fd);
        if (result.message) setError(result.message);
        else if (result.url) window.location.assign(result.url);
        else router.refresh();
      } catch {
        setError("Unable to connect. Please try again.");
      }
    });
  }
  function change(op: string) {
    if (!account) return;
    if (
      op === "disconnect" &&
      !window.confirm(
        "Disconnect Zotero? Saved copies stay private in ResearchHub. Revoke the key in Zotero if you no longer need it.",
      )
    )
      return;
    start(async () => {
      try {
        await manage(slug, actor, account, op);
        router.refresh();
      } catch {
        setError("Reload and try again.");
      }
    });
  }
  if (!ready)
    return <p>Account connections are unavailable. You can still import individual items from the library.</p>;
  return (
    <div className="space-y-4 text-sm">
      {account ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-lg font-semibold">{username}</p>
              <p className="text-emerald-700">Connected · {automatic ? "Automatic refresh on" : "Refresh paused"}</p>
            </div>
            <div className="flex gap-2">
              <button disabled={busy} className={secondary} onClick={() => change(automatic ? "pause" : "resume")}>
                {automatic ? "Pause refresh" : "Resume refresh"}
              </button>
              <button disabled={busy} className={secondary} onClick={() => change("disconnect")}>
                Disconnect
              </button>
            </div>
          </div>
          <p className="text-slate-600">
            While this library is open, ResearchHub checks one linked reference per minute for new citation details and
            notes. Edited notes stay private until you choose to send them.
          </p>
        </>
      ) : (
        <>
          <p className="max-w-2xl leading-6">
            Choose papers from your personal or group libraries. ResearchHub stores your access key encrypted for this
            workspace. Selected references and notes refresh while your library is open. You control what goes back to
            Zotero.
          </p>
          {oauth && (
            <button
              disabled={busy}
              className={primary}
              onClick={() => {
                const fd = new FormData();
                fd.set("method", "oauth");
                run(fd);
              }}
            >
              Continue to Zotero
            </button>
          )}
          <details open={!oauth}>
            <summary className="cursor-pointer font-medium text-indigo-700">
              {oauth ? "Use an API key instead" : "Connect once with a Zotero key"}
            </summary>
            <ol className="my-4 list-decimal space-y-2 pl-5">
              <li>
                Open{" "}
                <a
                  className="text-indigo-700 underline"
                  target="_blank"
                  rel="noreferrer"
                  href="https://www.zotero.org/settings/keys"
                >
                  Zotero key settings ↗
                </a>{" "}
                and create a private key named ResearchHub.
              </li>
              <li>Allow library and note access. Enable writing only if you want to send changes back.</li>
              <li>Paste the key below. We’ll find your libraries automatically.</li>
            </ol>
            <form
              method="post"
              autoComplete="off"
              className="flex max-w-xl flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                e.currentTarget.reset();
                run(fd);
              }}
            >
              <input
                aria-label="Zotero connection key"
                autoComplete="new-password"
                data-1p-ignore="true"
                data-lpignore="true"
                className="min-w-0 grow rounded-lg border border-slate-300 p-2"
                name="key"
                placeholder="Paste Zotero key"
                type="password"
                required
              />
              <button disabled={busy} className={primary}>
                {busy ? "Connecting…" : "Connect account"}
              </button>
            </form>
          </details>
        </>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
type Row = { key: string; title: string; details: string; id?: string };
export function Pick({
  slug,
  actor,
  account,
  library,
  items,
}: Scope & { account: string; library: string; items: Row[] }) {
  const [busy, start] = useTransition();
  const [errors, set] = useState<Record<string, string>>({});
  const [saved, remember] = useState<Record<string, string>>({});
  function pick(row: Row) {
    const fd = new FormData();
    const [type, id] = library.split("/");
    fd.set("connected", "yes");
    fd.set("account", account);
    fd.set("library", type);
    fd.set("number", id);
    fd.set("key", row.key);
    start(async () => {
      try {
        const result = await syncItem(slug, actor, "", 0, fd);
        if (result.savedId) {
          const value = result.savedId;
          remember((prev) => ({ ...prev, [row.key]: value }));
        } else set((prev) => ({ ...prev, [row.key]: result.message ?? "Try again." }));
      } catch {
        set((prev) => ({ ...prev, [row.key]: "Import interrupted. Reload to check before retrying." }));
      }
    });
  }
  if (!items.length) return <p className="py-7">No matching references here. Try a different collection or search.</p>;
  return (
    <ul className="mt-4 divide-y divide-slate-200" aria-label="Zotero references">
      {items.map((row) => {
        const id = row.id || saved[row.key];
        return (
          <li key={row.key} className="flex flex-wrap items-center justify-between gap-4 py-4">
            <div className="min-w-0 flex-1 basis-56 break-words">
              <h3 className="font-semibold">{row.title}</h3>
              <p className="text-sm text-slate-600">{row.details}</p>
              {!id && errors[row.key] && (
                <p role="alert" className="text-sm text-red-700">
                  {errors[row.key]}
                </p>
              )}
            </div>
            {id ? (
              <Link className={secondary} href={"/t/" + slug + "/library/" + id}>
                Open reader →
              </Link>
            ) : (
              <button className={primary} disabled={busy} onClick={() => pick(row)}>
                Import
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
export function Refresh({ slug, actor }: Scope) {
  const [message, set] = useState("");
  useEffect(() => {
    let active = true,
      running = false;
    const tick = async () => {
      if (!active || running || document.hidden) return;
      running = true;
      try {
        const text = await refreshNext(slug, actor);
        if (active && text) set(text);
      } catch {
        if (active) set("Refresh interrupted. Retrying in a minute.");
      } finally {
        running = false;
      }
    };
    const initial = setTimeout(tick, 1200);
    const timer = setInterval(tick, 60000);
    return () => {
      active = false;
      clearInterval(timer);
      clearTimeout(initial);
    };
  }, [actor, slug]);
  return message ? (
    <p role="status" className="mt-2 text-xs text-slate-600">
      {message}
    </p>
  ) : null;
}
