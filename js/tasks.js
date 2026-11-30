import { state } from './state.js';
import { dom } from './dom.js';
import { readJSON, writeJSON, KEYS, STATUS_TO_COLUMN, COLUMN_TO_STATUS } from './util.js';
import * as motion from './motion.js';
import { classForColor, subjectDisplayName } from './subjects.js';
import { store, allowlistSchedule } from './store.js';

let Task = null;
let dayDiff = null;
let sortTasks = null;
let STATUS_LABELS = null;
let statusChangeMessage = null;
let sanitizeDoc = null;
let clampPopoverPosition = null;
let myTasks = null;
let isEditable = null;
let createSubjectTag = null;
let startNewTask = null;
let TTFiles = null;
let openDuePicker = null;
let calendar = null;
let publish = null;
let insightsUi = null;
let validateSchedule = null;

let changedIds = new Set();
let confirmOverlayEl = null;
let dialogReturn = null;
let dialogCloseBtn = null;
let draggedCard = null;
let docTimer = null;
let toastTimer = null;
let saveTimer = null;
let statusPopoverTask = null;
let statusPopoverIndex = 0;
let lastMineSig = '';

const findTask = (id) => [...myTasks, ...state.publishedTasks].find((t) => t.id === id);

const isLiveControl = (el) => !!(el && el.isConnected && el.getClientRects().length && !el.closest('[hidden]'));

const phoneLayoutMql = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(max-width: 719px)')
  : null;

function activeTaskView(pageSelector) {
  if (phoneLayoutMql?.matches) return 'list';
  const page = document.querySelector(pageSelector);
  return page?.dataset.view === 'board' ? 'board' : 'list';
}

function captureTaskFocus() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const item = el.closest('[data-task-id]');
  if (!item) return null;
  const selector = el.matches('button.task-row-title') ? 'button.task-row-title'
    : el.matches('button.task-title-open') ? 'button.task-title-open'
    : el.matches('button.status-check') ? 'button.status-check'
    : el.matches('button.task-delete-btn') ? 'button.task-delete-btn'
    : el.matches('button.text-button') ? 'button.text-button'
    : null;
  return { taskId: item.dataset.taskId, selector };
}

function restoreTaskFocus(snap) {
  if (!snap) return;
  if (document.activeElement && document.activeElement !== document.body) return;
  const scope = `[data-task-id="${CSS.escape(String(snap.taskId))}"]`;
  if (snap.selector) {
    const exact = [...document.querySelectorAll(`${scope} ${snap.selector}`)].find(isLiveControl);
    if (exact) { exact.focus({ preventScroll: true }); return; }
  }
  focusTaskControl(snap.taskId);
}

if (phoneLayoutMql) {
  phoneLayoutMql.addEventListener('change', () => {
    if (dom.classListEl) renderAllTasks();
  });
}

function focusTaskControl(taskId) {
  const scope = `[data-task-id="${CSS.escape(String(taskId))}"]`;
  for (const sel of ['button.task-row-title', 'button.task-title-open', 'button.status-check']) {
    const el = [...document.querySelectorAll(`${scope} ${sel}`)].find(isLiveControl);
    if (el) { el.focus(); return el; }
  }
  return null;
}

function focusClassFilterFallback() {
  if (dom.dialogOverlay && !dom.dialogOverlay.hidden && !dom.dialogOverlay.classList.contains('is-closing')) return null;
  if (!state.classStatusFilter || !classListVisible()) return null;
  const select = document.querySelector('#class-status-filter');
  if (!isLiveControl(select)) return null;
  select.focus();
  return select;
}

function focusFallbackControl() {
  const filter = focusClassFilterFallback();
  if (filter) return filter;
  const nav = [...document.querySelectorAll('.nav-item[aria-current="page"], .nav-item.is-active')].find(isLiveControl);
  if (nav) { nav.focus(); return nav; }
  const first = [...document.querySelectorAll('button, a[href], input, textarea, select')]
    .find((el) => isLiveControl(el) && el.tabIndex >= 0 && !el.disabled);
  if (first) { first.focus(); return first; }
  return null;
}
export function applyProgress(list) {
  list.forEach((t) => { const p = state.progress[t.id]; t.status = p ? p.status : 'not_started'; t.movedAt = p ? p.movedAt : 0; });
}
export function setStatus(task, status) {
  const prevStatus = state.progress[task.id]?.status || 'not_started';
  motion.begin(task.id, prevStatus, status);
  state.progress[task.id] = { status, movedAt: Date.now() };
  if (status === 'done') navigator.vibrate?.(12);
  applyProgress(myTasks);
  applyProgress(state.publishedTasks);
  const saved = saveTasks();
  if (saved && prevStatus !== status) {
    try { insightsUi?.recordTransition?.(task, status); } catch (e) {}
  }
}
function ensureConfirmDialog() {
  if (confirmOverlayEl) return confirmOverlayEl;
  const overlay = document.createElement('div');
  overlay.className = 'task-dialog-overlay confirm-overlay';
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="task-dialog confirm-dialog" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message">
      <div class="dialog-header"><h2 class="dialog-heading" id="confirm-title"></h2></div>
      <div class="dialog-body"><p class="confirm-message" id="confirm-message"></p></div>
      <div class="dialog-footer">
        <button type="button" class="secondary-button" data-confirm="cancel">Cancel</button>
        <button type="button" class="primary-button" data-confirm="ok"></button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  confirmOverlayEl = overlay;
  return overlay;
}

export function confirmDialog({ title, message, okLabel, onConfirm, onCancel, openerHint, taskId, danger = false }) {
  const overlay = ensureConfirmDialog();
  if (!overlay.hidden) { onCancel?.(); return; }
  const okBtn = overlay.querySelector('[data-confirm="ok"]');
  const cancelBtn = overlay.querySelector('[data-confirm="cancel"]');
  const opener = document.activeElement;

  overlay.querySelector('#confirm-title').textContent = title;
  overlay.querySelector('#confirm-message').textContent = message;
  okBtn.textContent = okLabel;
  okBtn.className = danger ? 'danger-button is-solid' : 'primary-button';

  const close = (accept) => {
    overlay.removeEventListener('keydown', onKey, true);
    overlay.removeEventListener('click', onBackdrop);
    okBtn.onclick = null;
    cancelBtn.onclick = null;
    okBtn.className = 'primary-button';
    motion.hideOverlay(overlay);
    if (accept) onConfirm();
    else onCancel?.();

    if (isLiveControl(opener) && opener.tabIndex >= 0) opener.focus();
    else if (isLiveControl(openerHint)) openerHint.focus();
    else if (!taskId || !focusTaskControl(taskId)) focusFallbackControl();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close(false);
      return;
    }
    if (e.key !== 'Tab') return;
    e.stopImmediatePropagation();
    const active = document.activeElement;
    if (active !== cancelBtn && active !== okBtn) { e.preventDefault(); cancelBtn.focus(); }
    else if (e.shiftKey && active === cancelBtn) { e.preventDefault(); okBtn.focus(); }
    else if (!e.shiftKey && active === okBtn) { e.preventDefault(); cancelBtn.focus(); }
    else if (!e.shiftKey && active === cancelBtn) { e.preventDefault(); okBtn.focus(); }
    else if (e.shiftKey && active === okBtn) { e.preventDefault(); cancelBtn.focus(); }
  };
  const onBackdrop = (e) => { if (e.target === overlay) close(false); };

  okBtn.onclick = () => close(true);
  cancelBtn.onclick = () => close(false);
  overlay.addEventListener('click', onBackdrop);
  overlay.addEventListener('keydown', onKey, true);
  motion.openOverlay(overlay);
  cancelBtn.focus();
}

export function saveTasks() {
  const steps = [];
  const progressOk = writeJSON(KEYS.progress, state.progress);
  if (state.isAdmin) state.draftBaseRevision ??= 0;
  const draftOk = !state.isAdmin || writeJSON(KEYS.draft, {
    schemaVersion: 2,
    tasks: myTasks.map((t) => t.toJSON()),
    announcements: state.announcements,
    subjects: state.draftSubjects,
    ...(state.hasDraftSchedule ? { schedule: state.draftSchedule } : {}),
    baseRevision: state.draftBaseRevision,
  });
  if (!progressOk) steps.push('progress');
  if (!draftOk) steps.push('draft');
  if (steps.length) showToast(`Could not save this device's ${steps.join(' and ')}. Storage may be full.`);
  return progressOk && draftOk;
}
export function migrateLegacy(taskCtor = Task) {
  if (!KEYS.legacy) return;
  try {
    const raw = localStorage.getItem(KEYS.legacy);
    if (!raw || localStorage.getItem(KEYS.draft)) return;
    localStorage.setItem(KEYS.legacy + '_backup', raw);
    const old = JSON.parse(raw);
    old.forEach((o) => { if (o.status && o.status !== 'not_started') state.progress[o.id] = { status: o.status, movedAt: 0 }; });
    writeJSON(KEYS.progress, state.progress);
    writeJSON(KEYS.draft, {
      tasks: old.map((o) => taskCtor.fromJSON(o).toJSON()),
      announcements: readJSON('class_tasks_announcements', []),
    });
  } catch (e) { console.warn('Migration skipped:', e); }
}
export function loadTasks() {
  state.progress = readJSON(KEYS.progress, {});
  if (!state.isAdmin) return;
  migrateLegacy();
  const draft = readJSON(KEYS.draft, null);
  if (!draft) return;
  // Legacy drafts with no known base must go through conflict review on a versioned board.
  state.draftBaseRevision = Number.isSafeInteger(draft.baseRevision) && draft.baseRevision >= 0 ? draft.baseRevision : 0;
  myTasks.length = 0;
  (draft.tasks || []).forEach((o) => myTasks.push(Task.fromJSON(o)));
  state.announcements = Array.isArray(draft.announcements) ? draft.announcements : [];

  state.draftSubjects = Array.isArray(draft.subjects) ? draft.subjects : [];
  if (draft && Object.hasOwn(draft, 'schedule')) {
    if (draft.schedule && typeof draft.schedule === 'object' && !Array.isArray(draft.schedule)) {
      const checked = typeof validateSchedule === 'function' ? validateSchedule(draft.schedule) : null;
      state.draftSchedule = (checked && !checked.error && checked.schedule)
        ? checked.schedule
        : allowlistSchedule(draft.schedule);
    } else {
      state.draftSchedule = null;
    }
    state.hasDraftSchedule = true;
  } else {
    state.draftSchedule = null;
    state.hasDraftSchedule = false;
  }
  applyProgress(myTasks);
}

