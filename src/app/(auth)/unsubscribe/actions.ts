"use server";

import { applyUnsubscribe } from "@/lib/unsubscribe-apply";
import type { FormState } from "@/lib/form-state";

export async function unsubscribe(_prev: FormState, formData: FormData): Promise<FormState> {
  const type = await applyUnsubscribe(String(formData.get("token") ?? "").slice(0, 400));
  if (!type) return { message: "This unsubscribe link isn't valid." };
  return { success: "Done. You won't get these emails any more. You can turn them back on from your account page." };
}
