/**
 * tests/ci-workflows.test.js - guards on the post-deploy wiring and the live-host verifier.
 *
 * Both failures pinned here are silent, which is the incident class this repo keeps re-learning.
 * A `workflow_run` trigger that names a workflow nobody declares never fires and never complains -
 * the deploy goes green and nothing verifies it, exactly the shape of the 2026-10-31 failure. And
 * deploy/verify-hardening.mjs runs against the live host on every deploy, so if it ever stopped
 * being read-only, CI would start writing to production. Neither shows up as a red build.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const WORKFLOW_DIR = path.join(ROOT, '.github', 'workflows');

function readWorkflow(name) {
  return fs.readFileSync(path.join(WORKFLOW_DIR, name), 'utf8');
}

function declaredWorkflowNames() {
  return fs
    .readdirSync(WORKFLOW_DIR)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => /^name:[ \t]*(.+?)[ \t]*$/m.exec(readWorkflow(f))?.[1])
    .filter(Boolean);
}

function workflowRunTriggers(src) {
  // \r?: on Windows checkouts git gives CRLF (no .gitattributes rule covers *.yml),
  // and a \n-only pattern silently matches nothing - the guard fails on the file it exists to guard.
  const block = /workflow_run:[ \t]*\r?\n[ \t]+workflows:[ \t]*\[([^\]]*)\]/.exec(src);
  if (!block) return [];
  return block[1]
    .split(',')
    .map((entry) => entry.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

test('the post-deploy verifier is triggered by a workflow that exists', () => {
  const triggers = workflowRunTriggers(readWorkflow('post-deploy-hardening.yml'));
  assert.ok(triggers.length, 'post-deploy-hardening.yml lost its workflow_run trigger');
  const names = declaredWorkflowNames();
  for (const trigger of triggers) {
    assert.ok(
      names.includes(trigger),
      `workflow_run names "${trigger}", which no workflow declares - the verifier would never run`,
    );
  }
});

test('the production verifier stays read-only', () => {
  const src = fs.readFileSync(path.join(ROOT, 'deploy', 'verify-hardening.mjs'), 'utf8');
  // It hits the live host on every successful deploy; a body-carrying request would make CI a writer.
  assert.doesNotMatch(src, /method:[ \t]*['"](POST|PUT|PATCH|DELETE)['"]/i, 'the verifier sends a mutating request');
  assert.doesNotMatch(src, /\b(spawn|spawnSync|exec|execSync|execFile)\b/, 'the verifier shells out');
});

// --- Phase 1a: the JavaScript suite must run on pull requests, and a pull request must
// never reach the production deploy. Both halves fail silently: without the trigger,
// nothing runs until after the merge; without the gate on `build`, the deploy job that
// needs it would ship a pull request to production.
function jobBlock(src, name) {
  const re = new RegExp('\\r?\\n  ' + name + ':\\r?\\n([\\s\\S]*?)(?=\\r?\\n  [a-zA-Z0-9_-]+:\\r?\\n|$)');
  return re.exec(src)?.[1] ?? '';
}

test('main_tasktracker.yml runs the JavaScript suite on pull requests', () => {
  const src = readWorkflow('main_tasktracker.yml');
  assert.match(src, /\r?\n  pull_request:/, 'main_tasktracker.yml declares no pull_request trigger');
  const job = jobBlock(src, 'js-tests');
  assert.ok(job, 'main_tasktracker.yml declares no js-tests job');
  assert.match(job, /github\.event_name == 'pull_request'/, 'the js-tests job does not restrict itself to pull requests');
  assert.match(job, /node --test tests\/\*\.test\.js/, 'the js-tests job does not run the JavaScript suite');
});

test('a pull request can never reach the production deploy', () => {
  const src = readWorkflow('main_tasktracker.yml');
  const build = jobBlock(src, 'build');
  assert.match(build, /if:\s*github\.event_name != 'pull_request'/, 'build still runs on pull_request, so the deploy job below it would run too');
  const deploy = jobBlock(src, 'deploy');
  assert.match(deploy, /needs:\s*build/, 'deploy no longer depends on build');
});

test('post-deploy hardening verification runs only for pushes on main, weekly schedule, or manual dispatch', () => {
  const src = readWorkflow('post-deploy-hardening.yml');
  assert.match(src, /\r?\n  schedule:\r?\n\s+-\s*cron:\s*['"][^'"]+['"]/, 'post-deploy-hardening.yml lacks a weekly schedule trigger');
  const job = jobBlock(src, 'verify-hardening');
  assert.ok(job, 'post-deploy-hardening.yml declares no verify-hardening job');
  assert.match(job, /github\.event_name\s*==\s*['"]schedule['"]/, 'verify-hardening does not allow schedule runs');
  assert.match(
    job,
    /github\.event\.workflow_run\.conclusion\s*==\s*['"]success['"]/,
    'verify-hardening does not require workflow_run conclusion == success',
  );
  assert.match(
    job,
    /github\.event\.workflow_run\.event\s*==\s*['"]push['"]/,
    'verify-hardening does not restrict workflow_run to push events',
  );
  assert.match(
    job,
    /github\.event\.workflow_run\.head_branch\s*==\s*['"]main['"]/,
    'verify-hardening does not restrict workflow_run to main branch',
  );
  assert.match(job, /\$\{\{\s*secrets\.LIVE_SITE_URL\s*\}\}/, 'verify-hardening must read LIVE_SITE_URL from secrets');
  assert.match(job, /-z "\$LIVE_SITE_URL"/, 'verify-hardening must fail closed when LIVE_SITE_URL is unset');
  assert.doesNotMatch(src, /dsct\.dev/i, 'post-deploy-hardening.yml must not hardcode the production domain');
});

test('formal-verification.yml caches tla2tools.jar keyed on run-tlc.sh pins and run-tlc.sh retries curl', () => {
  const wf = readWorkflow('formal-verification.yml');
  const job = jobBlock(wf, 'tlc-board-sync');
  assert.ok(job, 'formal-verification.yml declares no tlc-board-sync job');
  assert.match(job, /TLA_CACHE_DIR=\$\{RUNNER_TEMP\}\/tasktracker-tla" >> "\$GITHUB_ENV"/, 'tlc-board-sync must export TLA_CACHE_DIR via GITHUB_ENV');
  assert.match(job, /path:\s*\$\{\{\s*runner\.temp\s*\}\}\/tasktracker-tla/, 'cache path must target runner.temp/tasktracker-tla');
  assert.match(job, /uses:\s*actions\/cache@v6/, 'tlc-board-sync does not cache tla2tools.jar with actions/cache@v6');
  assert.match(job, /steps\.tla-pin\.outputs\.version/, 'cache key must include pinned TLA_VERSION output');
  assert.match(job, /steps\.tla-pin\.outputs\.sha256/, 'cache key must include pinned TLA_SHA256 output');

  for (const file of fs.readdirSync(WORKFLOW_DIR).filter((f) => /\.ya?ml$/.test(f))) {
    const src = readWorkflow(file);
    const jobEnvMatches = [...src.matchAll(/\r?\n {4}env:\r?\n((?: {6}.*\r?\n)+)/g)];
    for (const m of jobEnvMatches) {
      assert.doesNotMatch(m[1], /\$\{\{\s*runner\./, `${file} job-level env must not reference runner.* context`);
    }
  }

  const script = fs.readFileSync(path.join(ROOT, 'tests', 'formal', 'run-tlc.sh'), 'utf8');
  assert.match(script, /--retry\s+\d+/, 'run-tlc.sh curl call lacks --retry');
  assert.match(script, /--retry-all-errors/, 'run-tlc.sh curl call lacks --retry-all-errors');
});

test('workflows do not reference deprecated Node 20 action majors', () => {
  const deprecatedRe = /\b(actions\/checkout@v[1-4]|actions\/setup-node@v[1-4]|actions\/cache@v[1-4]|actions\/upload-artifact@v[1-4]|actions\/download-artifact@v[1-4]|andstor\/file-existence-action@v[12]|azure\/login@v[12])\b/;
  for (const file of fs.readdirSync(WORKFLOW_DIR).filter((f) => /\.ya?ml$/.test(f))) {
    assert.doesNotMatch(readWorkflow(file), deprecatedRe, `${file} references a deprecated Node 20 action version`);
  }
});

test('public documentation does not hardcode dsct.dev', () => {
  const docs = fs.readdirSync(ROOT)
    .filter((f) => f.endsWith('.md'))
    .map((f) => path.join(ROOT, f));
  const walkDocs = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkDocs(full);
      else if (entry.name.endsWith('.md')) docs.push(full);
    }
  };
  walkDocs(path.join(ROOT, 'docs'));
  for (const docPath of docs) {
    const content = fs.readFileSync(docPath, 'utf8');
    assert.doesNotMatch(content, /dsct\.dev/i, `${path.relative(ROOT, docPath)} still mentions dsct.dev`);
  }
});

test('php-tests.yml declares explicit least-privilege permissions', () => {
  const src = readWorkflow('php-tests.yml');
  assert.match(src, /\r?\npermissions:\r?\n\s+contents:\s*read/, 'php-tests.yml lacks permissions: contents: read');
});
