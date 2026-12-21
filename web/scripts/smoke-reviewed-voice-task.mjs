import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

/** Exercise the reviewed transcript against the real gateway and local model.
 * The caller supplies the browser's completed local Whisper capture. */
export async function verifyReviewedVoiceTask({ evaluate, click, type, press, waitFor, apiOrigin, smokeAuth, projectId, conversationId, gate }) {
  const tasks = async () => {
    const response = await fetch(`${apiOrigin}/v1/projects/${projectId}/tasks`, { headers: smokeAuth });
    assert.equal(response.status, 200);
    return (await response.json()).tasks;
  };
  const button = async (label) => {
    const index = await evaluate(`Array.from(document.querySelectorAll('.voice-task-review button')).findIndex(button => button.textContent.trim() === ${JSON.stringify(label)})`);
    assert.ok(index >= 0, `Missing reviewed voice control ${label}`);
    await evaluate(`(() => {
      const button = document.querySelectorAll('.voice-task-review button')[${index}];
      if (!button || button.disabled) throw new Error('Reviewed task control unavailable');
      button.click();
    })()`);
  };
  const before = await tasks();
  await evaluate(`(() => { const button = document.querySelector('.voice-task-panel button'); if (!button) throw new Error('Missing voice review button'); button.click(); })()`);
  await waitFor(async () => await evaluate(`Boolean(document.querySelector('.voice-task-review textarea'))`), 'spoken task review').catch(async error => {
    throw new Error(`${error.message}; panel: ${await evaluate(`document.querySelector('.voice-task-panel')?.textContent`)}`);
  });
  const selector = '.voice-task-review textarea';
  const transcript = await evaluate(`document.querySelector(${JSON.stringify(selector)})?.value`);
  assert.ok(typeof transcript === 'string' && transcript.trim(), 'The reviewed task contains the locally transcribed speech');
  const objective = `${transcript.trim()}\nReport a short summary without external actions. Fixture ${randomBytes(6).toString('hex')}.`;
  await click(selector);
  await press('a', 'KeyA', 65, 2);
  await evaluate(`(() => {
    const field = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(objective)});
    field.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.equal((await tasks()).length, before.length, 'Reviewing a transcript must not create a task');
  await button('Confirm and create task');
  const created = await waitFor(async () => (await tasks()).find(task => task.objective === objective), 'reviewed task creation').catch(async error => {
    throw new Error(`${error.message}; panel: ${await evaluate(`document.querySelector('.voice-task-panel')?.textContent`)}`);
  });
  assert.equal(created.state, 'queued');
  await waitFor(async () => await evaluate(`Boolean(document.querySelector('.voice-task-review')?.textContent.includes('Task created'))`), 'task creation confirmation');
  gate.holdNext();
  try {
    await button('Start with local model');
    await gate.waitForNext();
    await waitFor(async () => (await tasks()).some(task => task.id === created.id && task.state === 'running'), 'reviewed task running');
    await waitFor(async () => await evaluate(`Boolean(document.querySelector('.voice-task-review')?.textContent.includes('Local task is running'))`), 'running voice task shown');
    // Chat mode remains usable while the separately running task is held.
    await evaluate(`(() => {
      const select = document.querySelector('#conversation-mode');
      if (!select || select.disabled) throw new Error('Conversation mode unavailable');
      select.value = 'chat';
      select.dispatchEvent(new Event('change', { bubbles:true }));
    })()`);
    await waitFor(async () => await evaluate(`document.querySelector('#conversation-mode')?.value === 'chat' && !document.querySelector('#conversation-mode')?.disabled`), 'chat mode while task runs');
    const message = `Continue conversation ${randomBytes(5).toString('hex')}`;
    await evaluate(`(() => {
      const field = document.querySelector('#message-draft');
      if (!field || field.disabled) throw new Error('Chat composer unavailable');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(message)});
      field.dispatchEvent(new Event('input', { bubbles:true }));
    })()`);
    await waitFor(async () => await evaluate(`Boolean(document.querySelector('.send-button:not(:disabled)'))`), 'chat send enabled');
    await evaluate(`document.querySelector('.send-button')?.click()`);
    await waitFor(async () => {
      const response = await fetch(`${apiOrigin}/v1/projects/${projectId}/conversations/${conversationId}/messages`, { headers: smokeAuth });
      return response.ok && (await response.json()).messages.some(item => item.role === 'user' && item.content === message);
    }, 'chat message persisted during task');
    assert.ok((await tasks()).some(task => task.id === created.id && task.state === 'running'), 'Task stays active during conversation');
    await button('Cancel task run');
    await waitFor(async () => (await tasks()).some(task => task.id === created.id && task.state === 'cancelled'), 'reviewed task cancellation');
  } finally { gate.releaseNext(); }
}
