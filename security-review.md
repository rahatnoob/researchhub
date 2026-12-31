# ResearchHub security review

The app's security status. It covers the two reviews done before going
live, a third review of the features added after that, and a fourth
round of fixes (#12 to #22).
Each fix has a Playwright test, and each test failed on the old code
before the fix (except where noted).

**Status:** 22 issues found: 21 fixed in code (2 of them hardening of
problems that couldn't be reached), and #7 resolved by email
verification once email is set up (see the summary table).
Full suite: 223 tests pass, and `npm run lint` and `npm run build` pass.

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
| 12 | A pending "change email" link still worked after a password change | High | Fixed |
| 13 | Parallel logins got past the 5-failure lockout | High | Fixed |
| 14 | Changing a password had no rate limit, log entry or email | Medium | Fixed |
| 15 | A "verify email" link worked without logging in | Medium | Fixed |
| 16 | Two-step setup started without the password | Medium | Fixed |
| 17 | The secret calendar link survived a password change | Medium | Fixed |
| 18 | Demoted supervisors kept control of their groups | Medium | Fixed |
| 19 | The venue could be changed, and the paper resubmitted unapproved, during a revision | Medium | Fixed |
| 20 | People who left a group still got its notifications | Low | Fixed |
| 21 | Names could carry links into emails | Low | Fixed |
| 22 | A "change email" link worked for anyone who clicked it | Medium | Fixed |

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

## Fourth round (#12 to #22)

The tests for #13 to #22 are in `hardening.spec.ts`. No database migration was needed.

### 12. Change-email links survived a password change — fixed
**Problem:** someone who got into an account (and knew its password) could
ask to change its email to their own address and keep the link, which works
for 24 hours. The owner is told by email and advised to change the password,
but that didn't cancel the link. The attacker could still click it
afterwards, then use "Forgot password" to take over the account.

**Fix:** `cancelTokensOnPasswordChange()` in `src/lib/email-tokens.ts` uses up
all of the user's unused change-email and reset links. It runs in the same
transaction as the new password in all three places a password can change:
`resetPassword`, `changePassword` and the admin's `resetUserPassword`. The
helper only accepts a transaction, so it can't be called outside one by mistake.

Tests: `account-security.spec.ts` "a password change cancels pending email
links" (one per case). Each clicks the button on a link page that was already
open, then opens the old links again. All three failed before the fix.

### 13. Parallel logins got past the lockout — fixed
**Problem:** a login first counted earlier failures, then checked the password
(slow), and only then saved its own failure. Logins sent at the same moment
all counted 0. In the test, 40 parallel wrong logins got all 40 passwords checked.

**Fix:** `claimLoginAttempt()` saves the attempt *before* the password check,
in one SQL statement that also checks both limits. A right password removes it.
Now 5 are checked and 35 refused, with the same messages for real and unknown emails.

### 14. Changing a password was unlimited and silent — fixed
**Problem:** with a stolen session, someone could guess the current password
without limit, and the owner was never told about a change.

**Fix:** 10 tries an hour per user; wrong tries and changes are in the security
log (`password_change_failed`, `password_changed`); the user gets an email after
a change and after an admin reset. The emails never contain a password.

### 15. "Verify email" links worked for anyone — fixed
**Problem:** someone could sign up with *your* address, and your one click on
the emailed link confirmed *their* account.

**Fix:** the link works only while logged in as that same account. Others are
asked to log in first. The page and the action both check. (Change-email links
followed in #22.)

### 16. Two-step setup started without the password — fixed
**Problem:** someone with a stolen session (or at an unlocked computer) could
switch two-step login on with their own phone and lock the owner out. An
unfinished setup also showed its key to anyone who opened the page.

**Fix:** starting needs the current password (10 tries an hour). The key is
shown once, to the browser that typed the password; a reload starts again.

### 17. The calendar link survived a password change — fixed
**Fix:** `calendarTokenHash` is cleared together with the new password in all
three places. The emails tell the user to make a new link.

### 18. Demoted supervisors kept control — fixed
**Problem:** permission checks only asked "is this person named on the group?",
not "are they still a supervisor?".

**Fix:** changing someone to researcher is refused while they supervise groups,
and the message names the groups. `isGroupSupervisor()` in `src/lib/groups.ts`
now also requires the supervisor role, and groups, projects, tasks, papers,
comments, search, live updates, the calendar and the digest follow it. (An admin
named on a group keeps its review list in the digest: admins may review everything.)

### 19. Changing the venue during a revision — fixed
**Problem:** the venue could be swapped while its reviewers waited for the
revised paper. That cleared the approval, but the paper could still be resubmitted.

**Fix:** the server refuses a different venue during a revision and the field is
switched off. "Resubmit" needs an approval, checked again in the update itself.
Papers that already lost theirs aren't stuck: the supervisor can approve during
a revision if there is no approval.

### 20. Notifications after leaving a group — fixed
**Problem:** authors and task creators who had left a group still got its
notifications and emails, with titles and names in them.

**Fix:** `notify()` now requires a `groupId` and tells only people who can still
view that group. Personal messages pass `null`.

### 21. Links in names — fixed
**Problem:** a name like "Win at evil.com" was sent to any address through the
verification email.

**Fix:** `PersonNameSchema` in `src/lib/names.ts` refuses "://", "www.", web
addresses with common endings, and line breaks. Names like "Dr.Khan" still
work. The verification email no longer contains the name.

### 22. "Change email" links worked for anyone — fixed
**Problem:** the link needed no login. Someone could ask to change their
account's email to *your* address, and your one click on the emailed link
confirmed it: their account then showed your address as verified. That could
also get them into groups that had invited your address.

**Fix:** like "verify" links (#15), the link works only while logged in as the
account that asked. The page and `confirmEmailLink` both check. The email now
says that someone asked to use the address, and to ignore it if it wasn't you.

The tests for #12 now log in with the new password before using the old link,
so they still prove that the link itself was cancelled.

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
- **The split-second gap in #12 is closed by #22.** An email change requested at the very moment of a password change could still be saved just after the old links were cancelled. That link is now useless to an attacker: it needs a login to the account, and the password change ended their sessions and replaced the password they knew.
- **The IP address comes from the `x-forwarded-for` header,** which is safe on Vercel because Vercel sets it. On another host, people could fake it and get around the per-address limits.
