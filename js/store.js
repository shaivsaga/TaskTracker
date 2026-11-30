import { state } from './state.js';
import { readJSON, writeJSON, KEYS, API } from './util.js';
import { validateSubjects, subjectFor, retiredSubject } from './subjects.js';
import { filterDeletedProgress, nextAuthority, prepareRecoveredDraft } from './recovery.js';
import { pruneDeletedActivity } from './insights-store.js';

export const newOperationId = () => (globalThis.crypto?.randomUUID
  ? globalThis.crypto.randomUUID().replace(/-/g, '')
  : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join(''));

export function allowlistSchedule(raw, { sort = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.slots)) return null;
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const slots = raw.slots
    .filter((x) => x && typeof x === 'object' && !Array.isArray(x))
    .map((x) => {
      const kind = x.kind || (typeof x.subject === 'string' && x.subject.trim() ? 'subject' : 'activity');
      const out = { day: x.day, start: x.start, end: x.end, kind };
      if (kind === 'subject') out.subject = x.subject;
      else out.label = str(x.label);
      return out;
    });
  if (sort) {
    slots.sort((a, b) => (a.day - b.day) || String(a.start).localeCompare(String(b.start)) || String(a.end).localeCompare(String(b.end)));
  }
  return {
    term: str(raw.term),
    sectionLabel: str(raw.sectionLabel),
    room: str(raw.room),
    slots,
  };
}

export function normalizeBoard(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.tasks)) return null;
  if (data.announcements != null && !Array.isArray(data.announcements)) return null;
  const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
  const out = {
    ...data,
    tasks: data.tasks.filter(isObj),
    announcements: (data.announcements || []).filter((a) => isObj(a) && typeof a.text === 'string' && Number.isFinite(a.createdAt)),
  };
  if (Object.hasOwn(out, 'schedule')) {
    if (isObj(out.schedule) && Array.isArray(out.schedule.slots)) {
      out.schedule = allowlistSchedule(out.schedule);
    } else {
      delete out.schedule;
    }
  }
  return out;
}

function subjectSnapshotFor(stateObj, code) {
  if (!code) return [];
  const def = subjectFor(stateObj.draftSubjects, code) || subjectFor(stateObj.catalog, code) || retiredSubject(code);
  return [{ code: def.code, name: def.name, color: def.color, active: def.active }];
}