export function reloadProgressFromStorage() {
  const next = readJSON(KEYS.progress, {});
  state.progress = next && typeof next === 'object' && !Array.isArray(next) ? next : {};
  applyProgress(myTasks);
  applyProgress(state.publishedTasks);
  if (state.currentTask && dom.dialogOverlay && !dom.dialogOverlay.hidden && !dom.dialogOverlay.classList.contains('is-closing')) {
    const p = state.progress[state.currentTask.id];
    state.currentTask.status = p ? p.status : 'not_started';
    state.currentTask.movedAt = p ? p.movedAt : 0;
    updateDialogStatus(state.currentTask);
    updateDialogDue(state.currentTask);
  }
  renderAllTasks();
}

export function hasMeaningfulNotes(notes) {
  if (typeof notes !== 'string' || !notes) return false;
  if (/<img\b[^>]*\bsrc\s*=\s*["']?(?:data:image\/|uploads\/)/i.test(notes)) return true;
  if (/<a\b[^>]*\bhref\s*=/i.test(notes)) return true;
  const text = notes
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|\u00a0/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 0;
}

function createTaskIndicators(task) {
  const fileCount = Array.isArray(task.files) ? task.files.length : 0;
  const hasNotes = hasMeaningfulNotes(task.notes);
  if (!fileCount && !hasNotes) return null;
  const wrap = document.createElement('span');
  wrap.className = 'task-indicators';
  if (hasNotes) {
    const note = document.createElement('span');
    note.className = 'task-ind';
    note.title = 'Has notes';
    note.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-note"/></svg><span class="sr-only">Has notes</span>';
    wrap.appendChild(note);
  }
  if (fileCount > 0) {
    const files = document.createElement('span');
    files.className = 'task-ind';
    const text = `${fileCount} attached ${fileCount === 1 ? 'file' : 'files'}`;
    files.title = text;
    files.innerHTML = `<svg class="i" aria-hidden="true"><use href="#i-file"/></svg><span aria-hidden="true">${fileCount}</span><span class="sr-only">${text}</span>`;
    wrap.appendChild(files);
  }
  return wrap;
}

function createTaskCard(task, catalogList = state.catalog, opts = null) {
  const article = document.createElement('article');
  article.className = 'task-card';
  article.dataset.taskId = task.id;
  article.draggable = true;

  const header = document.createElement('div');
  header.className = 'task-card-header';

  const titleEl = document.createElement('h3');
  titleEl.className = 'task-card-title';

  const titleBtn = document.createElement('button');
  titleBtn.type = 'button';
  titleBtn.className = 'task-title-open';
  titleBtn.textContent = task.title;
  titleEl.appendChild(titleBtn);

  article.dataset.status = task.status;
  article.addEventListener('click', (e) => {
    if (e.target.closest('.task-delete-btn')) return;
    openTaskDialog(task, article.closest('.kanban-column'), false);
  });

  if (task.id === state.justChangedId) article.classList.add('is-entering');
  if (isEditable(task) && changedIds.has(task.id)) article.classList.add('is-changed');
  header.append(createStatusCheck(task), titleEl);

  const deleteBtn = document.createElement('button');
  deleteBtn.className = 'task-delete-btn';
  deleteBtn.type = 'button';
  deleteBtn.setAttribute('aria-label', 'Delete task');
  deleteBtn.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-trash-2"/></svg>';
  deleteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    deleteTask(task);
  });
  if (isEditable(task)) header.appendChild(deleteBtn);

  article.appendChild(header);

  const indicators = createTaskIndicators(task);
  const dueText = task.dueDate ? (task.status === 'done' ? task.getDueDateDisplay() : task.getDueLabel()) : '';
  if (task.subject || task.dueDate || indicators) {
    const footer = document.createElement('div');
    footer.className = 'task-card-footer';
    if (task.subject) footer.appendChild(createSubjectTag(task.subject, catalogList));
    if (indicators) footer.appendChild(indicators);
    if (task.dueDate) {
      const diff = dayDiff(task.getDeadline());
      const isDone = task.status === 'done';
      const overdueNow = task.isOverdue();
      const due = document.createElement('span');
      due.className = 'due-badge' + (overdueNow && !isDone ? ' overdue' : diff <= 3 && !isDone ? ' due-soon' : '');
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('class', 'i');
      icon.setAttribute('aria-hidden', 'true');
      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      use.setAttribute('href', '#i-' + (diff < 0 && !isDone ? 'alarm-clock' : 'calendar'));
      icon.appendChild(use);
      const label = document.createElement('span');
      label.textContent = dueText;
      if (!isDone) due.title = overdueNow ? `Overdue · ${task.getDueShort()}` : task.getDueShort();
      due.append(icon, label);
      footer.appendChild(due);
    }
    article.appendChild(footer);
  }

  article.addEventListener('dragstart', handleDragStart);
  article.addEventListener('dragend', handleDragEnd);

  return article;
}

async function deleteTask(task) {
  const index = myTasks.indexOf(task);
  if (index === -1) return false;
  const activePastRow = document.activeElement?.closest?.('#past-list .done-row');
  const pastRows = activePastRow ? [...document.querySelectorAll('#past-list .done-row')] : [];
  const pastIdx = activePastRow ? pastRows.indexOf(activePastRow) : -1;
  const nextPastId = pastIdx >= 0 ? (pastRows[pastIdx + 1]?.dataset.taskId || pastRows[pastIdx - 1]?.dataset.taskId || '') : '';
  const prevScrollY = window.scrollY;
  const archive = state.isAdmin && !state.previewing ? await store.archiveTask(task) : { ok: true };
  if (!archive.ok) {
    showToast('Could not save this task to the recycle bin. It was not deleted.');
    return false;
  }
  const before = myTasks.slice();
  myTasks.splice(index, 1);
  if (!saveTasks()) {
    myTasks.length = 0;
    myTasks.push(...before);
    renderAllTasks();
    showToast('Saved to the recycle bin, but this device would not save the change.');
    return false;
  }
  renderAllTasks();
  if (activePastRow) {
    const nextBtn = nextPastId && document.querySelector(`#past-list .done-row[data-task-id="${nextPastId}"] .text-button`);
    if (nextBtn) nextBtn.focus({ preventScroll: true });
    else focusFallbackControl();
    if (window.scrollY !== prevScrollY) window.scrollTo(0, prevScrollY);
  }
  showToast('Task moved to recycle bin.', 'Undo', () => undoDelete(task, index));
  return true;
}

function undoDelete(task, index) {
  if (store.mustRecoverAsNewId(String(task.id))) {
    showToast('That task was permanently deleted. Recover it as a new copy from the recycle bin.');
    return;
  }
  myTasks.splice(Math.min(index, myTasks.length), 0, task);
  if (!saveTasks()) {
    myTasks.splice(myTasks.indexOf(task), 1);
    renderAllTasks();
    showToast('Could not restore the task on this device.');
    return;
  }
  renderAllTasks();
}
function hideToast() {
  clearTimeout(toastTimer);
  dom.toastEl.hidden = true;
}
export function showToast(message, actionLabel, onAction) {
  dom.toastMessage.textContent = message;
  dom.toastAction.textContent = actionLabel || '';
  dom.toastAction.hidden = !actionLabel;
  dom.toastAction.onclick = () => { hideToast(); if (onAction) onAction(); };
  dom.toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, actionLabel ? 8000 : 5000);
  dom.actionFeedback.textContent = '';
  setTimeout(() => { dom.actionFeedback.textContent = message + (actionLabel ? `. ${actionLabel} available.` : ''); }, 60);
}
function flashSaved() {
  dom.saveState.textContent = 'Saved';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { dom.saveState.textContent = ''; }, 1600);
}
export function showSkeletons() {
  document.querySelectorAll('.column-content').forEach((content) => {
    content.classList.remove('is-empty');
    const msg = content.querySelector('.column-empty');
    if (msg) msg.hidden = true;
    for (let i = 0; i < 2; i++) {
      const s = document.createElement('div');
      s.className = 'skeleton skeleton-card';
      s.setAttribute('aria-hidden', 'true');
      content.appendChild(s);
    }
  });
  [dom.taskListEl, dom.classListEl].forEach((list) => {
    list.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const s = document.createElement('div');
      s.className = 'skeleton skeleton-row';
      s.setAttribute('aria-hidden', 'true');
      list.appendChild(s);
    }
  });
}

