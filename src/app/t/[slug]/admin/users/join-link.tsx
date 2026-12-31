"use client";
import { useSyncExternalStore } from "react";
import { CopyButton } from "@/components/copy-button";

const subscribe = () => () => {};
export function JoinLink({ url }: { url: string }) {
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );
  const full = url.startsWith("/") ? origin + url : url;
  return (
    <>
      <code data-testid="workspace-join-url" className="rounded bg-slate-100 px-2 py-1 text-xs break-all select-all">
        {full}
      </code>
      <CopyButton text={full} label="Copy join link" />
    </>
  );
}