export function createBoardStore({
  fetchFn = (...args) => globalThis.fetch(...args),
  read = readJSON,
  write = writeJSON,
  stateObj = state,
  keys = KEYS,
  api = API,
  makeId = newOperationId,
  storage = undefined,
  section = undefined,
  runtimeState = undefined,
  pruneActivity = pruneDeletedActivity,
} = {}) {
  let inflightAdmin = null;
  let fetchSequence = 0;
  let lastLegacyFetch = 0;

  function resolveActivityStorage() {
    if (storage !== undefined) {
      return {
        active: true,
        storage,
        errorName: storage ? null : 'SecurityError',
      };
    }
    try {
      if (typeof window !== 'undefined' && 'localStorage' in window) {
        const s = window.localStorage;
        return { active: true, storage: s, errorName: s ? null : 'SecurityError' };
      }
    } catch (e) {
      return { active: true, storage: null, errorName: e?.name || 'SecurityError' };
    }
    return { active: false, storage: null, errorName: null };
  }

  function installBoard(board) {
    stateObj.liveBoard = board;
    write(keys.cache, board);
  }

  function acceptAuthority(board) {
    const next = nextAuthority(
      { revision: stateObj.verifiedRevision, deletedIds: stateObj.verifiedDeletedIds },
      board,
    );
    if (!next) return false;
    stateObj.verifiedRevision = next.revision;
    stateObj.verifiedDeletedIds = next.deletedIds;
    installBoard(board);
    return true;
  }

  function applyDeletionAuthority({ onPersistError, onActivityDegraded } = {}) {
    const before = stateObj.progress;
    const filtered = filterDeletedProgress(before, stateObj.verifiedDeletedIds);
    let progressResult;
    if (!filtered.removed.length) {
      progressResult = { ok: true, removed: [] };
    } else {
      stateObj.progress = filtered.progress;
      if (!write(keys.progress, stateObj.progress)) {
        stateObj.progress = before;
        onPersistError?.();
        progressResult = { ok: false, removed: [] };
      } else {
        progressResult = { ok: true, removed: filtered.removed };
      }
    }

    const storageTarget = resolveActivityStorage();
    if (storageTarget.active || runtimeState) {
      const activityOut = pruneActivity(stateObj.verifiedDeletedIds, {
        storage: storageTarget.storage,
        section,
        runtimeState,
        errorName: storageTarget.errorName,
      });
      if (activityOut?.degraded) onActivityDegraded?.(activityOut);
    }

    return progressResult;
  }

  function adoptAuthoritativeBoard(data, opts) {
    const board = normalizeBoard(data);
    if (!board || !acceptAuthority(board)) return false;
    applyDeletionAuthority(opts);
    return true;
  }

  function mustRecoverAsNewId(id) {
    return stateObj.verifiedDeletedIds.includes(String(id));
  }

  async function fetchBoard({ fallbackToCache = true, onPersistError, onActivityDegraded } = {}) {
    const sequence = ++fetchSequence;
    let authoritative = false;
    let offline = false;
    try {
      const res = await fetchFn(api.current, { cache: 'no-cache', signal: AbortSignal.timeout(8000) });
      const missing = res.status === 404;
      if (!missing && !res.ok) throw new Error(String(res.status));
      const board = normalizeBoard(missing ? { tasks: [] } : await res.json());
      if (!board) throw new Error('Invalid board data');

      if (board.schemaVersion === 2 || Object.hasOwn(board, 'revision') || Object.hasOwn(board, 'deletedTasks')) {
        authoritative = acceptAuthority(board);
      } else if (stateObj.liveBoard?.revision === undefined && sequence > lastLegacyFetch
                 && (!missing || !stateObj.liveBoard)) {
        // Before the first versioned board, request order distinguishes legacy snapshots.
        lastLegacyFetch = sequence;
        installBoard(board);
      }
    } catch (e) {
      offline = true;
    }
    let board = stateObj.liveBoard ?? null;
    if (offline && !fallbackToCache) board = null;
    else if (!board && fallbackToCache) board = normalizeBoard(read(keys.cache, null));
    const cleaned = authoritative && applyDeletionAuthority({ onPersistError, onActivityDegraded }).ok;
    return { board, authoritative, offline, cleaned };
  }

  async function fetchAdminState({ force = false } = {}) {
    if (!force && inflightAdmin) return inflightAdmin;
    const req = (async () => {
      try {
        const res = await fetchFn(`${api.versions}?view=admin`, { cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) return { ok: false, status: res.status, data: null };
        if (typeof data.adminRevision === 'number') stateObj.adminRevision = data.adminRevision;
        return { ok: true, status: res.status, data };
      } catch (e) {
        return { ok: false, status: 0, data: null };
      } finally {
        if (inflightAdmin === req) inflightAdmin = null;
      }
    })();
    if (!force) inflightAdmin = req;
    return req;
  }

  async function adminPost(payload) {
    const res = await fetchFn(api.versions, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (typeof data?.adminRevision === 'number') stateObj.adminRevision = data.adminRevision;
    return { ok: res.ok, status: res.status, code: data && data.code, data };
  }

  async function adminAction(action, fields = {}) {
    const operationId = makeId();
    const send = (base) => adminPost({ action, operationId, baseAdminRevision: base, ...fields });
    let out = await send(stateObj.adminRevision);
    if (!out.ok && out.code === 'stale_admin_base') {
      await fetchAdminState({ force: true });
      out = await send(stateObj.adminRevision);
    }
    return out;
  }

  async function archiveTask(task) {
    const definition = task && typeof task.toJSON === 'function' ? task.toJSON() : task;
    try {
      const out = await adminAction('bin-archive', {
        task: definition,
        subjects: subjectSnapshotFor(stateObj, task && task.subject),
      });
      return out.ok ? { ok: true, binId: out.data && out.data.binId } : { ok: false, status: out.status, code: out.code };
    } catch (e) {
      return { ok: false, reason: 'offline' };
    }
  }

  async function replaceDraft(snap, hooks) {
    const {
      myTasks, Task, syncCatalog, applyProgress, saveTasks, renderAllTasks, renderAnnouncements, showToast,
      validateSchedule, renderScheduleEditor, renderScheduleView,
    } = hooks;
    const incoming = Array.isArray(snap && snap.tasks) ? snap.tasks : [];
    const keep = new Set(incoming.map((t) => String(t && t.id)));
    const publishedIds = new Set(stateObj.publishedTasks.map((t) => String(t.id)));
    const onlyHere = myTasks.filter((t) => !keep.has(String(t.id)) && !publishedIds.has(String(t.id)));

    for (const task of onlyHere) {
      const archived = await archiveTask(task);
      if (!archived || !archived.ok) {
        showToast?.('Could not save a draft-only task to the recycle bin, so the draft was left unchanged.');
        return { ok: false, reason: 'archive_failed', recovered: [] };
      }
    }

    const prepared = prepareRecoveredDraft(
      { tasks: incoming },
      stateObj.verifiedDeletedIds,
      makeId,
    );
    stateObj.draftBaseRevision = hooks.baseRevision ?? 0;
    myTasks.length = 0;
    prepared.content.tasks.forEach((o) => myTasks.push(Task.fromJSON(o)));
    if (prepared.recovered.length) {
      showToast?.(prepared.recovered.length === 1
        ? 'Restored one task as a new copy because the earlier task was permanently deleted.'
        : `Restored ${prepared.recovered.length} tasks as new copies because the earlier tasks were permanently deleted.`);
    }
    stateObj.announcements = snap && Array.isArray(snap.announcements)
      ? JSON.parse(JSON.stringify(snap.announcements))
      : [];
    if (snap && Array.isArray(snap.subjects) && snap.subjects.length) {
      const checked = validateSubjects(snap.subjects);
      if (!checked.error) {
        stateObj.draftSubjects = checked.subjects;
        syncCatalog?.(checked.subjects);
      }
    }
    if (snap && Object.hasOwn(snap, 'schedule')) {
      if (snap.schedule === null) {
        stateObj.draftSchedule = null;
        stateObj.hasDraftSchedule = true;
      } else if (typeof validateSchedule === 'function') {
        const checkedSched = validateSchedule(snap.schedule);
        if (!checkedSched.error) {
          stateObj.draftSchedule = checkedSched.schedule;
          stateObj.hasDraftSchedule = true;
        }
      } else {
        const sanitizedSched = allowlistSchedule(snap.schedule);
        if (sanitizedSched) {
          stateObj.draftSchedule = sanitizedSched;
          stateObj.hasDraftSchedule = true;
        }
      }
    }
    applyProgress?.(myTasks);
    const saved = saveTasks ? saveTasks() : true;
    renderAllTasks?.();
    renderAnnouncements?.();
    renderScheduleEditor?.();
    renderScheduleView?.();
    return { ok: true, saved, recovered: prepared.recovered };
  }

  return {
    acceptAuthority: data => acceptAuthority(normalizeBoard(data)),
    applyDeletionAuthority,
    adoptAuthoritativeBoard,
    mustRecoverAsNewId,
    fetchBoard,
    fetchAdminState,
    adminAction,
    archiveTask,
    replaceDraft,
  };
}

export const store = createBoardStore();