function classSubjectCodes(all) {
  return [...new Set(all.map((t) => t.subject).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}
function syncClassSubjectOptions(all, catalogList = state.catalog) {
  const select = document.querySelector('#class-subject-filter');
  if (!select) return;
  const codes = classSubjectCodes(all);
  const labels = codes.map((code) => subjectDisplayName(catalogList, code));
  const current = [...select.options].slice(1);
  if (current.length !== codes.length || current.some((o, i) => o.value !== codes[i] || o.textContent !== labels[i])) {
    select.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'Subject: All';
    select.appendChild(allOpt);
    codes.forEach((code, i) => {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = labels[i];
      select.appendChild(opt);
    });
  }
  if (state.classSubjectFilter && !codes.includes(state.classSubjectFilter)) state.classSubjectFilter = '';
  select.value = state.classSubjectFilter;
}
function classFiltersActive() {
  return !!(state.classSearchQuery.trim() || state.classSubjectFilter || state.classStatusFilter);
}
function matchesClassFilters(task) {
  return (!state.classSubjectFilter || task.subject === state.classSubjectFilter)
    && (!state.classStatusFilter || task.status === state.classStatusFilter);
}
function classListVisible() {
  const list = document.querySelector('#class-task-list');
  return !!list && list.getClientRects().length > 0;
}
function clearClassFilters() {
  state.classSearchQuery = '';
  state.classSubjectFilter = '';
  state.classStatusFilter = '';
  const search = document.querySelector('#class-task-search');
  const subject = document.querySelector('#class-subject-filter');
  const status = document.querySelector('#class-status-filter');
  if (search) search.value = '';
  if (subject) subject.value = '';
  if (status) status.value = '';
  renderClassTasks({ refreshInsights: false });
  if (search) search.focus();
}
const fallbackDayDiff = (d) => {
  const now = new Date();
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((a - b) / 86400000);
};
export function classUrgencyBucket(task, dayDiffFn) {
  if (task.status === 'done') return 3;
  if (!task.dueDate) return 2;
  if (task.isOverdue()) return 0;
  const fn = typeof dayDiffFn === 'function' ? dayDiffFn : (dayDiff || fallbackDayDiff);
  const diff = fn(task.getDeadline());
  if (diff >= 0 && diff <= 1) return 1;
  return 2;
}
export function orderClassTasks(list, sortTasksFn = sortTasks, dayDiffFn = dayDiff) {
  const sorted = typeof sortTasksFn === 'function' ? sortTasksFn(list) : list.slice();
  return sorted.slice().sort((a, b) => classUrgencyBucket(a, dayDiffFn) - classUrgencyBucket(b, dayDiffFn));
}
const CLASS_BUCKET_LABELS = ['Overdue this week', 'Due today & tomorrow', 'Upcoming', 'Done'];
function bucketed(list, bucketOf, labelOf, rowOf) {
  const keys = new Set(list.map(bucketOf));
  const nodes = [];
  let last;
  for (const item of list) {
    const k = bucketOf(item);
    if (keys.size > 1 && k !== last) {
      const h = document.createElement('div');
      h.className = 'list-bucket';
      h.setAttribute('role', 'presentation');
      h.textContent = labelOf(k);
      nodes.push(h);
      last = k;
    }
    nodes.push(rowOf(item));
  }
  return nodes;
}
function createRowDate(text, iconName) {
  const due = document.createElement('span');
  due.className = 'task-row-due';
  if (iconName) {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('class', 'i');
    icon.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${iconName}`);
    icon.appendChild(use);
    due.append(icon);
  }
  const label = document.createElement('span');
  label.textContent = text;
  due.append(label);
  return due;
}
export function renderClassTasks({ refreshInsights = true } = {}) {
  const focusSnap = captureTaskFocus();
  if (refreshInsights) {
    try { insightsUi?.refresh?.(); } catch (e) {}
  }
  const board = document.querySelector('#class-board');
  const view = activeTaskView('#page-class-tasks');
  const all = classTasksSource().filter((t) => !t.isPast());
  const liveCat = activeClassCatalog();
  const q = state.classSearchQuery.trim().toLowerCase();
  syncClassSubjectOptions(all, liveCat);
  document.querySelector('#class-status-filter').value = state.classStatusFilter;
  const searched = orderClassTasks(q ? all.filter((t) => matchesClassSearch(t, q, liveCat)) : all);

  if (view === 'board') {
    board.querySelectorAll('.column-content').forEach((c) => {
      c.querySelectorAll('.task-card, .skeleton').forEach((n) => n.remove());
    });
    const boardTasks = state.classSubjectFilter ? searched.filter((t) => t.subject === state.classSubjectFilter) : searched;
    boardTasks.forEach((task) => {
      const col = board.querySelector(`.kanban-column[data-status="${STATUS_TO_COLUMN[task.status] || 'todo'}"] .column-content`);
      if (col) col.appendChild(createTaskCard(task, liveCat));
    });
    board.querySelectorAll('.kanban-column').forEach(updateColumn);
    if (dom.classListEl.childNodes.length) dom.classListEl.replaceChildren();
  } else {
    if (board.querySelector('.task-card, .skeleton')) {
      board.querySelectorAll('.column-content').forEach((c) => {
        c.querySelectorAll('.task-card, .skeleton').forEach((n) => n.remove());
      });
      board.querySelectorAll('.kanban-column').forEach(updateColumn);
    }
    const visible = searched.filter(matchesClassFilters);
    dom.classListEl.replaceChildren(...bucketed(visible, (t) => classUrgencyBucket(t), (b) => CLASS_BUCKET_LABELS[b] || '', (t) => createTaskRow(t, liveCat)));
    if (!visible.length) {
      const none = document.createElement('p');
      none.className = 'list-empty';
      if (all.length && classFiltersActive()) {
        none.append('No tasks match these filters. ');
        const clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'text-button';
        clear.textContent = 'Clear filters';
        clear.addEventListener('click', clearClassFilters);
        none.appendChild(clear);
      } else {
        none.textContent = 'No tasks yet.';
      }
      dom.classListEl.appendChild(none);
    }
  }
  restoreTaskFocus(focusSnap);
}

export const classTasksSource = () => (state.previewing ? myTasks : state.publishedTasks);
export const pastTasksSource = () => ((state.previewing || state.isAdmin) ? myTasks : state.publishedTasks);
export const recordSource = () => classTasksSource();
export const activeClassCatalog = () => (state.isAdmin && !state.previewing && Array.isArray(state.publishedCatalog) && state.publishedCatalog.length
  ? state.publishedCatalog
  : state.catalog);
export const activePastCatalog = () => (state.isAdmin && !state.previewing ? state.catalog : activeClassCatalog());

function renderPastPage() {
  const host = document.querySelector('#past-list');
  if (!host) return;
  const draftBanner = document.querySelector('#past-draft-banner');
  if (draftBanner) draftBanner.hidden = !(state.isAdmin && !state.previewing);
  host.replaceChildren();

  const dueAt = (t) => { const d = t.getDueTimestamp(); return d ? d.getTime() : -Infinity; };
  const past = pastTasksSource().filter((t) => t.isPast())
    .sort((a, b) => (dueAt(b) - dueAt(a)) || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
  if (!past.length) {
    const none = document.createElement('p');
    none.className = 'list-empty';
    none.textContent = 'Nothing here yet. Tasks land here once they are closed or a week past their due date.';
    host.appendChild(none);
    return;
  }
  const canEdit = state.isAdmin && !state.previewing;

  const mkBtn = (label, fn, isDanger = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = isDanger ? 'text-button is-danger' : 'text-button';
    b.textContent = label;
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    return b;
  };
  const pastBucket = (t) => {
    const d = t.getDeadline();
    return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : 'undated';
  };
  const pastLabel = (key) => {
    if (key === 'undated') return 'No due date';
    const [y, m] = key.split('-').map(Number);
    return FMT_PAST_MONTH.format(new Date(y, m - 1, 1));
  };
  const createPastRow = (task) => {
    const row = document.createElement('div');
    row.className = 'task-row done-row past-row';
    row.dataset.taskId = task.id;
    row.setAttribute('role', 'listitem');
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'task-row-title';
    title.textContent = task.title;
    const tag = createRowDate(task.dueDate ? task.getRangeLabel() : 'No due date', task.dueDate ? 'calendar' : '');
    const actions = document.createElement('span');
    actions.className = 'row-actions';
    actions.hidden = !canEdit;
    if (canEdit) {
      actions.appendChild(mkBtn('Restore', () => {
        task.closedAt = 0;
        saveTasks();
        renderAllTasks();
        if (task.isExpired()) {
          openTaskDialog(task);
          showToast('Pick a new due date to bring this task back.');
        } else {
          showToast('Task restored');
        }
      }));
      actions.appendChild(mkBtn('Delete', () => deleteTask(task), true));
    }
    row.addEventListener('click', () => openTaskDialog(task));
    const pastCat = activePastCatalog();
    row.append(title, task.subject ? createSubjectTag(task.subject, pastCat) : document.createElement('span'), tag, actions);
    return row;
  };
  host.replaceChildren(...bucketed(past, pastBucket, pastLabel, createPastRow));
}

function doneMessage() {
  const open = recordSource().filter((x) => !x.isPast());
  return open.length && open.every((x) => x.status === 'done') ? 'All caught up' : statusChangeMessage('done');
}
function restoreProgress(taskId, prev) {

  if (store.mustRecoverAsNewId(String(taskId))) {
    showToast('That task was permanently deleted. Its progress cannot be restored.');
    renderAllTasks();
    return;
  }

  motion.cancel(taskId);
  motion.begin(taskId, state.progress[taskId]?.status || 'not_started', prev ? prev.status : 'not_started');
  if (prev) state.progress[taskId] = prev; else delete state.progress[taskId];
  applyProgress(myTasks);
  applyProgress(state.publishedTasks);
  saveTasks();

  if (state.currentTask && state.currentTask.id === taskId) {
    const p = state.progress[taskId];
    state.currentTask.status = p ? p.status : 'not_started';
    state.currentTask.movedAt = p ? p.movedAt : 0;
    updateDialogStatus(state.currentTask);
    updateDialogDue(state.currentTask);
  }
  renderAllTasks();
  if (state.currentTask && state.currentTask.id === taskId && dom.dialogOverlay && !dom.dialogOverlay.hidden && !dom.dialogOverlay.classList.contains('is-closing')) {
    dom.dialogStatusBtn.focus();
  } else if (!focusTaskControl(taskId)) {
    focusFallbackControl();
  }
}

export function armInlineConfirm(btn, label, confirmLabel, onConfirm) {
  let timer = null;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!btn.dataset.armed) {
      btn.dataset.armed = '1';
      btn.textContent = 'Confirm?';
      btn.setAttribute('aria-label', confirmLabel);
      timer = setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; btn.removeAttribute('aria-label'); }, 4000);
      return;
    }
    clearTimeout(timer);
    delete btn.dataset.armed;
    btn.textContent = label;
    btn.removeAttribute('aria-label');
    onConfirm();
  });
}

function renderDonePage() {
  const host = document.querySelector('#done-list');
  const done = sortTasks(recordSource().filter((t) => t.status === 'done'));
  host.replaceChildren();
  if (!done.length) {
    const none = document.createElement('p');
    none.className = 'list-empty';
    none.textContent = 'No completed tasks yet. Mark a task done and it appears here.';
    host.appendChild(none);
    return;
  }
  const DONE_BUCKET_LABELS = { today: 'Today', yesterday: 'Yesterday', earlier: 'Earlier' };
  const doneBucket = (t) => {
    if (!t.movedAt) return 'earlier';
    const diff = dayDiff(new Date(t.movedAt));
    return diff === 0 ? 'today' : diff === -1 ? 'yesterday' : 'earlier';
  };
  const createDoneRow = (task) => {
    const row = document.createElement('div');
    row.className = 'task-row done-row' + (task.movedAt && Date.now() - task.movedAt < 8000 ? ' is-landed' : '');
    row.dataset.taskId = task.id;
    row.setAttribute('role', 'listitem');

    const dot = document.createElement('span');
    dot.className = 'status-check is-done is-static';
    dot.setAttribute('aria-hidden', 'true');
    dot.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-check"/></svg>';
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'task-row-title is-done';
    title.textContent = task.title;
    const when = createRowDate(task.dueDate ? task.getRangeLabel() : '', task.dueDate ? 'calendar' : '');
    const actions = document.createElement('span');
    actions.className = 'row-actions';
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'text-button';
    undo.textContent = 'Mark not done';
    undo.addEventListener('click', (e) => {
      e.stopPropagation();
      const prev = state.progress[task.id] ? { ...state.progress[task.id] } : null;
      const prevScrollY = window.scrollY;
      const rows = [...document.querySelectorAll('#done-list .done-row')];
      const idx = rows.indexOf(row);
      const nextId = rows[idx + 1]?.dataset.taskId || rows[idx - 1]?.dataset.taskId || '';
      setStatus(task, 'not_started');
      renderAllTasks();
      const nextCtrl = nextId && document.querySelector(`#done-list .done-row[data-task-id="${nextId}"] .text-button`);
      if (nextCtrl) nextCtrl.focus({ preventScroll: true });
      else if (!focusTaskControl(task.id)) focusFallbackControl();
      if (window.scrollY !== prevScrollY) window.scrollTo(0, prevScrollY);
      showToast(statusChangeMessage('not_started'), 'Undo', () => restoreProgress(task.id, prev));
    });
    actions.appendChild(undo);
    row.addEventListener('click', () => openTaskDialog(task));
    const liveCat = activeClassCatalog();
    row.append(dot, title, task.subject ? createSubjectTag(task.subject, liveCat) : document.createElement('span'), when, actions);
    return row;
  };
  host.replaceChildren(...bucketed(done, doneBucket, (k) => DONE_BUCKET_LABELS[k] || '', createDoneRow));
}

