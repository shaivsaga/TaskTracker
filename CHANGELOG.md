# Changelog

All notable changes to TaskTracker are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and releases follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-01

First tagged production release after stabilizing core class board workflows, multi-section isolation, formal sync verification, and release automation (`2026-10-10` → `2026-12-01`, PRs `#1`–`#121`).

### Added
- **Classmate board & local tracking:** Shared class task board displayed as an urgency-sorted list (`Overdue`, `Due today`, `Upcoming`, `Done`, `Past`) or 3-column Kanban board, with private per-browser progress (`localStorage`), drag-and-drop and keyboard navigation, subject filtering, full-text search (`/`), 6-step spotlight tour, and task update notices (`#15`–`#18`).
- **Calendar & Class Timetable:** Month and Week calendar views, mobile dot-encoded month view with selected-day agenda (`#46`–`#48`), due-date range selection (`#60`), and weekday Class Schedule timetable view + admin editor with live `NOW`/`NEXT` status strip (`#107`).
- **Local Workload Insights V1:** On-device due-pressure clustering, subject breakdown, and 3 independent privacy controls (`showInsights`, opt-in `activityOptIn`, and one-click history clear) alongside a diagnostic-only shadow-mode adaptive readout (`#101`, `#104`–`#105`, `#108`).
- **Rich notes, attachments & device transfer:** Sanitized task notes and pinned announcements (`<b>`, `<i>`, `<ul>`, `<li>`, `<br>`, auto-linked URLs, inline images), validated admin file uploads (PDF, PPTX, DOCX, JPG, PNG up to 10 MB with browser image compression, `#3`, `#106`), and temporary 128-bit QR / link device transfer (`transfer.php`, `#10`, `#12`).
- **Study Hall visual system:** Light and dark themes, self-hosted `Plus Jakarta Sans` and `Press Start 2P` fonts, and dual 16×16 chromatic SVG sprite atlases (`#41`, `#113`–`#114`).
- **Officer (`?admin`) workflows:** Isolated draft workspace, live student preview, pre-publish diff summary, revision-guarded publishing (`409` stale-base detection), WAI-ARIA APG date-range picker (`#106`), quick-add parser, subject catalogue manager with presets, server-side recycle bin with permanent-delete tombstones, and 20-snapshot publish history (`#50`, `#116`–`#117`).
- **Multi-section isolation:** Unlisted `/s/<id>/<32-hex-token>/` sections backed by `TT_SECTION` nginx parameter isolation, per-section `data/sections/<id>/`, `htpasswd`, and `deploy/section.sh` provisioning and token rotation (`#76`–`#78`).
- **Operations, docs & portfolio tooling:** Lock-safe backup/restore (`deploy/backup.sh`, `docs/backup-restore.md`, `#70`), one-page solo-maintainer playbook (`MAINTENANCE.md`), deterministic 7-screenshot CDP generator (`tests/e2e/screenshots.mjs` + synthetic `tests/e2e/screenshot-fixture.json`), empirical `README.md` (`#121`), and 9 Architecture Decision Records (`docs/adr/`).

### Security & Verification
- **Authentication & fail-closed startup:** HTTP Basic Auth scoped strictly to `api/login.php`, issuing `HttpOnly`/`SameSite=Lax` hashed session cookies (60-day idle expiry, `#1`–`#2`); server-side payload validation, `flock`-serialized atomic publishes, and per-IP transfer rate limiting; `deploy/startup.sh` validates nginx, reloads, runs loopback `403` self-checks, writes `/home/LogFiles/startup-nginx-*.txt` markers, and stops nginx rather than falling back to unprotected defaults on post-reload probe failure (`#21`, `#27`–`#29`).
- **Black-box live host probing:** Read-only verifier (`deploy/verify-hardening.mjs`, `15` root probes + `10` optional `--section-url` probes) wired to post-deploy runs, weekly Sunday `02:17` UTC (`17 2 * * 0`) cron checks, and `workflow_dispatch` via `secrets.LIVE_SITE_URL`, with public docs scrubbed of hardcoded production domains (`#120`).
- **Automated test & formal proof gates:** `226` Node tests (`tests/*.test.js`), `240` PHP assertions (`tests/php/run.php`), `10`-rule structural invariant linter (`tests/lint.mjs`, `#80`), `151` real-browser CDP audit checks across `320`–`1280px` plus live PHP two-editor `--draft-base` replay (`tests/e2e/audit.mjs`), live nginx container CI test (`#70`), and TLC `v1.7.4` TLA+ formal specification (`tests/formal/BoardSync.tla`) checking `5` safety invariants across `155,917` generated / `39,662` distinct states (graph depth `18`) with `3` negative bug controls and `2` real PHP+JS trace replays (`#85`, `#102`).

### Performance & CI
- ETag/`304` board revalidation (`#39`), `25`-module ES split (`#40`) with `9` lazy-loaded feature modules (`26` boot files = `544,333 B` raw / `165,150 B` gzip-6, `#112`), active-page-only task rendering and cached `Intl.DateTimeFormat` formatters (`#118`), 4-worker parallel CDP browser audit (`browser-audit` `123s` → `37s`), SHA-256-pinned TLC jar caching with curl retries, and Node 24 GitHub Actions upgrades (`#120`).

### Deliberately Deferred (`docs/adr/0009-local-insights-and-s1b-deferral.md`)
- **S1b external note-body split (`data/bodies/<sha256>.json`):** Kept deferred because live board payloads remain small (`8,839 B` raw / `3,373 B` gzip-6 measured `2026-11-25`); reassessed only if size triggers (`>= 150 KB` raw, `>= 40 KB` gzip-6, `>= 350 KB` draft, or `> 8 KB` note body) are crossed.
- **PR 4 adaptive late-risk predictions:** Candidate Empirical Bayes + logistic regression remains diagnostic-only in shadow mode behind unvalidated calibration thresholds.
