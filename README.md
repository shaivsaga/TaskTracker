<h1>
  <img src="favicon.svg" width="48" height="48" alt="TaskTracker pixel emblem" align="center">
  TaskTracker
</h1>

A shared task board for a school class. An officer posts what the section has to do, and each classmate keeps their own progress privately in their own browser.

![License: MIT](https://img.shields.io/badge/license-MIT-blue)
![Dependencies: Zero](https://img.shields.io/badge/dependencies-0-brightgreen)

<table>
  <tr>
    <td align="center">
      <img src="docs/screenshots/board-dark.png" alt="Kanban board in dark mode" width="480"><br>
      <sub><b>Kanban board (dark)</b> — local status columns per student</sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/list-light.png" alt="Urgency-sorted task list in light mode" width="480"><br>
      <sub><b>Task list (light)</b> — urgency groups, pinned notes, and progress summary</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/screenshots/calendar.png" alt="Month calendar view" width="480"><br>
      <sub><b>Calendar (month)</b> — subject filter and deadline overview</sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/schedule.png" alt="Weekly class timetable view" width="480"><br>
      <sub><b>Class schedule</b> — weekday timetable with live Now/Next strip</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/screenshots/insights.png" alt="Local workload insights overlay in dark mode" width="480"><br>
      <sub><b>Local insights</b> — deadline clusters and optional on-device history</sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/phone.png" alt="Phone task list with bottom navigation bar" width="195">
      <img src="docs/screenshots/calendar-phone.png" alt="Phone month calendar with subject dots and day agenda" width="195"><br>
      <sub><b>Mobile (375×800)</b> — fold-checked list and dot-encoded month agenda</sub>
    </td>
  </tr>
</table>

---

## Why this exists

I am the class president of my section. Deadlines, quizzes, summative tests, term exams, rubrics, and submission links were scattered across group chats, and people kept asking the same questions. TaskTracker puts it all in one place: I publish a task once, and everyone can see what is due, when, and what they still need to do.

It is also my software engineering project for computer science, so the architectural constraints, failure recovery, and automated verification matter as much as the features.

## By the numbers

Every measurement below was taken directly against the repository (`Node v26.13.1`, PHP `8.2.12`, headless Chromium CDP, and TLC `v1.7.4`).

| Metric | Measured value | Source |
| --- | --- | --- |
| Runtime / dev npm dependencies | **0** packages (1 vendored MIT script: `qrcode.js`) | [`package.json`](package.json) |
| Returning-student cold boot (excl. board JSON) | **26 files** — `544,333 B` raw / **`165,150 B` gzip-6** (`23` HTML/CSS/JS + `2` WOFF2 + `1` sprite sheet; `9` feature modules lazy-loaded) | Measured via CDP `Network.enable` on `#class-tasks` |
| Total shipped client files (excl. favicons) | **36 files** — `698,811 B` raw / `207,366 B` gzip-6 | `index.html`, `styles.css`, root JS, `25` `js/*.js`, sprites, fonts |
| Node unit & integration suite (`npm test`) | **226** tests (**225 pass**, **1** host-`bash` skip, **0 fail**) | `node --test tests/*.test.js` |
| PHP validation & section suite | **240** assertions (**0 fail**) | `php tests/php/run.php` |
| Structural invariant linter (`npm run lint`) | **10** static rules (**0 errors**) | [`tests/lint.mjs`](tests/lint.mjs) |
| Real-browser CDP audit (`tests/e2e/audit.mjs`) | **151** layout/a11y/interaction assertions across 6 viewports (`320`–`1280px`) + **1** live PHP two-editor replay (`--draft-base`) + **10** harness tests | [`tests/e2e/audit.mjs`](tests/e2e/audit.mjs) |
| Formal sync verification (TLC `v1.7.4`) | **5** safety invariants across **155,917** generated / **39,662** distinct states (depth **18**) + **3** negative bug controls + **2** PHP+JS trace replays | [`tests/formal/BoardSync.tla`](tests/formal/BoardSync.tla) |
| Post-deploy read-only host probes | **15** root probes + **10** optional `--section-url` isolation checks | [`deploy/verify-hardening.mjs`](deploy/verify-hardening.mjs) |

## Features

**For classmates**
- Shared board displayed as urgency-sorted List (`Overdue`, `Due today`, `Upcoming`, `Done`, `Past`) or Kanban Board (`To Do`, `In Progress`, `Done`).
- Private per-device task statuses with drag-and-drop cards, status dropdowns, and keyboard navigation.
- Subject filtering, full-text search (`/`), and a first-time 6-step spotlight tour.
- Month, Week, and Class Timetable (`Schedule`) views inside Calendar with a live `NOW`/`NEXT` strip and mobile dot-and-agenda view.
- Deterministic local workload insights (`#insights-overlay`) with 3 independent privacy controls (`showInsights`, opt-in `activityOptIn`, and one-click history clear) plus a diagnostic-only shadow-mode adaptive readout.
- Sanitized rich-text task notes (`<b>`, `<i>`, `<ul>`, `<li>`, `<br>`, auto-linked URLs, inline images), pinned announcements, and attached PDF/PPTX/DOCX/JPG/PNG files.
- Dark and light Study Hall themes, self-hosted typography (`Plus Jakarta Sans` + `Press Start 2P`), 16×16 dual sprite atlases, update notices for new/edited tasks, and cross-device progress transfer via QR code or 10-minute link.

**For officers (Admin `?admin`)**
- Private draft workspace isolated from classmates until published, with live student preview, pre-publish diff summary, and revision-guarded publishing (`409` stale-base conflict detection).
- Keyboard-accessible WAI-ARIA APG date-range picker and quick-add syntax (`tmr`, `3pm`, `ip`).
- Subject catalogue manager with custom colors, saved presets, and weekday timetable editor.
- Server-side recycle bin with permanent-delete tombstones, plus retained 20-snapshot publish history for one-click board restoration.
- Client-side image compression on pasted/dropped images and validated server file uploads (up to 10 MB per file).

## How it works

Progress is personal and stays on the device. Tasks, subjects, announcements, and the class schedule come from the server.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img src="docs/architecture.svg" alt="Architecture diagram: Officer browser publishes through HTTP Basic Auth login and session cookie to PHP on Azure, writing flat JSON under data/. Classmates read current.json directly and exchange temporary transfer links. GitHub Actions tests and deploys code.">
</picture>

- **Draft and Board ([ADR 0002](docs/adr/0002-draft-and-board.md)):** The officer edits a local Draft. Publishing acquires `data/.publish.lock`, validates everything server-side, increments `revision`, saves a snapshot, and atomically swaps `data/current.json`.
- **Status stays local ([ADR 0001](docs/adr/0001-no-accounts-local-status.md)):** No accounts, logins, or tracking cookies exist for classmates. Progress is saved in browser `localStorage`; deleting a task permanently propagates a tombstone marker so local progress never resurrects stale items (`BoardSync.tla`).
- **Transfer:** Generates a temporary 128-bit token on `transfer.php` (10-minute expiry, per-IP rate limited) to merge statuses across devices by most recent `movedAt` timestamp.
- **Multi-section isolation ([ADR 0008](docs/adr/0008-multi-section.md)):** One codebase serves the default root board (Section A) and additional provisioned sections under unlisted `/s/<id>/<32-hex-token>/` paths, isolated by nginx `fastcgi_param TT_SECTION` and per-section `data/sections/<id>/` + `htpasswd`.

## Tech stack & architecture decisions

| Area | Choice | Reference |
| --- | --- | --- |
| Front end | Vanilla HTML, CSS, ES modules (`25` `js/*.js`), zero build step | [ADR 0004](docs/adr/0004-plain-javascript.md), [ADR 0006](docs/adr/0006-app-js-module-split.md) |
| Back end | PHP 8.1+ with locked atomic flat-file JSON persistence | [ADR 0003](docs/adr/0003-data-in-files.md) |
| Hosting | Azure App Service (Linux, nginx + PHP-FPM) | [`deploy/nginx-default.conf`](deploy/nginx-default.conf) |
| Visual system | Self-hosted fonts + theme-matched 16×16 SVG sprite atlases | [`DESIGN.md`](DESIGN.md) |
| Domain terminology | Standardized across docs and code | [`GLOSSARY.md`](GLOSSARY.md) |

All nine Architecture Decision Records live in [`docs/adr/`](docs/adr/README.md).

## Security, privacy & operations

- **Authentication:** HTTP Basic Auth is enforced by nginx on `api/login.php` only; PHP sets an `HttpOnly`, `SameSite=Lax` cookie storing only a server-side token hash (60-day idle expiry). All other `api/*.php` endpoints require that session and return `401` cleanly.
- **Fail-closed startup:** [`deploy/startup.sh`](deploy/startup.sh) validates `deploy/nginx-default.conf` with `nginx -t`, reloads nginx, and probes loopback `403` routes before writing `/home/LogFiles/startup-nginx-applied.txt`. If post-reload probes fail, nginx stops rather than reverting to an unprotected default config.
- **Continuous verification:** [`deploy/verify-hardening.mjs`](deploy/verify-hardening.mjs) runs against `secrets.LIVE_SITE_URL` after every deploy, manually via `workflow_dispatch`, and weekly via cron (`post-deploy-hardening.yml`).
- **Backups & solo maintenance:** Lock-safe backup/restore procedures (`deploy/backup.sh`), rollback steps, section token rotation (`deploy/section.sh`), and weekly probe triage are documented in [`MAINTENANCE.md`](MAINTENANCE.md), [`docs/backup-restore.md`](docs/backup-restore.md), and [`POST_DEPLOY_VERIFICATION.md`](POST_DEPLOY_VERIFICATION.md).

## Chronological roadmap & deliberate deferrals

Key shipped milestones from git history (`2026-10-10` → `2026-12-01`):

- **2026-10-10 – 2026-10-19 (Foundation & Deploy):** Single-file MVP (`b86f13c`), spotlight tour & rich notes, QR/link transfer, Azure App Service deploy workflow, `?v=` cache stamping, and PWA home-screen icons.
- **2026-10-22 – 2026-10-31 (Hardening & Test Harness):** Persistent admin sessions (#1–#2), file uploads (#3), nginx CI gate (#5), `logic.js` + PHP tests (#8, #11), update notice popup (#15), and post-incident nginx fail-closed startup + live host probes (#27–#29).
- **2026-11-07 – 2026-11-14 (UI Overhaul & Browser Audit):** ETag/`304` fetch (#39), `js/*.js` module split (#40), Pixel Study Hall reskin & real-browser CDP audit (#41–#42), server recycle bin & subject catalogue (#50), keyboard dialog accessibility (#51, #56–#57), and date-range picker (#60).
- **2026-11-21 – 2026-11-26 (Isolation, Formal Proof & Insights V1):** Lock-safe backups & container nginx CI (#70), multi-section `/s/<id>/<token>/` support (#76–#78), 10-rule invariant linter (#80), TLC TLA+ model + PHP/JS replay (#85), and Local Workload Insights V1 (#101, #104–#105).
- **2026-11-28 – 2026-12-01 (Timetable, Performance & v1.0.0 Polish):** WAI-ARIA date grid (#106), weekly Class Schedule view & admin editor (#107), opt-in shadow evaluator (#108), lazy module loading (#112), chromatic sprite atlases (#113–#114), rendering pass (#118), parallel CDP audit & CI speedups, weekly prober schedule, deterministic screenshot generator, and solo playbook.

**Intentionally deferred behind measured triggers ([ADR 0009](docs/adr/0009-local-insights-and-s1b-deferral.md)):**
- **S1b external note-body split (`data/bodies/<sha256>.json`):** Deferred because live `current.json` remains small (`8,839 B` raw / `3,373 B` gzip-6 measured 2026-11-25 across `27` tasks); S1b architecture triggers are set at `>= 150 KB` raw, `>= 40 KB` gzip-6, `>= 350 KB` draft, or `> 8 KB` single note body.
- **PR 4 adaptive risk prediction UI:** Candidate Empirical Bayes + logistic regression remains shadow-diagnostic only; in synthetic 40-seed ablations, early shadow gating false-promoted on noisy loggers (`97.5%` under uncalibrated thresholds), so deterministic rules stay the only student-facing predictor until tighter calibration triggers are proven.

## Getting started locally

Requires PHP 8.1+ (for example XAMPP) and Node 22+ to run tests and headless browser checks.

1. Clone the repository into your web root (for XAMPP, `htdocs/`).
2. Start Apache / PHP and open `http://localhost/TaskTracker/`. `data/` is created on first use.
3. Add `?admin` to test officer mode. Protect `api/login.php` locally with `.htaccess` / `.htpasswd` (`REMOTE_USER` is expected from the web server); never commit credentials or `.env`.
4. With XAMPP, map uploads via `Alias /TaskTracker/uploads "C:/xampp/htdocs/TaskTracker/data/uploads"`.

Optional tuning lives in `api/config.php` (default fallback if absent: `20` retained snapshots, `10 MB` per file, `2048 MB` total storage quota).

## Verification suite

```bash
npm run lint                                        # 10 structural/UI invariant rules
npm test                                            # Node unit & integration suite (226 tests)
php tests/php/run.php                               # PHP validator, upload, section & sync tests (240 assertions)
npm run audit -- --require-browser                  # Real-browser CDP layout, a11y & flow checks (151 checks)
node tests/e2e/audit.mjs --draft-base --require-browser # Live PHP two-editor 409 conflict & publish replay (pass --php <path> if php is off PATH)
npm run verify:formal                               # TLA+ TLC model check (requires Java 21+ or Docker)
node tests/e2e/screenshots.mjs --require-browser    # Regenerate docs/screenshots/*.png from synthetic fixture
```

Negative TLC bug controls and real PHP+JS trace replays run automatically in [`.github/workflows/formal-verification.yml`](.github/workflows/formal-verification.yml); see `tests/formal/run-tlc.sh` to invoke a specific bug configuration locally.

## Project structure

```
index.html          Markup for every page/dialog + inline vector icon sprite
styles.css          Study Hall design tokens, layout, light/dark themes
app.js              Application wiring: routing, dialogs, board fetch, publishing
logic.js            Pure shared logic (dates, Task model, sorting, merge, schedule validation)
attachments.js      Client file picker, browser image compression, upload calls
qr-draw.js          Canvas transfer QR renderer
qrcode.js           Vendored MIT QR matrix generator
js/                 25 modular ES feature files (tasks, calendar, schedule, insights, recovery, bin, ...)
api/                PHP 8.1+ endpoints + validation, session cookies, locks, section isolation
transfer.php        Rate-limited 10-minute device transfer endpoint
deploy/             nginx hardening rules, fail-closed startup, backups, section provisioning, host probes
tests/              Node suite, PHP suite, lint rules, TLA+ formal spec, CDP audit & screenshot harness
docs/               Architecture SVGs, 7 deterministic screenshots, plans, runbooks, 9 ADRs
MAINTENANCE.md      Solo-maintainer backups, rollback, weekly probe triage, and token rotation
```

## Known limitations

- Uploaded attachment files stay on disk across board updates so retained publish snapshots can still resolve them; manual cleanup is required if an attachment is permanently retired.
- Student progress is stored in browser `localStorage`; clearing site data erases local progress unless transferred beforehand.
- Tabs kept open across deploys keep running loaded modules until reloaded; HTML documents revalidate on navigation while `?v=` assets cache long-term.

## Credits and license

Released under the [MIT License](LICENSE).

- Fonts: [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) (`assets/fonts/plus-jakarta-sans-OFL.txt`, SIL Open Font License) and Press Start 2P, both self-hosted.
- QR generation: `qrcode.js` bundling [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT License).

Built by [@shaivsaga](https://github.com/shaivsaga).
