import assert from 'node:assert/strict';

export async function checkDraftBase({ editor, peer, boot, click, waitUntil, fixture }) {
  const original = { baseRevision: 1, tasks: fixture.tasks, subjects: fixture.subjects, announcements: fixture.announcements };
  const local = "JSON.parse(localStorage.getItem('class_tasks_draft'))";
  const live = "JSON.parse(localStorage.getItem('class_tasks_published_cache'))";
  async function edit(page, title) {
    await click(page, '#task-list .task-row-title');
    assert.ok(await waitUntil(page, "!document.querySelector('#task-dialog-overlay').hidden"));
    await page.evaluate(`document.querySelector('#dialog-title-input').value = ${JSON.stringify(title)}`);
    await click(page, '#dialog-close');
    assert.ok(await waitUntil(page, `${local}.tasks.some(t => t.title === ${JSON.stringify(title)})`));
  }
  const admin = { admin: true, hash: 'my-tasks' };
  await boot(editor, 1280, { ...admin, storage: { class_tasks_draft: JSON.stringify(original) } });
  await boot(peer, 1280, admin);
  await click(peer, '#btn-discard');
  await click(peer, '#btn-discard');
  assert.ok(await waitUntil(peer, `${local}?.baseRevision === 1`), 'new editor adopted the published board');
  await edit(editor, 'Local changes');
  await edit(peer, 'Peer changes');
  await click(peer, '#btn-apply');
  await click(peer, '#publish-submit');
  assert.ok(await waitUntil(peer, `${live}?.revision === 2`), 'peer publish: ' + await peer.evaluate("document.querySelector('#publish-error').textContent"));

  await editor.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  assert.ok(await waitUntil(editor, `${live}?.revision === 2`), 'editor observed peer publish');
  await edit(editor, 'Local changes after refresh');
  assert.equal(await editor.evaluate(`${local}.baseRevision`), 1, 'saving after refresh must retain the original draft base');
  await editor.send('Page.reload');
  assert.ok(await waitUntil(editor, "document.querySelector('#task-list')?.textContent.includes('Local changes after refresh')"));
  await edit(editor, 'Local changes after reload');
  assert.equal(await editor.evaluate(`${local}.baseRevision`), 1, 'reloading must retain the original draft base');
  await click(editor, '#btn-apply');
  await click(editor, '#publish-submit');
  assert.ok(await waitUntil(editor, "!document.querySelector('#publish-conflict').hidden"), 'review required');
  await click(editor, '#publish-rebase');
  assert.ok(await waitUntil(editor, `${local}.baseRevision === 2`), 'explicit rebase persists the reviewed base');
  await click(editor, '#publish-submit');
  assert.ok(await waitUntil(editor, `${live}.revision === 3 && ${local}.baseRevision === 3`), 'matching publish advances the draft');

  const legacy = { tasks: fixture.tasks, announcements: [] };
  await boot(editor, 1280, { ...admin, storage: { class_tasks_draft: JSON.stringify(legacy) } });
  await edit(editor, 'Legacy draft');
  assert.equal(await editor.evaluate(`${local}.baseRevision`), 0, 'legacy draft keeps an unknown base');
  await click(editor, '#btn-discard');
  await click(editor, '#btn-discard');
  assert.ok(await waitUntil(editor, `${local}.baseRevision === 3`), 'discard adopts the displayed revision');
  await click(editor, '#toast-action');
  assert.ok(await waitUntil(editor, `${local}.baseRevision === 0 && ${local}.tasks[0].title === 'Legacy draft'`), 'undo restores the original base and content');

  // A successful receipt belongs to the draft that was sent. A later poll may already
  // have installed the peer's next revision by the time the publishing tab sees it.
  await click(editor, '#btn-discard');
  await click(editor, '#btn-discard');
  await edit(editor, 'Published first');
  await editor.evaluate(`(() => {
    const send = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      const response = await send(url, init);
      if (String(url).includes('api/publish.php') && response.ok) {
        await new Promise(resolve => { window.releaseReceipt = resolve; });
      }
      return response;
    };
  })()`);
  await click(editor, '#btn-apply');
  await click(editor, '#publish-submit');
  assert.ok(await waitUntil(editor, "typeof window.releaseReceipt === 'function'"));
  await boot(peer, 1280, admin);
  await click(peer, '#btn-discard');
  await click(peer, '#btn-discard');
  await edit(peer, 'Newest published title');
  await click(peer, '#btn-apply');
  await click(peer, '#publish-submit');
  assert.ok(await waitUntil(peer, `${live}?.revision === 5`));
  await editor.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  assert.ok(await waitUntil(editor, `${live}?.revision === 5`));
  await editor.evaluate('window.releaseReceipt()');
  assert.ok(await waitUntil(editor, "document.querySelector('#publish-overlay').hidden"));
  assert.equal(await editor.evaluate(`${live}.revision`), 5, 'late receipt cannot rewind the cached board');
  await click(editor, '.nav-item[data-page="class-tasks"]');
  assert.ok(await waitUntil(editor, "!document.getElementById('page-class-tasks')?.hidden"));
  assert.ok(await editor.evaluate("document.querySelector('#class-task-list').textContent.includes('Newest published title')"), 'class view stays current');
  assert.equal(await editor.evaluate(`${local}.baseRevision`), 4, 'the draft owns its acknowledged commit');
}
