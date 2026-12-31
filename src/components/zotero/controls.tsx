"use client";
import { useActionState, useState } from "react";
import { keyAction } from "./actions";
import { Button } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";

export function Keys({ scope, active }: { scope: string; active: boolean }) {
  const [shown, reveal] = useState(false);
  const [result, action, pending] = useActionState(keyAction, "");
  return (
    <form action={action} onSubmit={() => reveal(false)} className="space-y-3">
      <input type="hidden" name="scope" value={scope} />
      <div className="flex flex-wrap gap-2">
        {active ? (
          <>
            <ConfirmButton name="op" value="issue" message="Replace this key? Existing connectors using it will stop.">
              Replace key
            </ConfirmButton>
            <ConfirmButton
              variant="secondary"
              name="op"
              value="revoke"
              message="Revoke this connector key? Your files will remain."
            >
              Revoke key
            </ConfirmButton>
          </>
        ) : (
          <Button type="submit" name="op" value="issue" disabled={pending}>
            Create connector key
          </Button>
        )}
      </div>
      {result.startsWith("rh_") ? (
        <>
          <label className="block text-sm">
            Save this key now. It is shown only once.
            <input
              className="mt-1 block w-full rounded border bg-surface p-2 font-mono"
              aria-label="Connector key"
              type={shown ? "text" : "password"}
              readOnly
              value={result}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <Button type="button" variant="secondary" onClick={() => reveal(!shown)}>
            {shown ? "Hide key" : "Show key to copy"}
          </Button>
        </>
      ) : (
        <p role="status">{result}</p>
      )}
    </form>
  );
}
export function Download({
  id,
  name,
  size,
  digest,
  part,
  link,
}: {
  id: string;
  name: string;
  size: number;
  digest: string;
  part: number;
  link?: string;
}) {
  const [status, set] = useState("");
  async function download() {
    set("Downloading…");
    try {
      const chunks: ArrayBuffer[] = [];
      for (let i = 0; i * part < size; i++) {
        const r = await fetch("/api/zotero?id=" + id + "&part=" + i, { cache: "no-store" });
        if (!r.ok) throw Error();
        chunks.push(await r.arrayBuffer());
      }
      const blob = new Blob(chunks, { type: "application/octet-stream" });
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
      if (blob.size !== size || hash !== digest) throw Error();
      const a = document.createElement("a");
      a.download = name;
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      set("Verified");
    } catch {
      set("Download failed or file integrity check failed. Try again.");
    }
  }
  return (
    <div className="flex flex-wrap gap-3 text-sm">
      <button className="text-indigo-700 underline" disabled={status === "Downloading…"} onClick={download}>
        Download
      </button>
      {link && (
        <button
          className="text-indigo-700 underline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(location.origin + link);
              set("Copied");
            } catch {
              set(location.origin + link);
            }
          }}
        >
          Copy Zotero link
        </button>
      )}
      <span role="status" className="break-all">
        {status}
      </span>
    </div>
  );
}