function subjectCodesMatching(q, catalogList = state.catalog) {
  const out = new Set();
  for (const s of Array.isArray(catalogList) ? catalogList : []) {
    const name = String(s && s.name || '').toLowerCase();
    const code = String(s && s.code || '').toLowerCase();
    if (code.includes(q) || name.includes(q)) out.add(s.code);
  }
  return out;
}

const ADMIN_BUCKET_LABELS = ['Overdue', 'Due soon', 'Later', 'No due date'];
function draftUrgencyBucket(task) {
  if (task.status !== 'done' && task.isOverdue()) return 0;
  if (task.status !== 'done' && task.dueDate && dayDiff(task.getDeadline()) <= 3) return 1;
  if (task.dueDate) return 2;
  return 3;
}
function orderDraftTasks(list) {
  return sortTasks(list).slice().sort((a, b) => draftUrgencyBucket(a) - draftUrgencyBucket(b));
}
function syncAdminSubjectOptions(all) {
  const select = document.querySelector('#admin-subject-filter');
  if (!select) return;
  const codes = classSubjectCodes(all);
  const labels = codes.map((code) => subjectDisplayName(state.catalog, code));
  const current = [...select.options].slice(1);
  if (current.length !== codes.length || current.some((o, i) => o.value !== codes[i] || o.textContent !== labels[i])) {
    select.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'Subject: All';
    select.appendChild(allOpt);
    codes.forEach((code, i) => {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = labels[i];
      select.appendChild(opt);
    });
  }
  if (state.adminSubjectFilter && !codes.includes(state.adminSubjectFilter)) state.adminSubjectFilter = '';
  select.value = state.adminSubjectFilter;
}
function clearAdminFilters() {
  state.searchQuery = '';
  state.adminSubjectFilter = '';
  const search = document.querySelector('#task-search');
  const subject = document.querySelector('#admin-subject-filter');
  if (search) search.value = '';
  if (subject) subject.value = '';
  renderAllTasks();
  if (search) search.focus();
}

function getVisibleTasks() {
  const q = state.searchQuery.trim().toLowerCase();
  const active = myTasks.filter((t) => !t.isPast());
  const bySubject = state.adminSubjectFilter
    ? active.filter((t) => t.subject === state.adminSubjectFilter)
    : active;
  return sortTasks(q
    ? bySubject.filter((t) => {
      const named = subjectCodesMatching(q, state.catalog);
      return t.title.toLowerCase().includes(q) || t.subject.toLowerCase().includes(q) || named.has(t.subject);
    })
    : bySubject);
}
const FMT_PAST_MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });
const FMT_MINE_DATE = new Intl.DateTimeFormat([], { weekday: 'short', month: 'short', day: 'numeric' });
const FMT_MINE_TIME = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });

function formatMineWhen(task, d, dayDiffFn) {
  const n = dayDiffFn(d);
  const label = n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : FMT_MINE_DATE.format(d);
  return task.dueTime ? `${label}, ${FMT_MINE_TIME.format(d)}` : label;
}

