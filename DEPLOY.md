# Deploying ResearchHub (Vercel + Turso + Vercel Blob)

This guide puts ResearchHub online for a real lab. Follow the steps in order. Plan for about an hour.
It was checked against the Vercel and Turso docs in December 2026. If a button has moved, search the docs for its name.

You will end up with:
- **Vercel** (free Hobby plan): runs the app.
- **Turso** (free plan): the database. It's the same SQLite/libSQL database you use locally, but in the cloud.
- **Vercel Blob** (a **private** store): keeps uploaded PDFs and the lab logo. Vercel's own disk forgets files, so they can't go there.

Pick **one region near your users** and use it everywhere. Below, `<turso-region>` and `<vercel-region>` stand for the region codes you choose. Each page waits on database queries, so the app and the database must be close.

> Never commit `.env`, `.env.production.local` or `local.db`. Git already ignores them.

---

## 1. Create the Turso database

1. Install the Turso CLI on Ubuntu:
   ```bash
   curl -sSfL https://get.tur.so/install.sh | bash
   ```
   Close and reopen the terminal afterwards.
2. Make an account and log in (a browser window opens):
   ```bash
   turso auth signup      # first time
   turso auth login       # later
   ```
3. See the locations and how fast each one is from you:
   ```bash
   turso db locations -l
   ```
   Pick the one closest to your users: that's your `<turso-region>`.
4. Create a group in that region, then the database in that group:
   ```bash
   turso group create lab --location <turso-region>
   turso db create research-hub --group lab
   ```
   If you get "you already have a group" (the free plan allows one), skip the `group create` and check its location with `turso group list`.
5. Get the **database URL** (it starts with `libsql://`):
   ```bash
   turso db show research-hub --url
   ```
6. Create a **token** (a password for the database):
   ```bash
   turso db tokens create research-hub
   ```
   Copy both values somewhere safe for now. Anyone with the token can read and change the database.

## 2. Create a Vercel account and import the project

