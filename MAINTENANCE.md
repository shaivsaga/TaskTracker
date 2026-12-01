# Solo Maintainer Playbook

Operational runbook for keeping TaskTracker healthy as a single maintainer across Section A (root) and Section B (`/s/b/<token>/`). Never commit `.env`, `htpasswd`, section links/tokens, backups, or production hostnames.

---

## 1. Backups & Restore (Sections A & B)

`deploy/backup.sh` locks `data/.publish.lock` with `flock`, packs `current.json`, `versions/`, `uploads/`, `admin/`, and `sections/` into a `.tar.gz` plus `.sha256` sidecar (excluding transient `sessions/` and `transfers/`), and verifies archive integrity before finishing.

**Take and verify a backup on Azure App Service (Kudu / SSH, outside `wwwroot/`):**

```bash
mkdir -p /home/site/backups
bash /home/site/wwwroot/deploy/backup.sh backup /home/site/wwwroot/data /home/site/backups
bash /home/site/wwwroot/deploy/backup.sh verify /home/site/backups/tasktracker-backup-<stamp>.tar.gz
```

Download the `.tar.gz` and `.sha256` off-host over SSH/SFTP alongside `/home/site/secure/` (section nginx includes, tokens, and `htpasswd` files are host-only and outside `data/`).

**Restore from an archive:**

```bash
bash /home/site/wwwroot/deploy/backup.sh restore /home/site/backups/tasktracker-backup-<stamp>.tar.gz /home/site/wwwroot/data
```

Restore validates the checksum and JSON before moving any non-empty target aside to `data.pre-restore-<stamp>` (see [`docs/backup-restore.md`](docs/backup-restore.md) for local XAMPP paths).

---

## 2. Rollback Procedures

- **Bad board publish:** Open `?admin` (or `<section-url>?admin`), open **History**, restore one of the retained snapshots (20 snapshots configured in `api/config.php`), and **Publish**.
- **Bad code or nginx change:** Revert the PR on `main` (recommended; CI redeploys cleanly).
- **Inspecting a failed startup (`deploy/startup.sh`):** Check `/home/LogFiles/`:
  - `startup-nginx-error.txt` — present when the last boot rejected `deploy/nginx-default.conf`.
  - `startup-nginx-applied.txt` — cleared on every boot start; recreated only after `nginx -t`, reload, and all loopback `403` self-checks pass (includes installed config SHA-256).
  - Pre-reload failures auto-restore `/etc/nginx/sites-available/default.bak`. Post-reload probe failures intentionally **stop nginx** rather than restoring `default.bak`, because `default.bak` could be Azure's unprotected default config (`startup.sh` exits `1`, though App Service's `; php-fpm;` keeps PHP started if nginx cannot stop). Fix `deploy/nginx-default.conf` and redeploy.

---

## 3. Weekly Black-Box Probe Triage

[`.github/workflows/post-deploy-hardening.yml`](.github/workflows/post-deploy-hardening.yml) runs [`deploy/verify-hardening.mjs`](deploy/verify-hardening.mjs) (15 read-only GETs, no auth secrets, no `/api/login.php` brute-force throttle probes) on every successful `main` deploy, weekly on Sunday at `17 2 * * 0` UTC, and via `workflow_dispatch`.

| Failure signal | Likely cause | Fix |
| --- | --- | --- |
| `Repository secret LIVE_SITE_URL is not configured.` (exit 1) | Repo secret `LIVE_SITE_URL` missing | Set `LIVE_SITE_URL` (`https://<host>`) in Settings → Secrets and variables → Actions |
| `/Data/current.json`, `/Package.json`, or `/Tests/php/run.php` != `403`, or `Server: nginx/1.x` | Azure Startup Command not applying `deploy/nginx-default.conf` | Verify Startup Command is `/home/site/wwwroot/deploy/startup.sh; php-fpm;`, inspect `/home/LogFiles/startup-nginx-*`, delete any stale `/home/site/wwwroot/tests` |
| `/api/login.php` != `401` | `/home/site/secure/htpasswd` missing or wrong path | Restore/re-create `/home/site/secure/htpasswd` and restart app |
| Missing `CSP` or `HSTS` on `/app.js` / `/data/current.json` | Sub-location `add_header` stopped repeating security headers | Check `deploy/nginx-default.conf` `add_header` blocks and test with `bash deploy/check-nginx.sh` |
| `data/current.json` non-`200` | Board deleted or permissions wrong | Restore from `/home/site/backups` with `deploy/backup.sh restore` |

**Manual owner check for Section B** (10 additional section-isolation and stale-token `404` probes, run locally without putting the section token in CI logs or workflows):

```bash
node deploy/verify-hardening.mjs "$LIVE_SITE_URL" --section-url "$LIVE_SECTION_B_URL"
```

---

## 4. Provisioning, Token Rotation, & Secret Hygiene

- **Provision Section B** (`deploy/section.sh provision b`): creates `data/sections/b/current.json`, generates a 128-bit URL token, writes host-only `sections-http-b.conf` and `sections-server-b.conf` under `/home/site/secure/`, and prints the two follow-up commands (`htpasswd -c /home/site/secure/htpasswd_b admin` and `nginx -t && nginx -s reload`).
- **Rotate an exposed section link** (`deploy/section.sh rotate b`): replaces only the URL token in `sections-server-b.conf`, validates with `nginx -t`, and reloads nginx (automatically rolling back `sections-server-b.conf` if validation or reload fails) while keeping tasks, uploads, history, and recycle bin intact; old links immediately return `404`.
- Keep `.env`, `/home/site/secure/`, section tokens, and production hostnames out of git, workflow logs, and docs (`tests/ci-workflows.test.js` fails builds if public docs reference the production domain).
