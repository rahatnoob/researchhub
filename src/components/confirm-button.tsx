// A submit button that asks "Are you sure?" first.
// It needs the browser's confirm() popup, so it's a client component.
// While the form's action runs, it's disabled (useFormStatus).
"use client";

import type { ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "./ui";

type Props = ComponentProps<typeof Button> & { message: string };

export function ConfirmButton({ message, onClick, disabled, ...props }: Props) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      disabled={pending || disabled}
      aria-busy={pending}
      onClick={(e) => {
        const form = e.currentTarget.form;
        if (form && !form.noValidate && !e.currentTarget.formNoValidate && !form.reportValidity()) {
          e.preventDefault();
          return;
        }
        if (!window.confirm(message)) e.preventDefault();
        else onClick?.(e);
      }}
      {...props}
    />
  );
}