export function summarizeMine(allTasks, nowMs = Date.now(), dayDiffFn = dayDiff) {
  const tasks = Array.isArray(allTasks) ? allTasks : [];
  const diffFn = dayDiffFn || ((d) => {
    const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
    return Math.round((start(d) - start(new Date(nowMs))) / 86400000);
  });
  const unfinished = tasks.filter((t) => t.status !== 'done' && !t.isClosed());
  const open = [];
  let olderOverdue = 0;
  for (const t of unfinished) {
    if (t.isExpired(nowMs)) olderOverdue++;
    else open.push({ t, d: t.getDueTimestamp() });
  }
  const datedEntries = open.filter((x) => x.d).sort((a, b) => a.d - b.d);
  const overdueEntries = datedEntries.filter((x) => x.d.getTime() < nowMs);
  const upcomingEntries = datedEntries.filter((x) => x.d.getTime() >= nowMs);
  const labelText = open.length ? 'left for you' : "left. You're caught up.";
  let nextText = '';
  if (!open.length) {
    nextText = 'Nothing due right now. Older tasks are in Past.';
  } else if (!datedEntries.length) {
    nextText = 'No due dates on what is left.';
  } else if (overdueEntries.length && upcomingEntries.length) {
    const nextUp = upcomingEntries[0];
    nextText = `${overdueEntries.length} overdue · Next: ${nextUp.t.title} · ${formatMineWhen(nextUp.t, nextUp.d, diffFn)}`;
  } else if (overdueEntries.length) {
    const firstOverdue = overdueEntries[0];
    nextText = overdueEntries.length === 1
      ? `1 overdue · ${firstOverdue.t.title} was due ${formatMineWhen(firstOverdue.t, firstOverdue.d, diffFn)}`
      : `${overdueEntries.length} overdue · Earliest: ${firstOverdue.t.title} (${formatMineWhen(firstOverdue.t, firstOverdue.d, diffFn)})`;
  } else {
    const nextUp = upcomingEntries[0];
    nextText = `Next: ${nextUp.t.title} · ${formatMineWhen(nextUp.t, nextUp.d, diffFn)}`;
  }
  return { hidden: !tasks.length, clear: !open.length, count: open.length, overdueCount: overdueEntries.length, olderOverdue, labelText, nextText };
}
function renderMine(all) {
  const mineEl = document.querySelector('#mine');
  if (!mineEl) return;
  const s = summarizeMine(all);
  const sig = `${state.previewing ? 1 : 0}|${s.hidden ? 1 : 0}|${s.count}|${s.labelText}|${s.nextText}`;
  if (sig === lastMineSig) return;
  lastMineSig = sig;
  mineEl.hidden = s.hidden;
  mineEl.classList.toggle('is-clear', s.clear);
  document.querySelector('#mine-n').textContent = String(s.count);
  document.querySelector('#mine-l').textContent = s.labelText;
  document.querySelector('#mine-next').textContent = s.nextText;
}
function updateOverview() {
  const active = myTasks.filter((t) => !t.isPast());
  const open = active.filter((t) => t.status !== 'done');
  const dueToday = open.filter((t) => t.dueDate && dayDiff(t.getDeadline()) === 0).length;
  const overdue = open.filter((t) => t.dueDate && t.isOverdue()).length;
  document.querySelector('#sum-open').textContent = `${active.length} active`;
  const sumToday = document.querySelector('#sum-today');
  sumToday.textContent = `${dueToday} due today`;
  sumToday.hidden = dueToday === 0;
  const sumOverdue = document.querySelector('#sum-overdue');
  sumOverdue.textContent = `${overdue} overdue`;
  sumOverdue.hidden = overdue === 0;

  const classAll = classTasksSource() || [];
  renderMine(classAll);
  const classTasks = classAll.filter((t) => !t.isPast());
  const classOpen = classTasks.filter((t) => t.status !== 'done');
  const classDueToday = classOpen.filter((t) => t.dueDate && dayDiff(t.getDeadline()) === 0).length;
  const classOverdue = classOpen.filter((t) => t.dueDate && t.isOverdue()).length;
  document.querySelector('#csum-open').textContent = `${classOpen.length} open`;
  const csumToday = document.querySelector('#csum-today');
  csumToday.textContent = `${classDueToday} due today`;
  csumToday.hidden = classDueToday === 0;
  const csumOverdue = document.querySelector('#csum-overdue');
  csumOverdue.textContent = `${classOverdue} overdue`;
  csumOverdue.hidden = classOverdue === 0;
  document.querySelector('#csum-done').textContent = `${classTasks.length - classOpen.length} of ${classTasks.length} done here`;

  document.querySelector('#class-summary').hidden = classTasks.length === 0;
  document.querySelector('#page-my-tasks').classList.toggle('is-blank', myTasks.length === 0);
}
const notesTextCache = new WeakMap();
function plainNotes(task) {
  const hit = notesTextCache.get(task);
  if (hit && hit.html === task.notes) return hit.text;
  const tpl = document.createElement('template');
  tpl.innerHTML = (task.notes || '').replace(/<(?:br|\/div|\/p|\/li)\b[^>]*>/gi, ' ');
  const text = (tpl.content.textContent || '').toLowerCase();
  notesTextCache.set(task, { html: task.notes, text });
  return text;
}
function matchesClassSearch(task, q, catalogList = activeClassCatalog()) {
  return task.title.toLowerCase().includes(q) || task.subject.toLowerCase().includes(q)
    || subjectCodesMatching(q, catalogList).has(task.subject) || plainNotes(task).includes(q);
}
function createTaskRow(task, catalogList = state.catalog, opts = null) {
  const row = document.createElement('div');
  row.className = 'task-row';
  row.dataset.taskId = task.id;
  row.setAttribute('role', 'listitem');

  const check = createStatusCheck(task);
  if (task.id === state.justChangedId) row.classList.add('is-entering');
  if (isEditable(task) && changedIds.has(task.id)) row.classList.add('is-changed');

  const title = document.createElement('button');
  title.type = 'button';
  title.className = 'task-row-title'
    + (task.title === 'New Task' ? ' is-ghost' : '')
    + (task.status === 'done' ? ' is-done' : '');
  title.textContent = task.title;

  const main = document.createElement('div');
  main.className = 'task-row-main';
  main.appendChild(title);
  const indicators = createTaskIndicators(task);
  if (indicators) main.appendChild(indicators);

  const overdue = task.dueDate && task.status !== 'done' && task.isOverdue();

  const soon = !!task.dueDate && task.status !== 'done' && !overdue && dayDiff(task.getDeadline()) <= 3;
  const dueText = task.dueDate ? (task.status === 'done' ? task.getDueDateDisplay() : task.getDueLabel()) : '';
  const due = createRowDate(
    dueText,
    task.dueDate ? (overdue ? 'alarm-clock' : 'calendar') : ''
  );
  if (overdue) due.classList.add('is-overdue');
  else if (soon) due.classList.add('is-due-soon');
  if (task.status !== 'done') due.title = overdue ? `Overdue · ${task.getDueShort()}` : task.getDueShort();

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'task-delete-btn';
  del.setAttribute('aria-label', 'Delete task');
  del.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-trash-2"/></svg>';
  del.addEventListener('click', (e) => { e.stopPropagation(); deleteTask(task); });

  row.append(check, main, task.subject ? createSubjectTag(task.subject, catalogList) : document.createElement('span'), due, isEditable(task) ? del : document.createElement('span'));
  row.addEventListener('click', () => openTaskDialog(task, null, false));
  return row;
}
function renderTaskList() {
  dom.taskListEl.innerHTML = '';
  const visible = getVisibleTasks();
  dom.taskListEl.replaceChildren(...bucketed(orderDraftTasks(visible), draftUrgencyBucket, (b) => ADMIN_BUCKET_LABELS[b] || '', (t) => createTaskRow(t, state.catalog)));
  if (visible.length === 0 && (state.searchQuery.trim() || state.adminSubjectFilter)) {
    const none = document.createElement('p');
    none.className = 'list-empty';
    none.append('No draft tasks match these filters. ');
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'text-button';
    clear.textContent = 'Clear filters';
    clear.addEventListener('click', clearAdminFilters);
    none.appendChild(clear);
    dom.taskListEl.appendChild(none);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'task-list-add';
  add.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-plus"/></svg><span>New task</span>';
  add.addEventListener('click', startNewTask);
  dom.taskListEl.appendChild(add);
}
export function renderAllTasks() {
  const focusSnap = captureTaskFocus();
  if (state.isAdmin) {
    const diff = publish.diffDraft();
    changedIds = diff.changed;
    publish.updateAdminBar(diff);
    syncAdminSubjectOptions(myTasks.filter((t) => !t.isPast()));
    const adminPage = document.querySelector('#page-my-tasks');
    if (adminPage && !adminPage.hidden) {
      const adminView = activeTaskView('#page-my-tasks');
      if (adminView === 'board') {
        document.querySelectorAll('#page-my-tasks .column-content').forEach((content) => {
          content.querySelectorAll('.task-card, .skeleton, .drop-placeholder').forEach((c) => c.remove());
        });
        getVisibleTasks().forEach((task) => {
          const content = document.querySelector(`#page-my-tasks .kanban-column[data-status="${STATUS_TO_COLUMN[task.status] || 'todo'}"] .column-content`);
          if (content) content.appendChild(createTaskCard(task, state.catalog));
        });
        document.querySelectorAll('#page-my-tasks .kanban-column').forEach(updateColumn);
        if (dom.taskListEl.childNodes.length) dom.taskListEl.replaceChildren();
      } else {
        if (adminPage.querySelector('.task-card, .skeleton, .drop-placeholder')) {
          document.querySelectorAll('#page-my-tasks .column-content').forEach((content) => {
            content.querySelectorAll('.task-card, .skeleton, .drop-placeholder').forEach((c) => c.remove());
          });
          document.querySelectorAll('#page-my-tasks .kanban-column').forEach(updateColumn);
        }
        renderTaskList();
      }
    }
  }
  const classPage = document.querySelector('#page-class-tasks');
  if (!classPage || !classPage.hidden) renderClassTasks();
  const donePage = document.querySelector('#page-done');
  if (!donePage || !donePage.hidden) renderDonePage();
  const pastPage = document.querySelector('#page-past');
  if (!pastPage || !pastPage.hidden) renderPastPage();
  const calPage = document.querySelector('#page-calendar');
  if (!calPage || !calPage.hidden) calendar.renderCalendar();
  updateOverview();
  state.justChangedId = null;
  motion.play();
  restoreTaskFocus(focusSnap);
}

function fitDialogTitle() {
  dom.dialogTitleInput.style.height = 'auto';
  dom.dialogTitleInput.style.height = dom.dialogTitleInput.scrollHeight + 'px';
}
function updateDialogDue(task) {
  const editable = isEditable(task);
  const empty = !task.dueDate;
  dom.dialogDateBtn.textContent = empty ? (editable ? 'Add due date' : 'No due date') : task.getDueShort();
  dom.dialogDueHint.textContent = task.status === 'done' ? '' : task.getDueHint();
  dom.dialogDueHint.classList.toggle('is-overdue', task.status !== 'done' && task.isOverdue());
  dom.dialogDateBtn.classList.toggle('empty-value', empty);
  dom.dialogDateBtn.setAttribute('aria-label', empty ? (editable ? 'Due: Add due date' : 'Due: No due date') : `Due: ${task.getDueShort()}`);
  dom.dialogDueClear.hidden = empty || !editable;
}
function updateDialogStatus(task) {
  const map = {
    not_started: { label: 'Not started', dot: 'dot-not-started', cls: 'is-not-started' },
    in_progress: { label: 'In progress', dot: 'dot-in-progress', cls: 'is-in-progress' },
    done: { label: 'Done', dot: 'dot-done', cls: 'is-done' },
  };
  const s = map[task.status] || map.not_started;
  dom.dialogStatusLabel.textContent = s.label;
  dom.dialogStatusDot.className = `status-dot ${s.dot}`;
  dom.dialogStatusBtn.className = `prop-value status-value ${s.cls}`;
  dom.dialogStatusBtn.setAttribute('aria-label', `Status: ${s.label}`);
}

const URL_RE = /https?:\/\/[^\s<>"']+/gi;
function unlinkify(root) {
  root.querySelectorAll('a').forEach((a) => a.replaceWith(document.createTextNode(a.textContent)));
  root.normalize();
}
export function linkify(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((node) => {
    const text = node.nodeValue;
    URL_RE.lastIndex = 0;
    let last = 0, m, frag = null;
    while ((m = URL_RE.exec(text))) {
      let url = m[0], prev;
      do {
        prev = url;
        url = url.replace(/[.,;:!?\]}]+$/, '');
        if (url.endsWith(')') && (url.match(/\)/g).length > (url.match(/\(/g) || []).length)) url = url.slice(0, -1);
      } while (url !== prev);
      try { const u = new URL(url); if (u.protocol !== 'http:' && u.protocol !== 'https:') continue; } catch (e) { continue; }
      if (!frag) frag = document.createDocumentFragment();
      frag.append(text.slice(last, m.index));
      const a = document.createElement('a');
      a.href = url;
      a.textContent = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      if (root.isContentEditable) a.title = 'Ctrl+click to open';
      frag.append(a);
      last = m.index + url.length;
    }
    if (frag) { frag.append(text.slice(last)); node.replaceWith(frag); }
  });
}
function refreshLinks(root) { unlinkify(root); linkify(root); }
function getCloseBtn() {
  if (dialogCloseBtn) return dialogCloseBtn;
  dialogCloseBtn = document.createElement('button');
  dialogCloseBtn.type = 'button';
  dialogCloseBtn.className = dom.dialogDelete.className;
  dialogCloseBtn.textContent = 'Close for class';
  dialogCloseBtn.addEventListener('click', () => {
    const task = state.currentTask;
    if (!task || !isEditable(task)) return;
    task.closedAt = Date.now();
    saveTasks();
    closeTaskDialog();
    renderAllTasks();
    showToast('Moved to Past tasks', 'Undo', () => { task.closedAt = 0; saveTasks(); renderAllTasks(); });
  });
  dom.dialogDelete.insertAdjacentElement('beforebegin', dialogCloseBtn);
  return dialogCloseBtn;
}
export function openTaskDialog(task) {
  dialogReturn = { el: document.activeElement, id: task.id };
  state.currentTask = task;
  const ro = !isEditable(task);
  dom.dialog.classList.toggle('is-readonly', ro);
  dom.dialog.setAttribute('aria-label', task.title && task.title !== 'New Task' ? task.title : 'Task details');
  dom.dialogTitleInput.readOnly = ro;
  dom.dialogTitleInput.setAttribute('tabindex', ro ? '-1' : '0');
  dom.dialogDoc.contentEditable = ro ? 'false' : 'true';
  if (ro) {
    dom.dialogDoc.removeAttribute('role');
    dom.dialogDoc.removeAttribute('aria-multiline');
  } else {
    dom.dialogDoc.setAttribute('role', 'textbox');
    dom.dialogDoc.setAttribute('aria-multiline', 'true');
  }
  dom.dialogDoc.dataset.placeholder = ro ? 'No notes for this task.' : 'Write notes, or drop images here';
  dom.dialogSubjectBtn.disabled = ro;
  dom.dialogDateBtn.disabled = ro;
  dom.dialogDelete.hidden = ro;
  dom.dialogDuplicate.hidden = ro;
  getCloseBtn().hidden = ro || task.isClosed();
  dom.dialogTitleInput.value = task.title === 'New Task' ? '' : task.title;
  updateDialogDue(task);
  updateDialogStatus(task);
  dom.dialogDoc.innerHTML = sanitizeDoc(task.notes || '');
  refreshLinks(dom.dialogDoc);
  updateDialogSubject(task);
  renderDialogFiles(task);
  const notesField = document.getElementById('dialog-notes-field');
  if (notesField) {
    const hasFiles = Array.isArray(task.files) && task.files.length > 0;
    notesField.hidden = ro && !hasMeaningfulNotes(task.notes) && hasFiles;
  }
  motion.openOverlay(dom.dialogOverlay);
  dom.dialogOverlay.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  fitDialogTitle();
  (ro ? dom.dialogStatusBtn : dom.dialogTitleInput).focus();
}
export function closeTaskDialog() {
  if (!state.currentTask) return;
  if (isEditable(state.currentTask)) {
    state.currentTask.title = dom.dialogTitleInput.value.trim() || 'New Task';
    state.currentTask.notes = sanitizeDoc(dom.dialogDoc.innerHTML);
    saveTasks();
  }
  state.currentTask = null;
  closeStatusPopover();
  motion.hideOverlay(dom.dialogOverlay);
  dom.dialogOverlay.setAttribute('aria-hidden', 'true');
  dom.dialogSubjectDropdown.hidden = true;
  dom.dialogSubjectBtn.setAttribute('aria-expanded', 'false');
  document.body.style.overflow = '';
  renderAllTasks();
  const back = dialogReturn;
  dialogReturn = null;
  if (back) {

    if (isLiveControl(back.el) && back.el.tabIndex >= 0) back.el.focus();
    else if (!focusTaskControl(back.id)) focusFallbackControl();
  }
}
function openDialogDuePicker(anchor, focus) {
  if (!state.currentTask) return;
  openDuePicker({
    anchor,
    focus,
    date: state.currentTask.dueDate || null,
    endDate: state.currentTask.endDate || null,
    time: state.currentTask.dueTime || null,
    onChange: ({ date, endDate, time }) => {
      if (!state.currentTask) return;
      state.currentTask.dueDate = date || undefined;
      state.currentTask.endDate = (date && endDate) ? endDate : undefined;
      state.currentTask.dueTime = date ? (time || undefined) : undefined;
      updateDialogDue(state.currentTask);
      autosave();
    },
    onDone: () => anchor?.focus?.(),
  });
}
function fileToDataUrl(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 800 / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => resolve(null);
      img.src = reader.result;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}
