# ResearchHub security review

The app's security status. It covers the two reviews done before going
live and a third review of the features added after that.
Each fix has a Playwright test, and each test failed on the old code
before the fix (except where noted).

**Status:** 11 issues found: 10 fixed in code (2 of them hardening of
problems that couldn't be reached), and #7 resolved by email
verification once email is set up (see the summary table).
Full suite: 197 tests pass, and `npm run lint` and `npm run build` pass.

---

## Summary

| # | Issue | Severity | Status |
|---|-------|----------|--------|
| 1 | Open redirect after login (`?next=` with hidden characters) | Medium | Fixed |
| 2 | `/api/live` and `/api/search` skipped the forced password change | Low | Fixed |
| 3 | Password-change gate depended on the request's address | Low | Fixed (wasn't exploitable) |
| 4 | Two simultaneous sign-ups with one email showed an error page | Low | Fixed |
| 5 | Supervisor approval could be skipped by uploading a new PDF | Medium | Fixed |
| 6 | Anyone could lock any account out of login | Low | Fixed |
| 7 | Anyone can claim a group invite by registering with that email | Medium | Resolved once email is configured (see below) |
| 8 | The BibTeX import step had no rate limit (only its preview did) | Low | Fixed (review 3) |
| 9 | Crossref's answer was read whole before its size was checked | Low | Hardened (review 3) |
| 10 | A push link like `/\evil.example` would open another site | Low | Hardened, wasn't reachable (review 3) |
| 11 | BibTeX `@string` macros crashed the parser; expanding them could blow a file up | Low | Fixed while testing parser abuse |

---

## First review (before going live)

### 1. Open redirect after login — fixed
`?next=/<tab>/example.com` passed the old check, because it starts with `/` but
not `//`. Browsers silently drop tabs and newlines from addresses, so the
target became `//example.com`, and logging in landed on another website.

**Fix:** `safeLocalPath()` in `src/lib/url.ts` refuses control characters and
backslashes, then the URL parser confirms the target stays on our own site.
The notification "open" action uses it too.

### 2. Forced password change skipped by two APIs — fixed
After an admin password reset, `/api/live` and `/api/search` still answered.
So search could list project and paper titles before the user had picked a
new password. **Fix:** both return 403 in that case, like the file routes do.

### 3. Password-change gate relied on the address — fixed
`requireUser()` let any request through if its path was `/account`.
This wasn't exploitable, because Next.js only runs a page's own actions. It
was fragile, though. **Fix:** code must now opt in with
`requireUser({ allowPasswordChange: true })` (only `/account` and the app layout do).

### 4. Sign-up race — fixed
Two sign-ups with the same email at the same moment both passed the "already
exists" check. **Fix:** the insert uses `onConflictDoNothing` on the unique
email index and shows the normal "already exists" message.

---

## Second review (just before the first deploy)

### 5. Supervisor approval could be skipped — fixed
**Problem:** the approval was saved on the paper, not on a PDF version. After
approval, an author could upload a completely different PDF and still click
"Mark as submitted". The supervisor never saw the file that was submitted.

**Fix** (`src/app/(app)/submissions/actions.ts`):
- A new upload during internal review clears the approval and notifies the supervisor.
- The Approve button sends the version number the supervisor was looking at.
  If a newer version arrived after they opened the page, Approve is refused.
- Every status change is a conditional update (same status, and still
  approved for "Mark as submitted"), so a stale browser tab can't slip through.

### 6. Login lockout could be abused — fixed
**Problem:** 5 wrong passwords locked an email for 15 minutes, no matter who
typed them. Anyone could keep the admin locked out by repeating this every
15 minutes. Also, there was no limit per IP address, so one person could try
a common password against every account.

**Fix** (`src/app/(auth)/actions.ts`):
- The 5-failure lock now counts per email **and** IP address. A stranger can
  only lock out their own address, not the real person.
- 30 failed logins from one address (any emails) lock that address for 15 minutes.

