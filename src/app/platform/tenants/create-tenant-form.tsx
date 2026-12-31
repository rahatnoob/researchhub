"use client";

import { useActionState, useState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage } from "@/components/ui";
import { createPlatformTenant } from "./actions";

function toSlug(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export function CreateTenantForm() {
  const [state, formAction, pending] = useActionState(createPlatformTenant, undefined);
  useResultToast(state, { inlineErrors: true });
  const [name, setName] = useState(state?.values?.name ?? "");
  const [slug, setSlug] = useState(state?.values?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(false);

  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <FormMessage error={state?.message} />
      </div>
      <Field
        label="Workspace name"
        name="name"
        placeholder="Bioinformatics Lab"
        value={name}
        onChange={(e) => {
          const next = e.target.value;
          setName(next);
          if (!slugTouched) setSlug(toSlug(next));
        }}
        errors={state?.errors?.name}
        required
      />
      <Field
        label="Workspace URL slug"
        name="slug"
        placeholder="bio-lab"
        value={slug}
        onChange={(e) => {
          setSlugTouched(true);
          setSlug(e.target.value);
        }}
        errors={state?.errors?.slug}
        required
      />
      <Field label="Description (optional)" name="description" defaultValue={state?.values?.description} errors={state?.errors?.description} />
      <Field
        label="Initial admin email (optional)"
        name="adminEmail"
        type="email"
        placeholder="Defaults to your own account"
        defaultValue={state?.values?.adminEmail}
        errors={state?.errors?.adminEmail}
      />
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Creating..." : "Create workspace"}
        </Button>
      </div>
    </form>
  );
}
