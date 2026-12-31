"use client";

import { useActionState, useState } from "react";
import { Turnstile } from "@/components/turnstile";
import { Button, Field, FormMessage } from "@/components/ui";
import { createWorkspace } from "./actions";

type BotCheck = { mode: "real" | "mock" | "off"; siteKey?: string };

function slugify(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 50);
}

export function NewWorkspaceForm({ botCheck }: { botCheck: BotCheck }) {
  const [state, formAction, pending] = useActionState(createWorkspace, undefined);
  const [slug, setSlug] = useState(state?.values?.slug ?? "");
  const [slugEdited, setSlugEdited] = useState(!!state?.values?.slug);

  return (
    <form action={formAction} className="space-y-4">
      <FormMessage error={state?.message} />
      <Field
        label="Workspace name"
        name="name"
        placeholder="e.g. Robotics Research Lab"
        defaultValue={state?.values?.name}
        errors={state?.errors?.name}
        onChange={(e) => {
          if (!slugEdited) setSlug(slugify(e.currentTarget.value));
        }}
        required
      />
      <Field
        label="Workspace URL"
        name="slug"
        placeholder="robotics-lab"
        value={slug}
        onChange={(e) => {
          setSlugEdited(true);
          setSlug(e.currentTarget.value.toLowerCase());
        }}
        hint="Your workspace will live at /t/<url>. Use 3–50 lowercase letters, numbers, or hyphens."
        errors={state?.errors?.slug}
        required
      />
      <Field
        label="Description (optional)"
        name="description"
        placeholder="Department or lab focus"
        defaultValue={state?.values?.description}
        errors={state?.errors?.description}
      />
      <Turnstile {...botCheck} resetKey={state} />
      <Button type="submit" disabled={pending}>
        {pending ? "Creating workspace..." : "Create workspace"}
      </Button>
    </form>
  );
}
