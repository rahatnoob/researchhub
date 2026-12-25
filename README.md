# ResearchHub

A web app for running a university research lab or department. It brings the lab's work into one place:

- **Research groups**: each led by a supervisor, with members invited by email.
- **Projects**: milestones, and a drag-and-drop **kanban board** of tasks (To do → In progress → In review → Done).
- **Papers**: a publication pipeline from drafting, through supervisor approval, to submitted, reviewed and published, with versioned PDF uploads.
- **Collaboration**: comments, in-app notifications and activity feeds, updated live without reloading.
- **Dashboards with charts** for each role, plus admin settings for the lab's name, logo, colour and sign-up rules.
- **Planning**: a Gantt-style timeline, a calendar with a private `.ics` feed, task checklists and attachments.
- **Reference library**: add papers by DOI, import and export BibTeX, attach references to projects and papers.
- **Reports** for groups and the department, with CSV export and a print view.
- **Notifications** by email, daily or weekly digest, and push; the app can be installed on a phone.
- **Account security**: email verification, password reset, two-step login, device list and a leaked-password check.
- **Light and dark themes.**

## Screenshots

All names and data shown are the sample data from `npm run db:setup`.

<img src="docs/screenshots/dashboard.png" width="100%" alt="Supervisor dashboard with counts of groups, tasks to review and papers to approve, and charts of tasks by status and papers per stage">

| | |
| --- | --- |
| <img src="docs/screenshots/project-board.png" alt="Kanban board of the IoT project with To do, In progress, In review and Done columns"><br>Kanban board | <img src="docs/screenshots/project-board-dark.png" alt="The same kanban board in the dark theme"><br>Kanban board, dark theme |
| <img src="docs/screenshots/paper-pipeline.png" alt="Paper page with the pipeline stepper at Internal review, approval buttons and manuscript versions"><br>Paper pipeline | <img src="docs/screenshots/project-timeline.png" alt="Project timeline with task bars coloured by status, milestone diamonds and a line marking today"><br>Project timeline |
| <img src="docs/screenshots/dashboard-mobile.png" width="260" alt="Supervisor dashboard on a phone-sized screen, with the menu across the top"><br>Dashboard on a phone | |

## Roles

There are three roles:

| Role | Can |
| --- | --- |
| **Admin** | manage users (roles, disable, reset passwords), groups, lab settings and the security log |
| **Supervisor** | lead groups and projects, review tasks, approve papers before submission |
| **Researcher** | work on tasks, upload drafts, comment |

New sign-ups are always researchers. Only an admin changes roles.

**Tech stack:** Next.js 16 (App Router, React 19, TypeScript), Tailwind CSS v4, Drizzle ORM with SQLite/libSQL (Turso in production), Vercel Blob for files. Login uses a hand-written, signed cookie session (`jose` + `bcryptjs`), with no auth library.

---

## Run it on your computer

You need **Node.js 26** (see `.nvmrc`).

```bash
cp .env.example .env        # then put a long random string in SESSION_SECRET (the file explains how)
npm ci
npm run db:setup            # creates local.db and fills it with sample data
npm run dev                 # http://localhost:3000
```

> **Warning: the demo logins are for local use only.** Their password is public, and so is the demo admin's
> two-step key. Never run `npm run db:setup` or `npm run db:seed` for a real site, and leave
> `NEXT_PUBLIC_SHOW_DEMO_LOGINS` unset there. Make the real admin with `npm run create-admin`.

Sample logins (password `password123`). The login page has buttons for them while `NEXT_PUBLIC_SHOW_DEMO_LOGINS=true`:

| Email | Role |
| --- | --- |
| admin@lab.test | Admin |
| kamal@lab.test, nusrat@lab.test | Supervisors |
| arif@lab.test, sadia@lab.test, tanvir@lab.test, mim@lab.test | Researchers |

The demo admin also needs a two-step code: run `npm run demo:code` to print the current one.

Email, push, Turnstile and the other outside services are optional. Locally, emails are printed in the terminal.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the app at http://localhost:3000 (Ctrl + C stops it) |
| `npm run db:setup` | Migrate and reseed **local** sample data (wipes the sample data; safe to re-run) |
| `npm run db:studio` | Browse the local database in your browser |
| `npm run db:generate` / `npm run db:migrate` | After editing `src/db/schema.ts`: create, then apply, a migration |
| `npm run lint` / `npm run build` | Check the code / build for production |
| `npm run test:e2e` | Playwright browser tests (once, before the first run: `npx playwright install chromium`). They use their own `test.db` and a production build on port 3100, so they never touch your data. Report: `npx playwright show-report` |
| `npm run db:prod:migrate` | Apply migrations to the **live** Turso database (reads `.env.production.local`) |
| `npm run create-admin` | Create the first admin on the live database. Add `-- --local` to use `local.db` |

## Putting it online

See **[DEPLOY.md](DEPLOY.md)** for a click-by-click guide (Turso + Vercel + a private Vercel Blob store).
The live site starts empty: no demo data, and no demo buttons. Its first admin is made with `npm run create-admin`.

## How the code is organised

```
src/
  app/(auth)/        login and register pages + their server actions
  app/(app)/         every logged-in page (gets the sidebar); actions.ts next to each page
  app/api/           file downloads, upload tokens, live-update checks
  components/        shared UI (ui.tsx), comments, charts, toasts
  db/                schema.ts (all tables), seed.ts (sample data)
  lib/               permissions (auth, groups, projects, submissions), storage, rate limits, security log
  proxy.ts           login redirect + per-request Content Security Policy
tests/e2e/           Playwright tests
drizzle/             SQL migrations
scripts/             create-admin, production migrate, backup and restore
```

The project rules: every page and action checks permissions on the server, all form input is validated with zod, and comments are written for beginners.

## Security, in short

- Every page and server action checks permission **on the server**, including ownership.
- Passwords are hashed with bcrypt (cost 12). Logins lock for 15 minutes after 5 failures. Sessions can be revoked (password change, disable, "Log out of all devices").
- Rate limits on sign-up, invites, comments, uploads, search and live updates.
- A strict nonce-based Content Security Policy and security headers on every response.
- Uploaded PDFs are private, checked by their first bytes, and always downloaded as attachments.
- Admins see failed logins, refusals and admin actions on the **Security log** page.

More detail: [security-review.md](security-review.md). Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Good to know

Digest emails format dates in the `Asia/Dhaka` timezone, and weekly digests go out on Sundays there.
To change that, edit `src/lib/digest-schedule.ts` and `src/lib/digest.ts`.

## Contributing and license

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Released under the [MIT License](LICENSE).
