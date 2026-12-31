"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";
import type { DriveTarget } from "@/lib/drive-oauth-state";

export function DriveConnectionButton(target: DriveTarget) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const response = await fetch("/api/drive/connect", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new FormData(event.currentTarget),
        redirect: "error",
      });
      if (!response.ok) throw new Error("Drive connection request failed");
      const { authorizationUrl } = await response.json();
      const url = new URL(authorizationUrl);
      if (url.origin !== "https://accounts.google.com" || url.pathname !== "/o/oauth2/v2/auth") {
        throw new Error("Unexpected Google authorization URL");
      }
      window.location.assign(url);
    } catch {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <form action="/api/drive/connect" method="post" onSubmit={connect}>
      <input type="hidden" name="scope" value={target.scope} />
      {target.scope !== "individual" && <input type="hidden" name="slug" value={target.slug} />}
      {target.scope === "group" && <input type="hidden" name="groupId" value={target.groupId} />}
      <Button type="submit" variant={target.scope === "individual" ? "primary" : "secondary"} disabled={pending}>
        {pending ? "Opening Google…" : "Connect Google Drive"}
      </Button>
      <Link href="/privacy" className="ml-3 text-sm underline">Google Drive privacy</Link>
      {failed && <p role="alert" className="mt-2 text-sm">Google Drive could not be opened. Try again.</p>}
    </form>
  );
}