### 7. Invites can be claimed by whoever registers with the email — warning only
**Problem:** the app never checks that someone owns the email they sign up
with. An invite to an email with no account yet goes to whoever registers
with it first. Student emails are often predictable, so a
stranger could join a group and see its projects, comments and manuscript PDFs.
For the same reason, the "Invite only" and "Email domains" registration
modes can't prove who someone is.

**What was done:** the invite form explains this and recommends asking
people to register first. The success message says when no account uses
the email yet.

**Real fix (future):** email verification, which needs an email service
(e.g. a confirmation link sent at sign-up).

**Update: resolved once email is configured.** New accounts must
click a link sent to their address before they can use the app (the
"verify" gate in `requireUser`), and accepting an invite checks the
verified email on the server. The "Email domains" and "Invite only"
registration modes therefore now apply to *verified* addresses, and a
change of email needs a link sent to the new address. Tests:
`account-security.spec.ts` ("email verification", "change email").
**Until SMTP is set up on a deployment**, verification can't be enforced
(nobody could receive the link), so the old warning still applies there;
the admin Setup checklist shows "Email: Not configured". Admins can also
mark an address verified by hand on the Users page (logged).

---

## Third review (after the later features)

Done with an attacker's mindset over everything added since the second review:
account security, email, two-step login, devices, mentions, push,
digests, the calendar feed, reports, task attachments and checklists,
and the reference library.

### 8. The BibTeX import step had no rate limit — fixed
The library's import dialog calls two server actions: `previewBibtex`
(rate-limited) and then `importBibtex`. Server actions can be called
directly, without the preview, so a group member could call
`importBibtex` in a loop and add 1,000 references per call. It now
counts against the same limit (raised from 30 to 60 an hour, because a
normal import is a preview plus an import). Test: `library.spec.ts`
"the import step itself is rate-limited, not only the preview".

### 9. Crossref's answer was read whole first — hardened
"Add by DOI" only ever calls `api.crossref.org` (fixed host, DOI checked
and URL-encoded, redirects refused, 5-second timeout), but it read the
whole answer with `res.text()` and only then checked it was under 1 MB.
It now refuses a too-large `Content-Length` and stops reading at 1 MB.
No browser test: the tests use `CROSSREF_MODE=mock` and never call
Crossref. Checked by reading the code.

### 10. Push links: `/\evil.example` — hardened (wasn't reachable)
The service worker opened a notification's link if it started with `/`
but not `//`. Browsers read `/\evil.example` as `//evil.example`, i.e.
another site. Only our server can send pushes and their links are made by
the app, so this couldn't be used, but the worker now resolves the link and
opens it only if it stays on our site (otherwise `/notifications`). Checked
with a small script (`/tasks/1`, `/\evil.example`, `//evil.example`,
`https://evil.example`); push clicks can't be automated in the browser tests.

### 11. BibTeX `@string` — fixed
Testing the parser with hostile files (unclosed values, 2 MB of `@`,
commas, `=`, deep nesting) showed it stays fast (under 150 ms), but it
**crashes on `@string`** and refuses bare words, which real exports use.
`src/lib/bibtex.ts` now resolves macros itself, with limits: 2,000
characters per macro and 4 MB after expanding, so a small file can't
expand into a huge one ("macro bomb"). Tests: `library.spec.ts`
"@string macros and bare words…" (including the bomb), and "a broken or
abusive file…" (deep nesting, 1,100 entries, broken files).

### Checked in review 3, nothing to fix
- **IDOR:**
  - Attachments: downloads, uploads, the Blob upload token and deletes all load the task and check access; a Blob path must be under `tasks/<that task>/`.
  - References: edit and delete check the adder or a manager. Attaching checks the reference is in the **same group's** library. Exports check the group, paper or project.
  - Calendar feed: only the token's hash is stored, and permissions are checked again at every fetch.
  - Push subscriptions: you can only delete your own. Endpoints must be known push services.
  - Reports and CSVs: group supervisor or admin; the department report is admin-only.