function insertDocImage(src) {
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  dom.dialogDoc.focus();
  const sel = getSelection();
  let range = sel.rangeCount && dom.dialogDoc.contains(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0) : null;
  if (!range) {
    range = document.createRange();
    range.selectNodeContents(dom.dialogDoc);
    range.collapse(false);
  }
  range.deleteContents();
  range.insertNode(img);
  if (!img.nextSibling) img.after(document.createElement('br'));
  range.setStartAfter(img);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}
async function insertDocImages(files) {
  for (const file of files) {
    let src = null;
    try {
      const { blob, name } = await TTFiles.prepare(file);
      const out = await TTFiles.upload(blob, name);
      src = TTFiles.urlFor(out.id);
    } catch (e) {
      src = await fileToDataUrl(file);
      if (!src) { showToast(e.message || 'Could not add that image'); continue; }
    }
    insertDocImage(src);
  }
  autosave();
}
const MAX_TASK_FILES = 10;

async function attachFiles(files) {
  const task = state.currentTask;
  if (!task || !isEditable(task)) return;
  let added = 0;
  let capHit = false;
  for (const file of files) {
    if (task.files.length >= MAX_TASK_FILES) {
      capHit = true;
      break;
    }
    try {
      showToast(`Uploading ${file.name || 'file'}…`);
      const { blob, name } = await TTFiles.prepare(file);
      const out = await TTFiles.upload(blob, name);
      task.files.push({ id: out.id, name: out.name, size: out.size });
      added++;
      saveTasks();
      if (state.currentTask === task) renderDialogFiles(task);
    } catch (e) {
      showToast(e.message === 'Failed to fetch' ? 'Cannot reach the server.' : e.message);
      return;
    }
  }
  if (added && capHit) {
    flashSaved();
    showToast(`${added === 1 ? '1 file' : `${added} files`} attached. A task can have up to ${MAX_TASK_FILES} files.`);
  } else if (capHit) {
    showToast(`A task can have up to ${MAX_TASK_FILES} files.`);
  } else if (added) {
    flashSaved();
    showToast(added === 1 ? 'File attached' : `${added} files attached`);
  }
}
function renderDialogFiles(task) {
  const editable = isEditable(task);
  const files = Array.isArray(task.files) ? task.files : [];
  const count = files.length;
  const atCap = count >= MAX_TASK_FILES;
  dom.dialogFilesField.hidden = !editable && !count;
  if (dom.dialogFilesLabel) {
    dom.dialogFilesLabel.textContent = count
      ? (editable ? `Files (${count} / ${MAX_TASK_FILES})` : `Files (${count})`)
      : 'Files';
  }
  dom.dialogAttachBtn.hidden = !editable;
  if (editable) {
    dom.dialogAttachBtn.disabled = atCap;
    dom.dialogAttachBtn.textContent = atCap ? `Max ${MAX_TASK_FILES} files` : 'Attach file';
  } else {
    dom.dialogAttachBtn.disabled = false;
  }
  dom.dialogFiles.replaceChildren();
  files.forEach((f) => {
    const li = document.createElement('li');
    li.className = 'file-item';
    const a = document.createElement('a');
    a.href = TTFiles.urlFor(f.id);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = f.name;
    if (/\.(pptx|docx)$/.test(f.id)) a.download = f.name;
    const size = document.createElement('span');
    size.className = 'file-size';
    size.textContent = TTFiles.formatSize(f.size);
    li.append(a, size);
    if (editable) {
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'text-button';
      rm.textContent = 'Remove';
      rm.setAttribute('aria-label', `Remove ${f.name}`);
      rm.addEventListener('click', () => {
        const index = task.files.indexOf(f);
        if (index === -1) return;
        task.files.splice(index, 1);
        saveTasks();
        renderDialogFiles(task);
        const remaining = [...dom.dialogFiles.querySelectorAll('button')];
        const nextFocus = remaining[Math.min(index, remaining.length - 1)] || dom.dialogAttachBtn;
        nextFocus?.focus?.();
        showToast('File removed', 'Undo', () => {
          task.files.splice(Math.min(index, task.files.length), 0, f);
          saveTasks();
          if (state.currentTask === task) renderDialogFiles(task);
        });
      });
      li.append(rm);
    }
    dom.dialogFiles.append(li);
  });
}
function rangeFromPoint(x, y) {
  if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
  const pos = document.caretPositionFromPoint?.(x, y);
  if (!pos) return null;
  const r = document.createRange();
  r.setStart(pos.offsetNode, pos.offset);
  r.collapse(true);
  return r;
}
function syncNoteTools() {
  dom.noteTools.forEach((b) => {
    let on = false;
    try { on = document.activeElement === dom.dialogDoc && document.queryCommandState(b.dataset.cmd); } catch (e) {}
    b.setAttribute('aria-pressed', String(on));
  });
}
export const dropHasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');

function autosave() {
  if (!state.currentTask || !isEditable(state.currentTask)) return;
  state.currentTask.notes = sanitizeDoc(dom.dialogDoc.innerHTML);
  saveTasks();
  flashSaved();
}

function updateColumn(columnEl) {
  const n = columnEl.querySelectorAll('.task-card').length;
  columnEl.querySelector('.column-count').textContent = `(${n})`;
  const contentEl = columnEl.querySelector('.column-content');
  const isEmpty = n === 0;
  contentEl.classList.toggle('is-empty', isEmpty);
  const emptyMsg = contentEl.querySelector('.column-empty');
  if (emptyMsg) {
    if (!emptyMsg.dataset.default) emptyMsg.dataset.default = emptyMsg.textContent;
    const filtered = columnEl.closest('#page-class-tasks')
      ? Boolean(state.classSearchQuery.trim() || state.classSubjectFilter)
      : columnEl.closest('#page-my-tasks')
        ? Boolean(state.searchQuery.trim() || state.adminSubjectFilter)
        : false;
    emptyMsg.textContent = filtered ? 'No tasks match these filters.' : emptyMsg.dataset.default;
    emptyMsg.hidden = !isEmpty;
  }
}

