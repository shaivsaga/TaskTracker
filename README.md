# TaskTracker

A shared task board for a school class. The class president posts what the section has to do, and each classmate keeps their own progress on it, privately, in their own browser.

![License: MIT](https://img.shields.io/badge/license-MIT-blue)

**Live site:** https://dsct.dev

<table>
  <tr>
    <td><img src="docs/screenshots/board-dark.png" alt="Kanban board in dark mode" width="480"></td>
    <td><img src="docs/screenshots/list-light.png" alt="Task list in light mode" width="480"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/calendar.png" alt="Month calendar view" width="480"></td>
    <td><img src="docs/screenshots/phone.png" alt="Phone layout showing the task list and bottom tab bar" width="240"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/calendar-phone.png" alt="Phone month calendar with its task dots" width="240"></td>
    <td></td>
  </tr>
</table>

## Why this exists

I am the class president of my section. Deadlines, quizzes, summative tests, term exams, rubrics and submission links were scattered across group chats, and people kept asking the same questions. TaskTracker puts it all in one place: I publish a task once, and everyone can see what is due, when, and what they still need to do.

It is also a project for my computer science studies, so the design choices below matter as much as the features.

## Features

**For classmates**
- A board of published tasks, as a Kanban board or a list, sorted by due date with overdue tasks first.
- Set your own status on each task: Not started, In progress, or Done. Drag cards, or use the dropdown.
- Completed tasks move to the Done page and can be reopened at any time; expired or closed tasks move to Past.
- Filter by subject or search across tasks.
- Month, week, and class schedule (timetable) views inside Calendar. On phones the month shows coloured dots with the selected day's tasks listed underneath, and the week is one row per day.
- Local workload insights (deterministic due-pressure & schedule cues) with optional on-device activity history and shadow-mode Beta diagnostics.
- Task notes with bold, italic, bullets, clickable links and images.
- Open PDF, PPTX, DOCX, JPG and PNG files attached to a task.
- Announcements pinned by the president.
- Dark and light themes, a first-time tutorial, and quick-add shortcuts such as `tmr`, `3pm` and `ip`.
- Transfer your progress to another device with a QR code or a link.

**For the president**
- A private admin area to draft tasks and announcements, manage subjects, preview them as a student would see them, and publish.
- Attach files to a task with a button, by pasting, or by dropping them in. Pasted images are compressed in the browser first.
- A recycle bin to soft-delete and restore tasks, plus a version history of every publish so a mistake can be undone.
- A diff of what changed since the last publish.

## How it works

Progress is personal and stays on the device. Tasks are shared and come from the server.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img src="docs/architecture.svg" alt="Architecture diagram. The President's browser publishes through a password gate to PHP on Azure, which writes the shared Board and saved versions. Classmates read the Board directly and use a temporary transfer link. GitHub Actions deploys the code.">
</picture>

- **Draft and Board.** The president edits a private Draft. Publishing replaces the public Board with it. Students only ever see the Board.
- **Status stays local.** Each classmate's progress is saved in their own browser and is never sent to the server, so the president cannot see who has done what.
- **Transfer** moves progress between devices. Each task keeps the time its status last changed, and when two devices disagree, the most recent change wins.
- **Sections.** Additional class sections can be provisioned on unlisted `/s/<id>/<token>/` links, each with its own Board, Draft, Subjects, Uploads, History, Recycle Bin, and admin credentials while sharing one codebase.

## Tech stack

| Area | Choice |
| --- | --- |
| Front end | Plain HTML, CSS and JavaScript. No framework, no build step. |
| Back end | PHP 8.1 or newer, with flat JSON files for storage. No database. |
| Hosting | Azure App Service (Linux, PHP 8.5, nginx) |
| Deploys | GitHub Actions |
| Fonts | Plus Jakarta Sans and Press Start 2P, self-hosted |

## Data and privacy

- There are no accounts and no sign-up. Classmates' progress, theme and view choices live in the browser's local storage.
- Clearing a browser's site data removes that progress. Use Transfer to move it or keep a copy.
- Transfer creates a temporary file on the server that expires after 10 minutes and can be cancelled early. It contains task ids, statuses and timestamps only.
- The server never receives classmates' statuses unless they choose to transfer them.
- Attached files can be opened by anyone who has the exact link, even before the task is published. The names are random and cannot be guessed.

## Security notes

- Admin sign-in uses HTTP Basic Authentication on one endpoint only, `api/login.php`, enforced by nginx. A successful sign-in sets an HttpOnly, SameSite=Lax session cookie. The server stores only a hash of the session token, and sessions expire after 60 days of inactivity. Every other admin endpoint checks that cookie and answers 401 without a browser password prompt. `api/logout.php` revokes the session. Signing out ends that session only: other devices stay signed in until each one signs out or its session expires.
- Publishing is validated on the server: field types and lengths, date and time formats, a maximum board size, and a rule that refuses to publish an empty board unless the president explicitly confirms clearing it.
- Writes are serialized with a lock and replaced atomically, so a failed publish never leaves a half-written board.
- Notes and announcements are sanitized to a small whitelist of tags before they are shown.
- Uploads are admin only, limited to pdf, pptx, docx, jpg and png, checked by file content and not just the name, size limited, and stored under random names. Word and PowerPoint files always download.
- Transfer endpoints rebuild every payload from a strict whitelist and are rate limited per IP address. A link is a random 128-bit code that works for anyone who holds it, expires after 10 minutes and can be cancelled early.
- Secret files, the `data/` folder and the `deploy/` folder are never served to the public. Only `data/current.json` (and each provisioned section's `current.json` behind its unlisted `/s/<id>/<token>/` link) is.
- Multi-section isolation is enforced by nginx (`TT_SECTION` via `fastcgi_param` and per-section `htpasswd` + rate-limit zones); bare `/s/` paths return 404, and clients cannot switch sections via query parameters or headers.

## Getting started locally

You need PHP 8.1 or newer, for example through XAMPP.

1. Clone the repository into your web root (for XAMPP, `htdocs`).
2. Start Apache and open `http://localhost/TaskTracker/`.
3. Make sure the `data/` folder can be written by PHP. It is created on first use.
4. To try the admin area, add `?admin` to the address. Signing in goes through `api/login.php`, which needs `REMOTE_USER` to be set by the web server. Locally, protect that one file with an `.htaccess` and `.htpasswd` of your own. They are not in this repository.

`api/config.php` holds server tuning only: how many board snapshots a publish keeps, and the upload size limits. It is tracked so the values production runs with can be reviewed, and it must stay free of secrets, which belong in `.env`. If the file is missing, the defaults in `api/_board.php` and `api/upload.php` apply (20 snapshots, 10 MB per file, 2048 MB in total). An older install may still have `data/config.php`; it is no longer read.

## Deployment

The production site runs on Azure App Service with GitHub Actions.

- Pushing to `main` deploys the code. `data/` is created on the server and is not in git.
- Azure's PHP images use nginx, which ignores `.htaccess`. The equivalent rules, including the password on `api/login.php`, the exact list of public API routes, and blocking of hidden files and `data/`, are in [`deploy/nginx-default.conf`](deploy/nginx-default.conf).
- [`deploy/startup.sh`](deploy/startup.sh) copies that config into place at startup, so the rules are re-applied after every restart. The Startup Command must run it; the value on the live app is `/home/site/wwwroot/deploy/startup.sh; php-fpm;`. See [What `startup.sh` does](#what-startupsh-does) for the checks it runs and what it does when one fails.
- After a deploy, [`deploy/verify-hardening.mjs`](deploy/verify-hardening.mjs) asks the live site whether the rules are actually being applied (and supports `--section-url` for provisioned sections), because `nginx -t` only proves they parse. [`POST_DEPLOY_VERIFICATION.md`](POST_DEPLOY_VERIFICATION.md) explains the probes and how to read a failure.
- [`deploy/check-nginx.sh`](deploy/check-nginx.sh) runs `nginx -t` on the config without root. A GitHub Actions workflow runs it on pull requests, and the deploy job runs it before uploading, so an invalid config never ships. Regexes containing `{32}` must be quoted in nginx, or it reads the brace as a block.
- [`deploy/section.sh`](deploy/section.sh) provisions (`provision <id>`) and rotates (`rotate <id>`) additional sections using host-only nginx includes under `/home/site/secure/` so tokens and `htpasswd` files stay out of git.
- [`deploy/backup.sh`](deploy/backup.sh) creates repeatable backups of `data/` and `data/sections/` (see [`docs/backup-restore.md`](docs/backup-restore.md)).
- The deploy stamps `styles.css`, `app.js`, `logic.js`, `qr-draw.js` and `attachments.js` in `index.html` with the commit, so a reload after an update always gets the new files. Stamped files are cached for a year; the page itself, `qrcode.js`, and `js/*.js` are revalidated.
- [`deploy/php-uploads.ini`](deploy/php-uploads.ini) raises PHP's upload limits at startup. `deploy/startup.sh` installs it, so the app needs a restart after this change.
- With XAMPP, serve uploads by adding `Alias /TaskTracker/uploads "C:/xampp/htdocs/TaskTracker/data/uploads"` to Apache.
- The admin password file is created once on the server, outside the web folder, and is never committed.
- HTTPS Only is turned on.

### What `startup.sh` does

In order: clear the previous boot's success marker, back up the config that is in place, copy the
repo's config over it, run `nginx -t`, install the PHP upload limits, reload nginx, then probe the
host to check the rules are actually live.

**Validation.** `nginx -t` is run twice: once on the installed file, and again inside the reload
step. It proves the file parses. It does not prove the rules are applied, so after the reload the
script asks the host directly — `/Data/current.json`, `/package.json` and `/Tests/php/run.php` must
all answer `403`, which `deny all` returns whether or not the file exists. A `401` is expected on
`/api/login.php`, but that depends on the password file existing on the host rather than on the
config, so a miss there is a warning, not a failure.

**Backup and restoration.** The previous config is copied to `default.bak` before anything is
overwritten, and kept until every check has passed. A backup that cannot be written stops the
startup before the install, because without it there is nothing to roll back to. Any rejection
*before* the reload — a failed copy, a config `nginx -t` refuses, a reload both methods fail —
restores `default.bak`, so disk and nginx agree again.

**The reload fallback.** `service nginx reload` needs a service manager App Service containers do
not always have, so the script signals the running master with `nginx -s reload` first and keeps
the service call as the fallback.

**When it fails after the reload.** A reload that succeeds and a probe that then fails has no safe
rollback: nginx is already serving the new config, so restoring the file would leave disk and
memory disagreeing, and `default.bak` may be Azure's own default, which has no password on
`api/login.php` and nothing protecting `data/`. So the script stops nginx instead, leaves both
files on disk for inspection, and exits 1. Exiting non-zero is not enough on its own: the Startup
Command is `/home/site/wwwroot/deploy/startup.sh; php-fpm;`, and the `;` starts php-fpm whatever
the script returns.

**When a check is skipped.** If `curl` is missing, or nginx is not answering on
`127.0.0.1:8080` after five tries, the self-check is skipped and the startup carries on — a
transient host problem must not take the site down. Neither skip writes a success marker, and the
backup is kept as the operator's rollback copy.

**The two markers.** Both live in `/home/LogFiles/`:

| File | Means |
| --- | --- |
| `startup-nginx-error.txt` | this boot refused the config; the single line is the reason |
| `startup-nginx-applied.txt` | this boot applied the config and passed the self-check; the second line is the SHA-256 of the installed file |

The applied marker is deleted at the start of every boot, before any path can skip or fail, so it
can only describe the boot that is running. Its absence is meaningful: it means this boot verified
nothing, even if it also did not fail.

## Project structure

```
index.html        Markup for every page and dialog, plus the icon sprite
styles.css        Design tokens, layout and both themes
app.js            Application behavior: pages, dialogs, rendering, publishing
js/               Feature modules: announcements, bin, calendar, dom, insights,
                  insights-store, insights-ui, motion, nav, note-images, publish,
                  quick-add, recovery, schedule, schedule-editor, settings, state,
                  store, subjects, subjects-editor, tasks, tour, transfer,
                  update-notice, util
logic.js          Pure logic (dates, Task model, sorting, progress merge, sanitizers)
attachments.js    File picker, image compression and upload
qr-draw.js        Draws the transfer QR code
qrcode.js         QR code generator library
transfer.php      Temporary transfer links
api/login.php     Admin sign-in (the only Basic Auth endpoint), starts a session
api/logout.php    Ends the session
api/_session.php  Session helpers shared by the admin endpoints
api/_board.php    Shared board read/write, lock, and section path helpers
api/_validate.php Server-side board and field validation
api/config.php    Server tuning (snapshot retention and upload limits)
api/migrate-subjects.php  One-time subject migration helper (admin session)
api/publish.php   Publish the Board (admin session)
api/upload.php    Receive an uploaded file (admin session)
api/versions.php  Version history (admin session)
deploy/           nginx rules, startup script, config check, PHP upload limits,
                  backup/section provisioning scripts, and hardening verifier
docs/             Architecture diagram, screenshots, backup/restore guide,
                  multi-section plan, and decision records (ADRs)
GLOSSARY.md       Domain terminology (Section, Section ID, Section Link, Owner, Officer)
DESIGN.md         UI design tokens, layout, and typography notes
data/             Created at runtime, not in git: board, versions, sessions, uploads, sections
```

## Testing

I test the interface by hand with a checklist: both themes, a 320 px wide screen, touch targets on phones, keyboard-only use, and admin and student sessions.

`npm test` runs the automated Node test suite (`tests/*.test.js`): core logic (merging, sorting, due dates, sanitizers), board store, quick-add, subjects, recovery, update notices, multi-section scoping, backup and section scripts, nginx config rules, CI workflows, UI/accessibility contracts, and the startup script. The startup tests run the real script against stubbed `nginx`, `curl` and `cp`, in a sandbox under the system temp directory, and assert what is on disk, what nginx has loaded, whether nginx is still running, the marker state and the exit status — not just the log text.

The PHP suite runs with `php tests/php/run.php` (with XAMPP, `C:\xampp\php\php.exe tests/php/run.php`). The jsdom golden check is `node tests/e2e/check.mjs --harness <harness>` and needs the external harness directory. The design lint is `node tests/e2e/design-lint.mjs --root . --mock <mockup>` and needs an external mockup directory. The browser audit is `node tests/e2e/audit.mjs`, which drives a real browser; CI runs it with `--require-browser`, so a missing browser there is a failure rather than a silent skip.

## Known limitations

- Uploaded files are never deleted automatically, because older saved versions may still point to them. Deleting them is left to the admin, on purpose.
- Progress lives in the browser, so it does not follow a person to a new device without Transfer.
- An already-open tab keeps running the old files until it is reloaded. A normal reload fetches the latest ones.

## Roadmap

- [x] Phone calendar readability
- [x] Add to home screen on iPhone
- [x] Update notice: a popup listing tasks that are new or changed since your last visit
- [x] Manage subjects from the admin area
- [x] File uploads for PDFs and images on tasks
- [x] Automated tests for the core logic
- [x] Class timetable / schedule view inside Calendar — see [`docs/timetable-plan.md`](docs/timetable-plan.md)
- [x] A written, repeatable backup of the board and uploads ([docs/backup-restore.md](docs/backup-restore.md), [deploy/backup.sh](deploy/backup.sh))
- [ ] Optimizing board: move big note bodies out of the board file (deferred behind reassessment triggers — see [`docs/adr/0009-local-insights-and-s1b-deferral.md`](docs/adr/0009-local-insights-and-s1b-deferral.md))
- [x] Second section support — see [`docs/multi-section-plan.md`](docs/multi-section-plan.md) and [`docs/adr/0008-multi-section.md`](docs/adr/0008-multi-section.md)
- [x] In-app reminders and local workload insights (V1 deterministic baseline, opt-in local history, and shadow-mode adaptive evaluator) — see [`docs/insights-plan.md`](docs/insights-plan.md) and [`docs/adr/0009-local-insights-and-s1b-deferral.md`](docs/adr/0009-local-insights-and-s1b-deferral.md)

## Decision notes

Why things are built this way is in [`docs/adr/`](docs/adr/README.md).

## Credits and license

Released under the [MIT License](LICENSE).

- Fonts: [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) (SIL Open Font License, license file in `assets/fonts/`) and Press Start 2P, both self-hosted.
- QR generation: `qrcode.js`, which bundles [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, MIT License.

Built by [@shaivsaga](https://github.com/shaivsaga).