- **Tokens:**
  - Verify, reset and change-email links: 32 random bytes, only the hash stored, single use (an atomic update), short lifetimes, and older links cancelled.
  - A reset also ends every session.
  - Two-step codes: replay is refused by an atomic `last step` update; wrong codes are rate-limited; recovery codes are hashed and single-use.
  - Unsubscribe links are HMAC-signed per user and type. The calendar token is shown once.
- **Email header injection:** subjects and addresses lose line breaks before sending (Nodemailer also checks).
- **Host-header poisoning:** every absolute link (emails, the calendar feed, push) comes from `APP_URL` through `absoluteUrl()`. Nothing reads the `Host` header.
- **XSS in comments:** the renderer builds React elements only (no HTML strings). Links must be http(s) and get `rel="noopener noreferrer nofollow ugc"`. The tests cover `<script>`, `onerror` and `javascript:`.
- **CSV injection:** every cell is quoted; cells starting with `= + - @`, tab or CR get a `'`. Tested with a task named `=HYPERLINK(…)`.
- **SSRF through the DOI lookup:** the host is fixed (`api.crossref.org`), the DOI must match `10.<digits>/…` and is URL-encoded, and redirects are refused.
- **Service worker:** it caches only the two icon files. Pages and API answers are never cached, so a shared computer can't show someone else's data.
- **Cron:** without `CRON_SECRET` the endpoint is off (404). The `Bearer` header is compared in constant time, failures are logged, and each user is claimed first, so a repeated run never sends a digest twice.
- **Races:**
  - Checklist moves, card reordering, attachment counts and checklist item limits each run in one write transaction (libSQL's default `BEGIN IMMEDIATE`), so concurrent requests queue up.
  - Ticking sets a value rather than flipping it, so two people ticking at once can't undo each other.
- **Attachments:** type by magic bytes, plus a matching extension; 20 MB and 30 files per task; downloaded as attachments with `nosniff` + `CSP: sandbox`; deleting a task or project deletes its files.
- `npm audit --omit=dev`: 0 vulnerabilities.

---

## Checked, nothing to fix
- **Access to other people's data (IDOR):** every page, action and API route loads the record and checks access on the server (`getProjectAccess`, `getSubmissionAccess`, `canViewGroup`, ownership of comments, notifications and invites).
- **Input validation:** every action uses zod with length limits. Search escapes `%` and `_`.
- **XSS:** no `dangerouslySetInnerHTML`, and React escapes all text. The CSP with a per-request nonce blocks injected scripts. Venue links must be http(s).
- **File uploads and downloads:**
  - Only real PDFs are accepted, checked by their first bytes.
  - File paths are built by the server and checked in `src/lib/storage.ts`.
  - Downloads check permission and are always sent as attachments with `nosniff` and `CSP: sandbox`.
  - The logo can only be PNG, JPEG or WebP.
- **Sessions:**
  - The cookie is httpOnly, SameSite=Lax, and `__Host-` + Secure in production.
  - Sessions end on a password change, an admin reset, a disabled account, or "log out everywhere".
- **Errors and secrets:**
  - Error pages show only a reference code.
  - No secrets are in the repository, and `.env` files are git-ignored.
  - `npm audit --omit=dev` found 0 vulnerabilities.

## Worth knowing
- **A push endpoint follows the last person who signed up with it.** If two people use the same browser profile one after the other, notifications go to whoever enabled them last. That is how push works on a shared device. Endpoints are secret, long URLs, so nobody can take over someone else's.
- **Unsubscribe links don't expire.** They can only turn emails *off* for the person they were sent to, and the setting can be turned back on under My account.
- **Changing a supervisor's role doesn't remove group control.** A group's leader comes from its "supervisor" setting, not from the user's role. If an admin changes a supervisor to "researcher", that person still manages their groups. Change each group's supervisor first.
- **The IP address comes from the `x-forwarded-for` header,** which is safe on Vercel because Vercel sets it. On another host, people could fake it and get around the per-address limits.
