// Client pieces on /account: notification settings, this device's
// push notifications, and the calendar feed link.
"use client";

import { useActionState, useEffect, useState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, FormMessage } from "@/components/ui";
import { createCalendarFeed, revokeCalendarFeed, saveNotificationPrefs, type FeedState } from "./actions";

type Kind = { key: string; label: string; email: boolean; push: boolean };

export function NotificationPrefsForm({ kinds, otherPush, digest, pushAvailable }: { kinds: Kind[]; otherPush: boolean; digest: string; pushAvailable: boolean }) {
  const [state, formAction, pending] = useActionState(saveNotificationPrefs, undefined);
  useResultToast(state, { inlineErrors: true });
  return (
    <form action={formAction} className="space-y-4">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="py-1 font-medium">Tell me when…</th>
            <th className="w-16 py-1 text-center font-medium">Email</th>
            {pushAvailable && <th className="w-16 py-1 text-center font-medium">Push</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {kinds.map((k) => (
            <tr key={k.key}>
              <td className="py-2 text-slate-700">{k.label}</td>
              <td className="text-center">
                <input type="checkbox" name={`email_${k.key}`} defaultChecked={k.email} aria-label={`Email: ${k.label}`} className="size-4 accent-indigo-600" />
              </td>
              {pushAvailable && (
                <td className="text-center">
                  <input type="checkbox" name={`push_${k.key}`} defaultChecked={k.push} aria-label={`Push: ${k.label}`} className="size-4 accent-indigo-600" />
                </td>
              )}
            </tr>
          ))}
          {pushAvailable && (
            <tr>
              <td className="py-2 text-slate-700">Anything else (comments, invites…)</td>
              <td className="text-center text-xs text-slate-400">digest</td>
              <td className="text-center">
                <input type="checkbox" name="push_other" defaultChecked={otherPush} aria-label="Push: anything else" className="size-4 accent-indigo-600" />
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {/* Without push, the hidden "push" values are kept as they were */}
      {!pushAvailable && kinds.map((k) => k.push && <input key={k.key} type="hidden" name={`push_${k.key}`} value="on" />)}
      {!pushAvailable && otherPush && <input type="hidden" name="push_other" value="on" />}
      <label className="block text-sm">
        <span className="font-medium text-slate-700">Summary email (digest)</span>
        <select name="digest" defaultValue={digest} className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm">
          <option value="weekly">Weekly (Sundays)</option>
          <option value="daily">Daily</option>
          <option value="off">Off</option>
        </select>
        <span className="mt-1 block text-xs text-slate-500">Overdue and upcoming tasks, things waiting for you, deadlines and unread notifications.</span>
      </label>
      <FormMessage error={state?.message} />
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : "Save notification settings"}
      </Button>
    </form>
  );
}

// The VAPID public key comes as URL-safe base64; the browser wants bytes
function keyBytes(base64url: string) {
  const padded = (base64url + "===".slice((base64url.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

export function PushControls({ publicKey }: { publicKey: string }) {
  const [status, setStatus] = useState<"loading" | "unsupported" | "denied" | "on" | "off">("loading");
  const [message, setMessage] = useState("");

  // Ask the browser what's possible and whether this device is already on
  useEffect(() => {
    async function check() {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return "unsupported" as const;
      if (Notification.permission === "denied") return "denied" as const;
      const reg = await navigator.serviceWorker.ready;
      return (await reg.pushManager.getSubscription()) ? ("on" as const) : ("off" as const);
    }
    check()
      .then(setStatus)
      .catch(() => setStatus("off"));
  }, []);

  async function enable() {
    setMessage("");
    try {
      if ((await Notification.requestPermission()) !== "granted") return setStatus("denied");
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      const res = await fetch("/api/push/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
      if (!res.ok) throw new Error();
      setStatus("on");
      location.reload(); // show it in the device list
    } catch {
      setMessage("Couldn't turn on notifications on this device.");
    }
  }

  async function disable() {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await fetch("/api/push/subscribe", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
      await sub.unsubscribe();
    }
    setStatus("off");
    location.reload();
  }

  return (
    <div className="space-y-2">
      {status === "unsupported" && <p className="text-sm text-slate-600">This browser can&apos;t show notifications.</p>}
      {status === "denied" && <p className="text-sm text-slate-600">Notifications are blocked for this site in your browser settings.</p>}
      {status === "off" && <Button type="button" onClick={enable}>Enable on this device</Button>}
      {status === "on" && (
        <Button type="button" variant="secondary" onClick={disable}>
          Disable on this device
        </Button>
      )}
      {message && <FormMessage error={message} />}
      <p className="text-xs text-slate-500">iPhone or iPad: tap Share → <strong>Add to Home Screen</strong> first, then open the app from there to turn notifications on.</p>
    </div>
  );
}

export function CalendarFeedControls({ active }: { active: boolean }) {
  const [created, createAction, creating] = useActionState<FeedState, FormData>(createCalendarFeed, undefined);
  const [revoked, revokeAction, revoking] = useActionState<FeedState, FormData>(revokeCalendarFeed, undefined);
  useResultToast(created, { inlineErrors: true });
  useResultToast(revoked, { inlineErrors: true });
  const url = created?.url && !revoked ? created.url : null;
  return (
    <div className="space-y-3">
      {url && (
        <div>
          <label htmlFor="calendar-url" className="text-sm font-medium text-slate-700">
            Your calendar link (shown only now: copy it)
          </label>
          <input id="calendar-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="mt-1 block w-full rounded-md border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900" />
        </div>
      )}
      <FormMessage error={created?.message} />
      <div className="flex flex-wrap gap-2">
        <form action={createAction}>
          <Button type="submit" variant="secondary" disabled={creating}>
            {active || url ? "Make a new link" : "Make my calendar link"}
          </Button>
        </form>
        {(active || url) && (
          <form action={revokeAction}>
            <Button type="submit" variant="secondary" disabled={revoking} className="text-rose-700">
              Turn off the link
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