function handleDragStart(e) {
  draggedCard = e.target.closest('.task-card');
  if (!draggedCard) return;
  draggedCard.classList.add('is-dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', draggedCard.dataset.taskId);
}
function clearDropPlaceholder() {
  document.querySelectorAll('.drop-placeholder').forEach((p) => p.remove());
}
function handleDragEnd(e) {
  clearDropPlaceholder();
  if (draggedCard) {
    draggedCard.classList.remove('is-dragging');
    draggedCard = null;
  }
  document.querySelectorAll('.kanban-column').forEach(col => col.classList.remove('drag-over'));
}
function handleDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const columnEl = e.target.closest('.kanban-column');
  if (columnEl) {
    document.querySelectorAll('.kanban-column').forEach(col => col.classList.remove('drag-over'));
    columnEl.classList.add('drag-over');
    const content = columnEl.querySelector('.column-content');
    const sameColumn = draggedCard && draggedCard.dataset.status === COLUMN_TO_STATUS[columnEl.dataset.status];
    if (!sameColumn && !content.querySelector('.drop-placeholder')) {
      clearDropPlaceholder();
      const ph = document.createElement('div');
      ph.className = 'drop-placeholder';
      ph.textContent = 'Move here';
      ph.setAttribute('aria-hidden', 'true');
      content.prepend(ph);
    }
  }
}
function handleDrop(e) {
  e.preventDefault();
  const columnEl = e.target.closest('.kanban-column');
  if (!columnEl || !draggedCard) return;

  const taskId = draggedCard.dataset.taskId;
  const task = findTask(taskId);
  if (!task) return;

  const newStatus = COLUMN_TO_STATUS[columnEl.dataset.status];
  if (newStatus && newStatus !== task.status) {
    const prev = state.progress[task.id] ? { ...state.progress[task.id] } : null;
    const reopened = task.status === 'done' && newStatus !== 'done';
    setStatus(task, newStatus);
    renderAllTasks();
    if (reopened) {
      showToast(statusChangeMessage(newStatus), 'Undo', () => restoreProgress(task.id, prev));
    } else if (newStatus === 'done') {
      showToast(doneMessage(), 'Undo', () => restoreProgress(task.id, prev));
    }
  }

  document.querySelectorAll('.kanban-column').forEach(col => col.classList.remove('drag-over'));
}

export const SUBJECTS = {};
export const STATUS_ORDER = ['not_started', 'in_progress', 'done'];

export function syncSubjectMap(catalog) {
  for (const code of Object.keys(SUBJECTS)) delete SUBJECTS[code];
  for (const s of Array.isArray(catalog) ? catalog : []) {
    if (s && typeof s.code === 'string' && s.code !== '') SUBJECTS[s.code] = classForColor(s.color);
  }
}

let subjectDropdownIndex = 0;
function paintSubjectDropdown() {
  if (!dom.dialogSubjectDropdown) return;
  const cur = state.currentTask ? (state.currentTask.subject || '') : '';
  [...dom.dialogSubjectDropdown.children].forEach((opt, i) => {
    opt.classList.toggle('is-active', i === subjectDropdownIndex);
    opt.setAttribute('aria-selected', String(opt.dataset.subject === cur));
  });
}
function closeSubjectDropdown(refocus = false) {
  if (!dom.dialogSubjectDropdown) return;
  dom.dialogSubjectDropdown.hidden = true;
  if (dom.dialogSubjectBtn) dom.dialogSubjectBtn.setAttribute('aria-expanded', 'false');
  if (refocus && dom.dialogSubjectBtn && dom.dialogSubjectBtn.isConnected && !dom.dialogSubjectBtn.disabled) {
    dom.dialogSubjectBtn.focus();
  }
}
function openSubjectDropdown() {
  if (!dom.dialogSubjectDropdown || !dom.dialogSubjectBtn || dom.dialogSubjectBtn.disabled) return;
  closeStatusPopover();
  const opts = [...dom.dialogSubjectDropdown.children];
  if (!opts.length) return;
  const cur = state.currentTask ? (state.currentTask.subject || '') : '';
  const found = opts.findIndex((o) => o.dataset.subject === cur);
  subjectDropdownIndex = found >= 0 ? found : 0;
  paintSubjectDropdown();
  dom.dialogSubjectBtn.setAttribute('aria-expanded', 'true');
  dom.dialogSubjectDropdown.hidden = false;
  const r = dom.dialogSubjectBtn.getBoundingClientRect();
  const h = dom.dialogSubjectDropdown.offsetHeight;
  const w = dom.dialogSubjectDropdown.offsetWidth;
  const below = window.innerHeight - r.bottom - 8;
  const top = h > below && r.top > below ? Math.max(8, r.top - h - 4) : r.bottom + 4;
  dom.dialogSubjectDropdown.style.top = `${top}px`;
  dom.dialogSubjectDropdown.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  opts[subjectDropdownIndex].focus();
}
export function refreshSubjectChoices() {
  if (!dom.dialogSubjectDropdown) return;
  dom.dialogSubjectDropdown.replaceChildren();
  [''].concat(Object.keys(SUBJECTS)).forEach((code) => {
    const opt = document.createElement('button');
    opt.type = 'button';
    opt.className = 'status-option';
    opt.setAttribute('role', 'option');
    opt.dataset.subject = code;
    if (code) opt.appendChild(createSubjectTag(code)); else opt.textContent = 'None';
    opt.addEventListener('click', () => selectSubject(code, true));
    dom.dialogSubjectDropdown.appendChild(opt);
  });
  paintSubjectDropdown();
}
function ensureStatusPopover() {
  if (state.statusPopoverEl) return state.statusPopoverEl;
  const el = document.createElement('div');
  el.className = 'status-dropdown status-popover';
  el.setAttribute('role', 'listbox');
  el.setAttribute('aria-label', 'Status');
  el.hidden = true;
  STATUS_ORDER.forEach((status) => {
    const opt = document.createElement('button');
    opt.type = 'button';
    opt.className = 'status-option';
    opt.setAttribute('role', 'option');
    opt.dataset.status = status;
    opt.innerHTML = `<span class="status-dot dot-${status.replace(/_/g, '-')}"></span> ${STATUS_LABELS[status]}`;
    opt.addEventListener('click', () => {
      if (!statusPopoverTask) return;
      const picked = statusPopoverTask;
      const next = opt.dataset.status;
      const pickedFrom = statusPopoverAnchor;
      const prev = state.progress[picked.id] ? { ...state.progress[picked.id] } : null;
      const reopened = picked.status === 'done' && next !== 'done';
      const prevScrollY = window.scrollY;
      setStatus(picked, next);
      if (picked.id === state.currentTask?.id) { updateDialogStatus(picked); updateDialogDue(picked); flashSaved(); }
      closeStatusPopover();
      renderAllTasks();
      const hiddenByFilter = !!state.classStatusFilter && next !== state.classStatusFilter && classListVisible();
      focusStatusTrigger(picked, pickedFrom);
      if (window.scrollY !== prevScrollY) window.scrollTo(0, prevScrollY);
      if (hiddenByFilter) {
        showToast(`${statusChangeMessage(next)}. Hidden by the Status filter`, 'Undo', () => restoreProgress(picked.id, prev));
      } else if (reopened) {
        showToast(statusChangeMessage(next), 'Undo', () => restoreProgress(picked.id, prev));
      } else if (next === 'done') {
        showToast(doneMessage(), 'Undo', () => restoreProgress(picked.id, prev));
      }
    });
    el.appendChild(opt);
  });
  document.body.appendChild(el);
  state.statusPopoverEl = el;
  return el;
}

let statusPopoverAnchor = null;
function paintStatusPopover() {
  const task = statusPopoverTask;
  [...state.statusPopoverEl.children].forEach((opt, i) => {
    opt.classList.toggle('is-active', i === statusPopoverIndex);
    opt.setAttribute('aria-selected', String(!!task && opt.dataset.status === task.status));
  });
}

function focusStatusTrigger(task, anchor) {
  if (anchor && anchor.isConnected && anchor.getClientRects().length) { anchor.focus({ preventScroll: true }); return; }
  const next = [...document.querySelectorAll(`[data-task-id="${task.id}"] .status-check`)].find((el) => el.getClientRects().length);
  if (next) { next.focus({ preventScroll: true }); return; }
  if (state.classStatusFilter && classListVisible()) {
    const select = document.querySelector('#class-status-filter');
    if (select) select.focus({ preventScroll: true });
  }
}
function closeStatusPopover(refocus = false) {
  if (!state.statusPopoverEl) return;
  const anchor = statusPopoverAnchor;
  state.statusPopoverEl.hidden = true;
  statusPopoverTask = null;
  statusPopoverAnchor = null;
  if (anchor) anchor.setAttribute('aria-expanded', 'false');
  if (refocus && anchor && anchor.isConnected) anchor.focus();
}
function openStatusPopover(task, anchorEl) {
  const el = ensureStatusPopover();
  statusPopoverTask = task;
  statusPopoverIndex = STATUS_ORDER.indexOf(task.status);
  statusPopoverAnchor = anchorEl;
  anchorEl.setAttribute('aria-haspopup', 'listbox');
  anchorEl.setAttribute('aria-expanded', 'true');
  paintStatusPopover();
  const rect = anchorEl.getBoundingClientRect();
  el.hidden = false;
  const { top, left } = clampPopoverPosition(rect, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight);
  el.style.top = `${top}px`;
  el.style.left = `${left}px`;

  el.children[statusPopoverIndex].focus();
}
function createStatusCheck(task) {
  const check = document.createElement('button');
  check.type = 'button';
  check.className = `status-check is-${task.status.replace(/_/g, '-')}` + '';

  check.setAttribute('aria-label', `${task.title}: ${STATUS_LABELS[task.status] || task.status}. Change status`);
  check.setAttribute('aria-haspopup', 'listbox');
  check.setAttribute('aria-expanded', 'false');
  check.innerHTML = task.status === 'done' ? '<svg class="i" aria-hidden="true"><use href="#i-check"/></svg>'
    : task.status === 'in_progress' ? '<svg class="i" aria-hidden="true"><use href="#i-minus"/></svg>' : '';
  check.addEventListener('click', (e) => {
    e.stopPropagation();
    if (statusPopoverTask === task && state.statusPopoverEl && !state.statusPopoverEl.hidden) { closeStatusPopover(); return; }
    openStatusPopover(task, check);
  });
  return check;
}
function updateDialogSubject(task) {
  dom.dialogSubjectBtn.innerHTML = '';
  dom.dialogSubjectBtn.classList.toggle('empty-value', !task.subject);
  const cat = isEditable(task) ? state.catalog : activeClassCatalog();
  if (task.subject) dom.dialogSubjectBtn.appendChild(createSubjectTag(task.subject, cat));
  else dom.dialogSubjectBtn.textContent = isEditable(task) ? 'Add subject' : 'None';
  dom.dialogSubjectBtn.setAttribute('aria-label', task.subject
    ? `Subject: ${dom.dialogSubjectBtn.textContent.trim()}`
    : (isEditable(task) ? 'Subject: Add subject' : 'Subject: None'));
  closeSubjectDropdown(false);
  paintSubjectDropdown();
}
function selectSubject(code, refocus = false) {
  if (!state.currentTask) return;
  state.currentTask.subject = code;
  updateDialogSubject(state.currentTask);
  autosave();
  if (refocus && dom.dialogSubjectBtn && !dom.dialogSubjectBtn.disabled) dom.dialogSubjectBtn.focus();
}

