// A submit button that shows it's working: while its form's server
// action runs, it's disabled and shows `pendingText` (useFormStatus
// reads the state of the <form> around it).
"use client";

import type { ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "./ui";

type Props = ComponentProps<typeof Button> & { pendingText?: string };

export function SubmitButton({ pendingText, children, disabled, ...props }: Props) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending || disabled} aria-busy={pending} {...props}>
      {pending && pendingText ? pendingText : children}
    </Button>
  );
}
