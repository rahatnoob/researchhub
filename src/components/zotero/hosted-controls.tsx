"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";
import { hostedKeyAction } from "./hosted-actions";

export function HostedControls({ hosted }: { hosted: boolean }) {
  const [message, action, pending] = useActionState(hostedKeyAction, "");
  const [shown, setShown] = useState(false);
  return (
    <form action={action} onSubmit={() => setShown(false)} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {hosted && (<>
          <ConfirmButton name="operation" value="issue" message="Generate a password? This replaces any existing hosted WebDAV password.">
            Generate password
          </ConfirmButton>
          <ConfirmButton variant="secondary" name="operation" value="revoke" message="Revoke the password? Zotero sync will pause.">
            Revoke password
          </ConfirmButton>
        </>)}
        <ConfirmButton variant="secondary" name="operation" value="disconnect" message="Disconnect Drive? ResearchHub access to files using this connection will pause.">
          Disconnect Drive
        </ConfirmButton>
      </div>
      {!pending && message.startsWith("rh_") ? (
        <div className="space-y-2">
          <label className="block text-sm">
            Save your WebDAV password. It is shown only once.
            <input
              className="mt-1 block w-full rounded border bg-surface p-2 font-mono"
              type={shown ? "text" : "password"}
              readOnly
              value={message}
              onFocus={(event) => event.target.select()}
            />
          </label>
          <Button type="button" variant="secondary" onClick={() => setShown(!shown)}>
            {shown ? "Hide password" : "Show password"}
          </Button>
        </div>
      ) : (
        <p role="status">{pending ? "Saving…" : message}</p>
      )}
    </form>
  );
}