export function init(deps) {
  Task = deps.Task;
  dayDiff = deps.dayDiff;
  sortTasks = deps.sortTasks;
  STATUS_LABELS = deps.STATUS_LABELS;
  statusChangeMessage = deps.statusChangeMessage;
  sanitizeDoc = deps.sanitizeDoc;
  clampPopoverPosition = deps.clampPopoverPosition;
  myTasks = deps.myTasks;
  isEditable = deps.isEditable;
  createSubjectTag = deps.createSubjectTag;
  startNewTask = deps.startNewTask;
  TTFiles = deps.TTFiles;
  openDuePicker = deps.openDuePicker;
  calendar = deps.calendar;
  publish = deps.publish;
  insightsUi = deps.insightsUi || null;
  validateSchedule = deps.validateSchedule || null;

dom.toastEl.addEventListener('focusin', () => clearTimeout(toastTimer));
dom.toastEl.addEventListener('focusout', () => { clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, 3000); });
dom.dialogFileInput.accept = TTFiles.ACCEPT;
dom.dialogAttachBtn.addEventListener('click', () => dom.dialogFileInput.click());
dom.dialogFileInput.addEventListener('change', () => {
  const picked = [...dom.dialogFileInput.files];
  dom.dialogFileInput.value = '';
  if (picked.length) attachFiles(picked);
});
dom.dialogTitleInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) e.preventDefault();
});
dom.dialogTitleInput.addEventListener('input', () => {
  const clean = dom.dialogTitleInput.value.replace(/[\r\n]+/g, ' ');
  if (clean !== dom.dialogTitleInput.value) dom.dialogTitleInput.value = clean;
  fitDialogTitle();
});
window.addEventListener('resize', () => { if (state.currentTask) fitDialogTitle(); });

dom.dialogClose.addEventListener('click', closeTaskDialog);
dom.dialogOverlay.addEventListener('click', (e) => { if (e.target === dom.dialogOverlay) closeTaskDialog(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !dom.dialogOverlay.hidden && !(state.statusPopoverEl && !state.statusPopoverEl.hidden) && dom.dialogSubjectDropdown.hidden) closeTaskDialog();
});
dom.dialogDateBtn.addEventListener('click', () => { closeSubjectDropdown(false); openDialogDuePicker(dom.dialogDateBtn, 'date'); });
dom.dialogDueClear.addEventListener('click', (e) => {
  e.stopPropagation();
  if (state.currentTask) {
    state.currentTask.dueDate = undefined;
    state.currentTask.endDate = undefined;
    state.currentTask.dueTime = undefined;
    updateDialogDue(state.currentTask);
    autosave();
  }
});
dom.dialogDoc.addEventListener('input', () => {
  if (/^(<div>)?<br>(<\/div>)?$/.test(dom.dialogDoc.innerHTML)) dom.dialogDoc.innerHTML = '';
  clearTimeout(docTimer);
  docTimer = setTimeout(autosave, 500);
});

dom.dialogDoc.addEventListener('paste', (e) => {
  e.preventDefault();
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    const docs = files.filter((f) => !f.type.startsWith('image/'));
    if (imgs.length) insertDocImages(imgs);
    if (docs.length) attachFiles(docs);
    return;
  }
  document.execCommand('insertText', false, e.clipboardData?.getData('text/plain') || '');
});

dom.dialogDoc.addEventListener('click', (e) => {
  const a = e.target instanceof Element ? e.target.closest('a') : null;
  if (!a || !dom.dialogDoc.contains(a) || !dom.dialogDoc.isContentEditable) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) window.open(a.href, '_blank', 'noopener,noreferrer');
});

dom.dialogDoc.addEventListener('focusout', () => { if (state.currentTask) refreshLinks(dom.dialogDoc); });

dom.dialogDoc.addEventListener('focus', () => document.execCommand('styleWithCSS', false, false));
dom.noteTools.forEach((b) => {
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', () => {
    if (!state.currentTask || !isEditable(state.currentTask)) return;
    dom.dialogDoc.focus();
    document.execCommand(b.dataset.cmd);
    autosave();
    syncNoteTools();
  });
});
document.addEventListener('selectionchange', () => { if (document.activeElement === dom.dialogDoc) syncNoteTools(); });
dom.dialog.addEventListener('dragover', (e) => {
  if (!dropHasFiles(e) || dom.dialog.classList.contains('is-readonly')) return;
  e.preventDefault();
  dom.dialog.classList.add('is-dropping');
});
dom.dialog.addEventListener('dragleave', (e) => {
  if (!dom.dialog.contains(e.relatedTarget)) dom.dialog.classList.remove('is-dropping');
});
dom.dialog.addEventListener('drop', (e) => {
  dom.dialog.classList.remove('is-dropping');
  const all = [...(e.dataTransfer?.files || [])];
  if (!all.length) return;
  e.preventDefault();
  if (dom.dialog.classList.contains('is-readonly')) return;
  const imgs = all.filter((f) => f.type.startsWith('image/'));
  const docs = all.filter((f) => !f.type.startsWith('image/'));
  if (imgs.length) {
    const range = rangeFromPoint(e.clientX, e.clientY);
    if (range && dom.dialogDoc.contains(range.startContainer)) {
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    insertDocImages(imgs);
  }
  if (docs.length) attachFiles(docs);
});
dom.dialogDelete.addEventListener('click', () => {
  if (!state.currentTask) return;
  const task = state.currentTask;
  closeStatusPopover();
  dom.dialogOverlay.setAttribute('aria-hidden', 'true');
  motion.hideOverlay(dom.dialogOverlay);
  document.body.style.overflow = '';
  const idx = myTasks.indexOf(task);
  if (idx !== -1) { deleteTask(task); focusFallbackControl(); } else closeTaskDialog();
  state.currentTask = null;
});
dom.dialogStatusBtn.addEventListener('click', () => { closeSubjectDropdown(false); if (state.currentTask) openStatusPopover(state.currentTask, dom.dialogStatusBtn); });

document.querySelectorAll('.kanban-column').forEach(columnEl => {
  columnEl.addEventListener('dragover', handleDragOver);
  columnEl.addEventListener('drop', handleDrop);
  columnEl.addEventListener('dragleave', (e) => {
    if (!columnEl.contains(e.relatedTarget)) {
      columnEl.classList.remove('drag-over');
      clearDropPlaceholder();
    }
  });
});
document.addEventListener('click', (e) => {
  if (state.statusPopoverEl && !state.statusPopoverEl.hidden && !state.statusPopoverEl.contains(e.target) && !e.target.closest('.status-check, .status-value')) {
    closeStatusPopover();
  }
});
document.addEventListener('keydown', (e) => {
  if (!state.statusPopoverEl || state.statusPopoverEl.hidden) return;
  if (e.key === 'Escape') { closeStatusPopover(true); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
    e.preventDefault();
    statusPopoverIndex = e.key === 'Home' ? 0
      : e.key === 'End' ? STATUS_ORDER.length - 1
      : (statusPopoverIndex + (e.key === 'ArrowDown' ? 1 : -1) + STATUS_ORDER.length) % STATUS_ORDER.length;
    paintStatusPopover();
    state.statusPopoverEl.children[statusPopoverIndex].focus();
  }

  if (e.key === 'Enter' && !state.statusPopoverEl.contains(document.activeElement)) { state.statusPopoverEl.children[statusPopoverIndex].click(); }
});
refreshSubjectChoices();

dom.dialogSubjectDropdown.classList.add('status-popover');
document.body.appendChild(dom.dialogSubjectDropdown);
dom.dialogSubjectBtn.addEventListener('click', () => {
  if (!dom.dialogSubjectDropdown.hidden) closeSubjectDropdown(true);
  else openSubjectDropdown();
});
dom.dialogSubjectBtn.addEventListener('keydown', (e) => {
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && dom.dialogSubjectDropdown.hidden) {
    e.preventDefault();
    e.stopPropagation();
    openSubjectDropdown();
  }
});
document.addEventListener('keydown', (e) => {
  if (!dom.dialogSubjectDropdown || dom.dialogSubjectDropdown.hidden) return;
  const opts = [...dom.dialogSubjectDropdown.children];
  if (!opts.length) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeSubjectDropdown(true);
    return;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    closeSubjectDropdown(false);
    const focusables = [...dom.dialogOverlay.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.closest('[hidden]') && el.getClientRects().length);
    const idx = focusables.indexOf(dom.dialogSubjectBtn);
    if (idx !== -1 && focusables.length) {
      focusables[(idx + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length].focus();
    } else {
      dom.dialogSubjectBtn.focus();
    }
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
    e.preventDefault();
    if (e.key === 'Home') subjectDropdownIndex = 0;
    else if (e.key === 'End') subjectDropdownIndex = opts.length - 1;
    else subjectDropdownIndex = (subjectDropdownIndex + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
    paintSubjectDropdown();
    opts[subjectDropdownIndex].focus();
    return;
  }
  if (e.key === 'Enter' && !dom.dialogSubjectDropdown.contains(document.activeElement)) {
    e.preventDefault();
    opts[subjectDropdownIndex].click();
  }
});
window.addEventListener('resize', () => {
  closeSubjectDropdown(false);
});
document.addEventListener('click', (e) => {
  if (!dom.dialogSubjectBtn.contains(e.target) && !dom.dialogSubjectDropdown.contains(e.target)) {
    closeSubjectDropdown(false);
  }
});
}
