// Should the login page show the "Demo accounts" buttons?
// Only when NEXT_PUBLIC_SHOW_DEMO_LOGINS is exactly "true". It's off by
// default, so the live site for a real lab never shows them.
// (A plain function of the value, so a test can check the rule directly.)
export function demoLoginsEnabled(value: string | undefined) {
  return value === "true";
}

// The seeded demo admin has two-step login switched on with this
// FIXED key, so it survives reseeds. Add it to an authenticator app once,
// or run `npm run demo:code` to print the current code. Demo data only:
// real admins (npm run create-admin) set up their own key on /account/two-step.
export const DEMO_ADMIN_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
