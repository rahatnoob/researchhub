// =============================================================
// FORM STATE — what a server action sends back to a form.
// Shared by every form in the app so they all look the same.
// =============================================================

export type FormState =
  | {
      message?: string; // general error shown above the form
      errors?: Record<string, string[] | undefined>; // per-field errors
      values?: Record<string, string>; // what the user typed, so we can refill the form
      success?: string; // green "it worked" message (forms that stay on the same page)
    }
  | undefined;