1. Push your copy of the code to your own GitHub repository.
2. Go to https://vercel.com/signup and choose **Continue with GitHub**. Pick the **Hobby** plan.
3. On the Vercel dashboard, click **Add New… → Project**.
4. Find your `research-hub` repository and click **Import**.
5. Vercel detects **Next.js**. Leave the build settings alone.
6. **Don't click Deploy yet.** Open **Environment Variables** on that screen and leave the page open. Step 5 fills them in.
   (If you already deployed by accident, that's fine. The first build fails without the variables. Add them later under **Settings → Environment Variables**, then redeploy.)

## 3. Run the app's code in the same region

1. Open the project on Vercel, then **Settings** in the sidebar.
2. On the left, choose **Functions**.
3. Open **Function Regions** and select the region closest to your database (`<vercel-region>`). Unselect any other region (the default is Washington, D.C., `iad1`).
4. Click **Save**. It applies from the next deployment.

## 4. Create a private Blob store and connect it

1. In the project, open the **Storage** tab.
2. Click **Create Storage**, choose **Blob**, then **Continue**.
3. Give it a name (e.g. `research-hub-files`) and set the access to **Private**. This matters: a private store needs our permission check before anyone can read a file.
4. Choose the region closest to your database, if you're asked.
5. When it asks which environments to connect, keep **Production** (and Preview if you use it).
6. **Tick "Add a read-write token env var to this connection".** ResearchHub's browser uploads need the `BLOB_READ_WRITE_TOKEN` variable, and Vercel only adds it when this box is ticked.
   Forgot? Open the store's **Projects** tab, click **Update Project Connection**, and tick it there.
7. Click **Create** / **Connect**. Under **Settings → Environment Variables** you should now see `BLOB_READ_WRITE_TOKEN` (and `BLOB_STORE_ID`).

## 5. Add the environment variables

Make a **new** session secret for the live site. Don't reuse the one in your `.env`:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

In Vercel, open **Settings → Environment Variables**. Add each of these for the **Production** environment:

| Name | Value |
| --- | --- |
| `DATABASE_URL` | the `libsql://…` URL from step 1.5 |
| `DATABASE_AUTH_TOKEN` | the token from step 1.6 (mark it **Sensitive**) |
| `SESSION_SECRET` | the random string you just generated (mark it **Sensitive**) |
| `BLOB_READ_WRITE_TOKEN` | already added by step 4 |

Don't add `NEXT_PUBLIC_SHOW_DEMO_LOGINS`: it's off by default, so the live login page has no demo buttons.
The build doesn't need the database, so it's fine that the database is still empty.

## 6. Prepare the live database from your computer

1. In the project folder, copy the example file:
   ```bash
   cp .env.production.local.example .env.production.local
   ```
2. Open `.env.production.local` and fill in `DATABASE_URL`, `DATABASE_AUTH_TOKEN` and `SESSION_SECRET` (the same values as on Vercel). Git ignores this file; keep it private.
3. Create the tables in Turso:
   ```bash
   npm run db:prod:migrate
   ```
   You should see `✅ Migrations applied.` Run it again after any future schema change, **before** you deploy that change.
4. Create the first admin (the live site starts with no users at all):
   ```bash
   npm run create-admin
   ```
   Enter a name, an email and a password: at least 12 characters, with a letter and a number. The password doesn't show while you type, and you type it twice.
   If that email already has an account, the script offers to make it an admin.

> Never run `npm run db:setup` or `npm run db:seed` for the live site: they wipe data. The seed refuses to run on anything but a local `file:` database anyway.

## 7. Deploy

1. In Vercel, open **Deployments**.
   - If nothing was deployed yet, go back to the import screen and click **Deploy**.
   - Otherwise click **⋯** on the latest deployment, then **Redeploy**.
2. Wait for **Ready** (a few minutes), then click **Visit**.
3. From now on, every push to the `main` branch deploys automatically.

## 8. Check it works

Work through this list on the live site:

- [ ] Open the site: you're sent to **/login**, and there are **no** "Demo accounts" buttons.
- [ ] Log in as the admin you created in step 6.
- [ ] Open **Admin → Settings** and set your lab's name, logo and registration mode.
- [ ] In a private/incognito window, **register a researcher** account, then log out.
- [ ] As the admin, create a research group with yourself (or a promoted supervisor) as supervisor, and invite the researcher.
- [ ] As the researcher: accept the invite, create a submission, and **upload a PDF larger than 5 MB**. You should see a progress bar, then "Version 1 uploaded".
- [ ] **Download** the PDF from the submission page. It should save as a file, not open inside the app.
- [ ] Try a wrong password 5 times for some email. The 6th try says "Too many attempts". Then check **Admin → Security log** shows the failed logins.
- [ ] Go to https://securityheaders.com, enter your site's address, and scan. Expect a grade of **A** or better: CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy and Permissions-Policy should all be listed.
- [ ] In Vercel, open the latest deployment's **Resources** tab and check that the functions run in your `<vercel-region>`.

## When something goes wrong

- **The build fails with "SESSION_SECRET is missing"**: add it in step 5, then redeploy.
- **Every page errors after deploy**: check `DATABASE_URL` / `DATABASE_AUTH_TOKEN`, and that you ran `npm run db:prod:migrate`. The **Logs** tab in Vercel shows the real error. The page itself never shows internal details.
- **Upload says "Could not start the upload"**: `BLOB_READ_WRITE_TOKEN` is missing (step 4.6). Redeploy after adding it.
- **Locked out of the admin account**: run `npm run create-admin` again with a new email, or ask another admin to use **Reset password** on the Users page.

---

# Optional services setup

Some features need outside services or secret keys. Every one of
them **switches itself off** until it's set up, and the admin **Setup checklist**
(on the admin Dashboard and on **Admin → Settings**) shows each as
**Configured** or **Not configured**. You can set them up one at a time.

**How to add a variable in Vercel** (the same for every key below):
1. Open https://vercel.com, click your project, then **Settings** (top) → **Environment Variables** (left).
2. Type the name (e.g. `APP_URL`) under **Key** and paste the value under **Value**.
3. Under **Environments**, tick **Production** only. Click **Save**.
4. Also add the same line to your `.env.production.local` (see `.env.production.local.example`),
   so the scripts on your computer use the same settings.
5. A new or changed variable only takes effect after a **redeploy**: **Deployments** (top) →
   the **⋯** next to the newest one → **Redeploy**. If you're about to push anyway, the push
   redeploys for you.

Suggested order: `APP_URL` → Secrets → Email → Turnstile → Push → Daily digest → Backups.

## APP_URL

Links in emails (verify, reset password, new sign-in alerts) are built **only**
from this variable, never from the request, so nobody can trick the app into
emailing a link to their own site.

1. Copy your site's address from the Vercel dashboard, e.g. `https://your-app.example.com`
   (if you add a custom domain later, use that instead).
2. Add `APP_URL` with that value: `https://` at the start, **no** `/` at the end.

## Email

Without email, the site can't send verification or reset links, so **email
verification is not enforced** (new accounts can use the app at once) and
"Forgot password?" sends nothing.

### Option A: Gmail (free, good for a small lab)
1. Use a Gmail account for the lab (not your personal one). Turn on **2-Step Verification**
   for it: Google Account → **Security** → 2-Step Verification.
2. Go to https://myaccount.google.com/apppasswords, type a name such as "ResearchHub" and click
   **Create**. Google shows a 16-letter password once: copy it (without spaces).
3. Add these variables:
   - `SMTP_HOST` = `smtp.gmail.com`
   - `SMTP_PORT` = `465`
   - `SMTP_USER` = the Gmail address
   - `SMTP_PASS` = the 16-letter app password
   - `EMAIL_FROM` = `ResearchHub <the Gmail address>`
4. Redeploy, log in as admin, open **Admin → Settings** and click **Send test email**.
   It should say "Test email sent", and the email should arrive (check spam).

Gmail allows about 500 emails a day, which is plenty for one lab.

### Option B: Resend (needs a domain you own)
1. Sign up at https://resend.com, add your domain and add the DNS records it shows.
2. Create an API key. Then set `SMTP_HOST` = `smtp.resend.com`, `SMTP_PORT` = `465`,
   `SMTP_USER` = `resend`, `SMTP_PASS` = the API key, and `EMAIL_FROM` = `ResearchHub <noreply@yourdomain>`.
   No code change is needed: it's the same SMTP settings.

## Turnstile

Cloudflare Turnstile is a free bot check on **Create account** and **Forgot password**.

1. Sign in at https://dash.cloudflare.com (a free account is enough) → **Turnstile** → **Add widget**.
2. Name: "ResearchHub". Hostname: your site's domain without `https://`
   (e.g. `your-app.example.com`; add `localhost` too if you want to try it locally).
   Widget mode: **Managed**. Click **Create**.
3. Copy the **Site Key** into `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and the **Secret Key** into
   `TURNSTILE_SECRET_KEY`. Redeploy (the site key is built into the page, so a redeploy is required).
4. Open `/register` in a private window: the Cloudflare box should appear above the button.

## Secrets

Each of these is a long random value you make yourself. Run this in the VS Code terminal
once **per variable** (each one must be different):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

- `TOTP_ENCRYPTION_KEY`: encrypts the two-step login secrets in the database.
  **Never change it later**: everyone's authenticator codes would stop working
  (an admin would have to reset each person's two-step login).
  Without it, two-step login is unavailable and **not** required for admins, so nobody is locked out.
- `BACKUP_ENCRYPTION_KEY`: encrypts the database backups (see Backups). Save a copy in a
  password manager: without it, a backup can't be opened.
- `CRON_SECRET`: protects the daily digest job (see **Daily digest** below).
  Any long random value works.

### Two-step login for admins
Once `TOTP_ENCRYPTION_KEY` is set, every admin is sent to **/account/two-step** at their next
login and must set it up: install an authenticator app (Google Authenticator, Microsoft
Authenticator, 2FAS or Aegis), scan the QR code, type the 6-digit code, and **save the 10
recovery codes** (Download them, or copy them into a password manager). If an admin loses
their phone *and* their codes, another admin can use **Reset two-step** on the Users page.
If you're the only admin and you're locked out, set `REQUIRE_ADMIN_2FA=false`, redeploy, log
in with a recovery code or ask for help, then set it back.

## Push

Push notifications pop up on phones and computers, even when the app is closed. They need a
"VAPID" key pair (it proves the notifications really come from your site). Without it, the
"Notifications on this device" card is hidden and nothing is sent.

1. In the VS Code terminal run `npm run vapid:generate`. It prints three lines.
2. Add `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in Vercel exactly as printed, and
   `VAPID_SUBJECT` as `mailto:` + an email address of yours (e.g. `mailto:yourlab@example.com`).
   The private key is a secret: never share it. Make the keys **once**: new keys mean everyone
   must turn notifications on again.
3. Redeploy. On **My account → Notifications on this device**, click **Enable on this device**
   and allow notifications. Ask someone to @mention you in a comment: a notification pops up.
4. **iPhone/iPad**: open the site in Safari, tap **Share → Add to Home Screen**, open the app
   from the new icon, and enable notifications there (Apple only allows it for installed apps).

## Daily digest

The summary email (overdue and upcoming tasks, things waiting for you, deadlines) is sent by
a **Vercel Cron Job** listed in `vercel.json`: once a day at **01:00 UTC (07:00 Dhaka)**.
Daily users get it every day, weekly users on Sundays. Vercel's free Hobby plan allows one
run a day, and may run it any time within that hour.

1. Add `CRON_SECRET` in Vercel (see **Secrets**). Vercel sends it to the job automatically as
   `Authorization: Bearer <CRON_SECRET>`; any other caller is refused.
2. Email must be set up too (see **Email**): without it, the job runs but sends nothing.
3. After the next deploy, **Vercel → your project → Settings → Cron Jobs** lists
   `/api/cron/digest`. Click **Run** to try it once (you only get an email if there's
   something to report and your digest is set to Daily, or it's Sunday).

## Backups

`npm run backup:db` dumps the whole database into one **encrypted** file. Nothing runs it for
you: make backups by hand, or schedule the command somewhere you trust.

**Not included:** uploaded files (manuscript PDFs, task attachments, the lab logo). Those
are stored separately in Vercel Blob. Vercel keeps them, but deleting the Blob store deletes them.

### Make a backup
1. Put `BACKUP_ENCRYPTION_KEY` (the key you made above) in `.env.production.local`.
2. Run this on your computer. It reads the live database's address and token from that file:
   ```bash
   DOTENV_CONFIG_PATH=.env.production.local npm run backup:db
   ```
   It creates `backups/backup-YYYY-MM-DD.sql.gz.enc` (git-ignored). Keep a copy somewhere safe.

If you schedule it (cron, or a private CI job), store the database token and the key as
secrets there. Don't publish backup files, even though they're encrypted.

### Test-restore a backup on your computer
1. Copy the `backup-YYYY-MM-DD.sql.gz.enc` file into the project folder.
2. Put `BACKUP_ENCRYPTION_KEY=...` in your local `.env` (the same key), then run:
   ```bash
   npm run restore:db -- backup-YYYY-MM-DD.sql.gz.enc
   ```
   It creates `restored-YYYY-MM-DD.db` next to `local.db` (your `local.db` is untouched).
3. Look inside: `DATABASE_URL=file:restored-YYYY-MM-DD.db npx drizzle-kit studio`.
4. Delete the `.db` and `.enc` files afterwards (they're git-ignored, but they hold real data).

**Restoring into the live database** (only in an emergency, it **replaces everything**):
`npm run restore:db -- backup-YYYY-MM-DD.sql.gz.enc --target-production`. It reads
`.env.production.local` and asks you to type the database's name before doing anything.

## Reference library: "Add by DOI" (Crossref)

**Add by DOI** asks Crossref (`api.crossref.org`, free, no account or key) for a paper's
details. Crossref asks callers to say who they are, so the app sends a contact address:
`CROSSREF_MAILTO` if you set it, otherwise the address in `EMAIL_FROM`. Optional:
1. Add `CROSSREF_MAILTO` with your lab's email address (e.g. `yourlab@example.com`).

Nothing else to do. If Crossref is slow or down, the app says so after 5 seconds and people
can add the reference by hand. Task **attachments** use the same private Blob store
as manuscripts, so they need no setup either.

## Automatic tests on GitHub (CI)

`.github/workflows/ci.yml` runs lint, build and all browser tests on every push and pull
request to `main`. Nothing to set up: it makes its own test secrets. If it fails, open the
run and download the **playwright-report** artifact; inside, open `index.html`.

## Before you push an update to GitHub

Pushing to `main` deploys to the live site, so prepare first:
1. Run `npm run lint`, `npm run build` and `npm run test:e2e` (all must pass).
2. **Update the live database first:** `npm run db:prod:migrate`. If the update adds
   tables or columns (new files in `drizzle/`), the new code needs them the moment it goes
   live. It should end with "✅ Migrations applied." Running it twice is safe: it only
   applies what's missing.
3. Add at least `APP_URL` in Vercel. Add the others whenever you're ready.
4. Push. Then work through the checklist below.

## After setting up the optional services: final checklist

- [ ] **Admin → Settings → Setup checklist** shows what you configured as "Configured".
- [ ] Logging in as admin sends you to **Two-step login** (if `TOTP_ENCRYPTION_KEY` is set). Set it up and save the recovery codes.
- [ ] **Send test email** works (if email is set up).
- [ ] In a private window, register a test account: you land on "Check your inbox", the email arrives, and the link lets you in.
- [ ] "Forgot password?" on the login page sends a reset email, and the link works once.
- [ ] Your account page lists **Your devices**.
- [ ] GitHub → Actions: the **CI** run for your push is green, and you made a backup once with `npm run backup:db`.
- [ ] The sidebar has **Light / Dark / System**, and **Calendar** shows your deadlines.
- [ ] **My account → Calendar feed → Make my calendar link** works in Google Calendar (steps on the page).
- [ ] **Enable on this device** works (if VAPID keys are set), and an @mention pops up a notification.
- [ ] **Vercel → Settings → Cron Jobs** lists `/api/cron/digest` (if `CRON_SECRET` is set); **Run** it once.
- [ ] A project's **Timeline** tab shows the bars; **Reports** on a group page downloads a CSV that opens in Excel.
- [ ] Upload a small PDF to a task's **Attachments** and download it again (this checks the Blob store).
- [ ] **Library → a group → Add by DOI** with `10.1109/ACCESS.2020.2977007` (or any real DOI) fills in the paper.

## Hosted personal Zotero WebDAV pilot

Run this pilot against a test workspace and a disposable Zotero library. Apply the
additive migration before setting `ZOTERO_WEBDAV_ORIGIN`. Existing local connector
settings remain valid during the pilot.

1. Enable Drive API in a staging Google Cloud project. Create a web OAuth client
   with `APP_URL/api/drive/callback` as the exact redirect URI. Add the pilot
   Google accounts to the consent screen's test users.
2. Set `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET` and a dedicated
   32-byte base64 `DRIVE_TOKEN_KEY` on the staging ResearchHub app. Set a separate
   high-entropy `WEBDAV_INTERNAL_SECRET` on both the app and the Worker.
3. Configure `RESEARCHHUB_ORIGIN` on the Worker as the staging app's HTTPS
   origin. Use `workers/webdav/wrangler.toml` to deploy to a test hostname.
   Set `ZOTERO_WEBDAV_ORIGIN` on the app to that hostname's HTTPS origin.
4. Open Account → Zotero in ResearchHub. Connect a pilot Drive and generate a
   password. In Zotero's My Library file syncing settings, enter the displayed
   server URL, the username `researchhub` and the generated password. Run Verify
   Server, then repeat using the iOS and Android clients.
5. Verify uploads and downloads between the clients. Test a 95 MiB archive and
   a file one byte larger, a disconnected Drive, a revoked password, an
   interrupted upload, and two independent ResearchHub accounts. Measure Worker
   execution time and memory with a realistic library before widening the pilot.

This pilot uses one password per ResearchHub user. Replacing it invalidates that
user's previous password. Disconnecting Drive ends ResearchHub sync and keeps the
files in Drive. The account holder can also revoke Google access directly.

To disable the pilot, remove `ZOTERO_WEBDAV_ORIGIN` and disable the Worker or
remove its internal secret. Preserve the database mapping and Drive files so the
pilot can resume. Document the last successful sync before changing clients back.

### Pilot workspace and group policies

After applying the Drive migrations, workspace admins can connect a workspace
Drive and save a default in workspace Settings. Group admins can connect a group
Drive from the group page. A workspace admin controls whether group admins and
members may override the default. A permitted personal choice takes precedence
over a permitted group choice. Members select their preference in their workspace
Drive settings, linked from My account. Files without a group use the workspace
Drive when the workspace default is group storage. Personal Zotero sync and
backups use the member’s own connection.

Enable a policy only after its destination accounts are connected. A workspace
without a saved policy uses legacy storage. Saving a policy applies it to new
manuscript versions, task attachments, review PDFs and Zotero group uploads. The
new uploads accept up to 95 MiB. Existing links continue using the storage
recorded at upload. A disconnected destination stops uploads until it reconnects.
Drive account holders have direct access to files stored in their accounts.

Use a test workspace and upload a file in each workflow to distinct test Drive
accounts. Change the policy and check that the original events and download URLs
still resolve. Have another authorized member open a group PDF on a phone
without connecting their own Drive. Try the same URL after removing that member.

Library PDFs can also be uploaded in ResearchHub from a phone or desktop.
Personal uploads start private. A group upload starts visible to the group.
Publishing to signed-in users or anyone with the link uses a ResearchHub URL.
Group admins must approve each wider audience requested by an uploader.
ResearchHub verifies the PDF checksum and serves the approved Drive revision.
Drive retains that revision, including after ResearchHub publication is revoked.

### Copy existing files gradually

An uploader can copy legacy Zotero backups and group PDFs from their Zotero
storage screen. Workspace Drive settings list eligible manuscript versions, task
attachments and review PDFs for their uploader. Existing files over 95 MiB are
eligible here. ResearchHub keeps the original location until the Drive copy
passes checksum or byte comparison. Older files without an uploader remain
available through their legacy links. Retain the verified originals through the
pilot so recovery can restore the previous storage reference.

A group PDF on an individual Drive can be offered to another group member. The
member accepts and copies it to their own Drive while the original connection
is healthy. Group admins may also request a move to the current policy Drive,
with workspace permission if either account belongs to the workspace. The
uploader reviews and accepts that move. In both cases ResearchHub verifies the
copy before changing the stored location and preserves existing links and any
approved audience. The source copy stays in its original Drive.
