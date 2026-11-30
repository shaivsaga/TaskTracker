/**
 * tests/store.test.js - Board fetch, deletion authority, admin actions, and ADR-0007 draft replacement.
 *
 * Uses an in-memory adapter for fetch and storage, exercising js/store.js's public interface
 * directly in plain Node without a browser.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBoardStore, normalizeBoard } from '../js/store.js';
import { createInsightsRuntimeState, getInsightsStorageStatus } from '../js/insights-store.js';

function makeEnv({ fetchFn, writeOk = true } = {}) {
  const mem = new Map();
  const stateObj = {
    publishedTasks: [],
    publishedAnnouncements: [],
    progress: {},
    liveBoard: null,
    announcements: [],
    verifiedRevision: 0,
    verifiedDeletedIds: [],
    adminRevision: 0,
    catalog: [],
    draftSubjects: [],
  };
  let seq = 0;
  const store = createBoardStore({
    fetchFn: fetchFn || (async () => ({ ok: false, status: 500, json: async () => null })),
    read: (k, fb) => (mem.has(k) ? mem.get(k) : fb),
    write: (k, v) => { if (!writeOk) return false; mem.set(k, structuredClone(v)); return true; },
    stateObj,
    makeId: () => `op-${++seq}`,
  });
  return { store, stateObj, mem };
}

test('fetchBoard adopts authoritative revision, erases deleted progress, and caches board', async () => {
  let seenInit = null;
  const { store, stateObj, mem } = makeEnv({
    fetchFn: async (url, init) => {
      seenInit = { url, init };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          schemaVersion: 2,
          revision: 4,
          tasks: [{ id: 't1', title: 'Live' }],
          announcements: [],
          deletedTasks: [{ id: 'gone', deletedAt: 100 }],
        }),
      };
    },
  });
  stateObj.progress = { t1: { status: 'done', movedAt: 10 }, gone: { status: 'done', movedAt: 20 } };

  const out = await store.fetchBoard();
  assert.equal(out.authoritative, true);
  assert.equal(out.offline, false);
  assert.equal(seenInit.url, 'data/current.json');
  assert.equal(seenInit.init.cache, 'no-cache');
  assert.ok(seenInit.init.signal instanceof AbortSignal, 'Board fetch supplies an AbortSignal timeout');
  assert.equal(stateObj.verifiedRevision, 4);
  assert.deepEqual(stateObj.verifiedDeletedIds, ['gone']);
  assert.deepEqual(Object.keys(stateObj.progress), ['t1']);
  assert.equal(mem.get('class_tasks_published_cache').revision, 4);
});

test('fetchBoard treats 404 and offline fallback as non-authoritative so progress is never erased', async () => {
  const { store, stateObj } = makeEnv({
    fetchFn: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  stateObj.progress = { t1: { status: 'done', movedAt: 10 } };
  const out404 = await store.fetchBoard();
  assert.equal(out404.authoritative, false);
  assert.equal(out404.offline, false);
  assert.deepEqual(stateObj.progress, { t1: { status: 'done', movedAt: 10 } });

  const env2 = makeEnv({ fetchFn: async () => { throw new Error('offline'); } });
  env2.mem.set('class_tasks_published_cache', { tasks: [{ id: 'c1', title: 'Cached' }], announcements: [] });
  const outOff = await env2.store.fetchBoard();
  assert.equal(outOff.offline, true);
  assert.equal(outOff.authoritative, false);
  assert.equal(outOff.board.tasks[0].id, 'c1');
  assert.equal(env2.stateObj.liveBoard, null);
});

const cacheKey = 'class_tasks_published_cache';
const revisionBoard = (revision, deletedTasks = []) => ({
  revision, tasks: [{ id: 'r' + revision }], announcements: [], deletedTasks,
});

test('the returned board, live board and cache agree after every response permutation', async () => {
  for (const order of [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]]) {
    const replies = [];
    const { store, stateObj, mem } = makeEnv({ fetchFn: () => new Promise(resolve => replies.push(resolve)) });
    const requests = [1, 2, 3].map(() => store.fetchBoard());
    let newest = 0;
    for (const revision of order) {
      replies[revision - 1](Response.json(revisionBoard(revision)));
      const result = await requests[revision - 1];
      newest = Math.max(newest, revision);
      assert.equal(result.authoritative, newest === revision);
      assert.deepEqual(result.board, revisionBoard(newest), order.join(','));
      assert.deepEqual(stateObj.liveBoard, result.board);
      assert.deepEqual(mem.get(cacheKey), result.board);
      assert.equal(stateObj.verifiedRevision, newest);
    }
  }
});

test('failed fetches, rejected revisions, legacy responses and 404s keep the accepted board', async () => {
  const accepted = revisionBoard(2, ['removed']);
  let reply;
  const { store, stateObj, mem } = makeEnv({ fetchFn: () => new Promise(resolve => { reply = resolve; }) });
  stateObj.progress = { keep: { status: 'done' }, removed: { status: 'done' } };
  for (const response of [
    Response.json(revisionBoard(1)), Response.json(revisionBoard(3, ['keep'])),
    Response.json({ ...accepted, revision: null }), Response.json({ tasks: [] }),
    new Response(null, { status: 404 }), new Response(null, { status: 503 }),
  ]) {
    const pending = store.fetchBoard();
    assert.equal(store.adoptAuthoritativeBoard(accepted), true);
    reply(response);
    const result = await pending;
    assert.equal(result.authoritative, false);
    assert.equal(result.cleaned, false);
    assert.deepEqual(result.board, accepted);
    assert.deepEqual(mem.get(cacheKey), accepted);
    assert.deepEqual(stateObj.liveBoard, accepted);
    assert.deepEqual(stateObj.progress, { keep: { status: 'done' } });
    assert.deepEqual(stateObj.verifiedDeletedIds, ['removed']);
    assert.equal(stateObj.verifiedRevision, 2);
  }
  assert.equal(store.adoptAuthoritativeBoard(revisionBoard(4)), false);
  assert.deepEqual(stateObj.liveBoard, accepted);
  assert.deepEqual(mem.get(cacheKey), accepted);
});

test('invalid versioned data cannot replace an existing legacy board', async () => {
  let candidate = { tasks: [{ id: 'old' }], announcements: [] };
  const { store, stateObj, mem } = makeEnv({ fetchFn: async () => Response.json(candidate) });
  const { board: legacy } = await store.fetchBoard();
  for (candidate of [
    { schemaVersion: 2, tasks: [] },
    { tasks: [], deletedTasks: ['keep'] },
    { tasks: [], revision: -1 },
    { tasks: [], revision: 2, deletedTasks: {} },
  ]) {
    const out = await store.fetchBoard();
    assert.equal(out.authoritative, false);
    assert.deepEqual(out.board, legacy);
    assert.deepEqual(mem.get(cacheKey), legacy);
    assert.equal(stateObj.verifiedRevision, 0);
  }
});

test('a late offline fallback cannot replace a live board when saving the cache failed', async () => {
  const replies = [];
  const { store, stateObj, mem } = makeEnv({ writeOk: false, fetchFn: () => new Promise(resolve => replies.push(resolve)) });
  mem.set(cacheKey, revisionBoard(1));
  const offline = store.fetchBoard();
  const live = store.fetchBoard();
  replies[1](Response.json(revisionBoard(4)));
  await live;
  replies[0](new Response(null, { status: 503 }));
  const out = await offline;
  assert.deepEqual(out.board, revisionBoard(4));
  assert.deepEqual(stateObj.liveBoard, out.board);
  assert.equal(out.authoritative, false);
  assert.deepEqual(mem.get(cacheKey), revisionBoard(1));
});

test('offline cache carries display content only, and strict recovery requires a successful fetch', async () => {
  const { store, stateObj, mem } = makeEnv();
  const cached = revisionBoard(7, ['keep']);
  mem.set(cacheKey, cached);
  stateObj.progress = { keep: { status: 'done' } };
  const offline = await store.fetchBoard();
  assert.deepEqual(offline.board, cached);
  assert.equal(offline.authoritative, false);
  assert.equal(stateObj.liveBoard, null);
  assert.equal(stateObj.verifiedRevision, 0);
  assert.deepEqual(stateObj.verifiedDeletedIds, []);
  assert.deepEqual(stateObj.progress, { keep: { status: 'done' } });
  assert.equal((await store.fetchBoard({ fallbackToCache: false })).board, null);
  assert.ok(store.adoptAuthoritativeBoard(revisionBoard(0)));
  assert.equal((await store.fetchBoard({ fallbackToCache: false })).board, null);
  assert.deepEqual(stateObj.liveBoard, revisionBoard(0));
});

test('an initial 404 yields an empty board and unversioned boards remain display-only', async () => {
  const replies = [];
  const { store, stateObj, mem } = makeEnv({ fetchFn: () => new Promise(resolve => replies.push(resolve)) });
  const initial = store.fetchBoard();
  replies[0](new Response(null, { status: 404 }));
  assert.deepEqual((await initial).board.tasks, []);
  const late = store.fetchBoard();
  const newer = store.fetchBoard();
  const legacy = { tasks: [{ id: 'new' }], announcements: [] };
  replies[2](Response.json(legacy));
  assert.equal((await newer).authoritative, false);
  replies[1](Response.json({ tasks: [{ id: 'old' }] }));
  assert.deepEqual((await late).board, legacy);
  assert.deepEqual(mem.get(cacheKey), legacy);
  assert.equal(stateObj.verifiedRevision, 0);
});

test('applyDeletionAuthority rolls back in-memory progress when storage write fails', () => {
  let warned = 0;
  const { store, stateObj } = makeEnv({ writeOk: false });
  stateObj.progress = { gone: { status: 'done', movedAt: 1 } };
  stateObj.verifiedDeletedIds = ['gone'];
  const res = store.applyDeletionAuthority({ onPersistError: () => warned++ });
  assert.equal(res.ok, false);
  assert.equal(warned, 1);
  assert.deepEqual(stateObj.progress, { gone: { status: 'done', movedAt: 1 } });
});

test('adminAction retries stale_admin_base once with the same operationId and refreshed revision', async () => {
  const calls = [];
  const { store, stateObj } = makeEnv({
    fetchFn: async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      if (url.includes('?view=admin')) return { ok: true, status: 200, json: async () => ({ adminRevision: 7 }) };
      const body = JSON.parse(init.body);
      if (body.baseAdminRevision < 7) return { ok: false, status: 409, json: async () => ({ code: 'stale_admin_base' }) };
      return { ok: true, status: 200, json: async () => ({ adminRevision: 8, ok: true }) };
    },
  });
  stateObj.adminRevision = 2;

  const out = await store.adminAction('preset-save', { preset: { name: 'Term 1' } });
  assert.equal(out.ok, true);
  assert.equal(stateObj.adminRevision, 8);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].body.operationId, calls[2].body.operationId, 'retry keeps identical operationId');
  assert.equal(calls[0].body.baseAdminRevision, 2);
  assert.equal(calls[2].body.baseAdminRevision, 7);
});

test('fetchAdminState coalesces simultaneous ?view=admin reads into one request', async () => {
  let count = 0;
  const { store, stateObj } = makeEnv({
    fetchFn: async () => {
      count++;
      await new Promise((r) => setTimeout(r, 5));
      return { ok: true, status: 200, json: async () => ({ adminRevision: 3, binSummaries: [], presets: [] }) };
    },
  });
  const [a, b] = await Promise.all([store.fetchAdminState(), store.fetchAdminState()]);
  assert.equal(count, 1);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(stateObj.adminRevision, 3);
});

test('replaceDraft archives displaced draft-only tasks first and aborts cleanly on archive failure', async () => {
  const archived = [];
  let failArchive = true;
  const { store, stateObj } = makeEnv({
    fetchFn: async (url, init) => {
      const body = JSON.parse(init.body);
      if (body.action === 'bin-archive') {
        if (failArchive) return { ok: false, status: 503, json: async () => ({ code: 'unavailable' }) };
        archived.push(body.task.id);
        return { ok: true, status: 200, json: async () => ({ binId: 'b1', adminRevision: 2 }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  const FakeTask = { fromJSON: (o) => ({ ...o, toJSON: () => ({ ...o }) }) };
  const myTasks = [FakeTask.fromJSON({ id: 'draft-only', title: 'Unsaved work', subject: '' })];
  stateObj.verifiedDeletedIds = ['perm-del'];

  const failed = await store.replaceDraft(
    { tasks: [{ id: 'perm-del', title: 'Old deleted' }], announcements: [] },
    { myTasks, Task: FakeTask },
  );
  assert.equal(failed.ok, false);
  assert.deepEqual(myTasks.map((t) => t.id), ['draft-only'], 'failed archive leaves draft intact');

  failArchive = false;
  const ok = await store.replaceDraft(
    { tasks: [{ id: 'perm-del', title: 'Old deleted', closedAt: 99, changedAt: 55 }], announcements: [] },
    { myTasks, Task: FakeTask },
  );
  assert.equal(ok.ok, true);
  assert.deepEqual(archived, ['draft-only']);
  assert.equal(ok.recovered.length, 1);
  assert.notEqual(myTasks[0].id, 'perm-del');
  assert.match(myTasks[0].title, /^\[Recovered copy\] Old deleted$/);
  assert.equal(myTasks[0].closedAt, undefined);
  assert.equal(myTasks[0].changedAt, undefined);
});

test('normalizeBoard rejects non-board values and filters invalid announcements', () => {
  assert.equal(normalizeBoard(null), null);
  assert.equal(normalizeBoard([]), null);
  assert.equal(normalizeBoard({ tasks: 'nope' }), null);
  const b = normalizeBoard({
    tasks: [{ id: '1' }, 'junk'],
    announcements: [{ text: 'Hi', createdAt: 100 }, { text: 'Bad', createdAt: NaN }],
  });
  assert.equal(b.tasks.length, 1);
  assert.equal(b.announcements.length, 1);
});

test('applyDeletionAuthority prunes activity when progress had 0 hits and isolates activity failures from progress authority', () => {
  const mem = new Map();
  const actMap = new Map([
    ['class_tasks_activity', JSON.stringify({
      v: 1,
      tasks: {
        gone: { s: 'CS', d: null, r: 0, e: [[2, 10]], lastSec: 10 },
        keep: { s: 'CS', d: null, r: 0, e: [[1, 20]], lastSec: 20 },
      },
    })],
  ]);
  const rt1 = createInsightsRuntimeState();
  const stateObj1 = { progress: { keep: { status: 'in_progress', movedAt: 5 } }, verifiedDeletedIds: ['gone'] };
  const store1 = createBoardStore({
    read: (k, fb) => (mem.has(k) ? mem.get(k) : fb),
    write: (k, v) => { mem.set(k, structuredClone(v)); return true; },
    stateObj: stateObj1,
    storage: {
      getItem: (k) => (actMap.has(k) ? actMap.get(k) : null),
      setItem: (k, v) => actMap.set(k, String(v)),
      removeItem: (k) => actMap.delete(k),
    },
    runtimeState: rt1,
  });

  const out1 = store1.applyDeletionAuthority();
  assert.equal(out1.ok, true);
  assert.deepEqual(out1.removed, []);
  assert.deepEqual(Object.keys(JSON.parse(actMap.get('class_tasks_activity')).tasks), ['keep']);

  // Dual failure in activity storage must never roll back KEYS.progress, and must retry cleanup on recovery
  const progMem = new Map();
  const rt2 = createInsightsRuntimeState();
  const actSeed = JSON.stringify({
    v: 1,
    tasks: {
      gone: { s: '', d: null, r: 0, e: [[2, 10]], lastSec: 10 },
      keep: { s: '', d: null, r: 0, e: [[1, 20]], lastSec: 20 },
    },
  });
  const dualMap = new Map([['class_tasks_activity', actSeed]]);
  let failActivityOps = true;
  const degradedReports = [];
  const stateObj2 = {
    progress: { gone: { status: 'done', movedAt: 10 }, keep: { status: 'in_progress', movedAt: 20 } },
    verifiedDeletedIds: ['gone'],
  };
  const store2 = createBoardStore({
    read: (k, fb) => (progMem.has(k) ? progMem.get(k) : fb),
    write: (k, v) => { progMem.set(k, structuredClone(v)); return true; },
    stateObj: stateObj2,
    storage: {
      getItem: (k) => {
        if (failActivityOps && k === 'class_tasks_activity') throw Object.assign(new Error('denied'), { name: 'SecurityError' });
        return dualMap.has(k) ? dualMap.get(k) : null;
      },
      setItem: (k, v) => {
        if (failActivityOps && k === 'class_tasks_activity') throw Object.assign(new Error('denied'), { name: 'SecurityError' });
        dualMap.set(k, String(v));
      },
      removeItem: (k) => {
        if (failActivityOps && k === 'class_tasks_activity') throw Object.assign(new Error('denied'), { name: 'SecurityError' });
        dualMap.delete(k);
      },
    },
    runtimeState: rt2,
  });

  const out2 = store2.applyDeletionAuthority({ onActivityDegraded: (info) => degradedReports.push(info) });
  assert.equal(out2.ok, true, 'progress deletion authority stays intact');
  assert.deepEqual(out2.removed, ['gone']);
  assert.deepEqual(Object.keys(stateObj2.progress), ['keep']);
  assert.deepEqual(Object.keys(progMem.get('class_tasks_progress')), ['keep']);
  assert.equal(degradedReports.length, 1);
  assert.equal(degradedReports[0].deleted, false);
  assert.equal(degradedReports[0].pendingCleanup, true);
  assert.equal(getInsightsStorageStatus({ runtimeState: rt2 }).activitySuspended, true);

  // Storage recovers -> next authority run retries queued cleanup cleanly
  failActivityOps = false;
  const out3 = store2.applyDeletionAuthority({ onActivityDegraded: (info) => degradedReports.push(info) });
  assert.equal(out3.ok, true);
  assert.deepEqual(Object.keys(JSON.parse(dualMap.get('class_tasks_activity')).tasks), ['keep']);
  assert.equal(getInsightsStorageStatus({ runtimeState: rt2 }).activitySuspended, false);
  assert.equal(getInsightsStorageStatus({ runtimeState: rt2 }).degraded, false);
  assert.equal(degradedReports.length, 1);
});
