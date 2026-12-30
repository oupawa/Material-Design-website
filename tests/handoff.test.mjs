import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import handoff from '../scripts/handoff.cjs';

const { makeHandoff } = handoff;
const root = path.resolve(import.meta.dirname, '..');
const other = path.join(os.tmpdir(), 'another-sonetto-checkout');
const cstart = { hook_event_name: 'UserPromptSubmit', session_id: 'test', turn_id: '1', cwd: root, prompt: 'DO-NOT-STORE' };
const astart = { hookEventName: 'PreInvocation', conversationId: 'test', cwd: other, invocationNum: 0 };
const cstop = { ...cstart, hook_event_name: 'Stop', last_assistant_message: 'DO-NOT-STORE' };
const astop = { ...astart, hookEventName: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' };
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonetto-handoff-'));

  const file = path.join(dir, '协作记录.md');
  fs.writeFileSync(file, '# 交接\n\n## 交接记录\n\n### 前一轮\n从这里接手\n');
  t.after(() => {
    fs.unlinkSync(file);
    const pending = path.join(dir, 'sync', '.pending');
    if (fs.existsSync(pending)) fs.rmdirSync(pending);
    if (fs.existsSync(path.join(dir, 'sync'))) fs.rmdirSync(path.join(dir, 'sync'));
    fs.rmdirSync(dir);
  });
  return { dir, app: makeHandoff(dir, [root, other], p => ({ label: 'test', sha: p === root ? 'a' : 'b' })),
    content: () => fs.readFileSync(file, 'utf8') };
}
const token = msg => msg.match(/本轮编号 ([a-f0-9]{12})/)[1];

test('Codex note reaches Antigravity, and its note reaches a later Codex turn', async t => {
  const { app, content } = setup(t);
  const msg = (await app.hook('codex', cstart)).hookSpecificOutput.additionalContext;
  assert.match(msg, /从这里接手/);
  assert.match(msg, /版本不同/);
  await app.append('codex', token(msg), 0, ['检查草稿','通过','复核']);
  await app.hook('codex', cstop);
  const ag = (await app.hook('antigravity', astart)).injectSteps[0].systemMessage.systemMessage;
  assert.match(ag, /检查草稿/);
  assert.deepEqual(await app.hook('antigravity', { ...astart, invocationNum: 1 }), {});
  await app.append('antigravity', token(ag), 1, ['复核完毕','通过','完成']);
  await app.hook('antigravity', astop);
  assert.match((await app.hook('codex', { ...cstart, turn_id: '2' })).hookSpecificOutput.additionalContext, /复核完毕/);
  const next = { ...cstop, turn_id: '2' };
  await app.hook('codex', next);
  await app.hook('codex', next);
  assert.equal(content().match(/工作交接/g).length, 2);
  assert.equal(content().match(/自动快照/g).length, 1);
  assert.doesNotMatch(content(), /DO-NOT-STORE/);
});

test('Antigravity waits for idle and can resume a new task in one conversation', async t => {
  const { app, content } = setup(t);
  await app.hook('antigravity', astart);
  await app.hook('antigravity', { ...astop, fullyIdle: false });
  assert.doesNotMatch(content(), /自动快照/);
  await app.hook('antigravity', astop);
  assert.match(content(), /自动快照/);
  const msg = (await app.hook('antigravity', { ...astart, invocationNum: 7 })).injectSteps[0].systemMessage.systemMessage;
  assert.match(msg, /自动快照/);
  app.skip('antigravity', token(msg));
  await app.hook('antigravity', astop);
  assert.equal(content().match(/自动快照/g).length, 1);
});

test('unrelated workspace ignored and credentials rejected', async t => {
  const { app, content } = setup(t);
  assert.deepEqual(await app.hook('codex', { ...cstart, cwd: os.tmpdir() }), {});
  await assert.rejects(app.append('codex', '123456abcdef', 0, ['token=simulated','test','test']));
  assert.doesNotMatch(content(), /simulated/);
});

test('concurrent writes and duplicate events are saved once', async t => {
  const { app, content } = setup(t);
  await Promise.all(Array.from({ length: 20 }, (_, i) => app.append(i % 2 ? 'codex' : 'antigravity',
    String(i % 10).padStart(12, '0'), i % 2, ['协作' + i, '通过', '确认'])));
  assert.equal(content().match(/工作交接/g).length, 10);
  assert.equal(content().match(/<!-- sonetto-/g).length, 10);
});

test('CLI shares a fresh external log, rejects in-repo storage and leaves unconfigured hooks inactive', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sonetto handoff '));
  const file = path.join(dir, '协作记录.md');
  t.after(() => {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    if (fs.existsSync(path.join(dir, 'sync'))) fs.rmdirSync(path.join(dir, 'sync'));
    fs.rmdirSync(dir);
  });
  const run = (location, ...args) => execFileSync(process.execPath, ['scripts/handoff.cjs', ...args], {
    cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, SONETTO_HANDOFF_DIR: location, SONETTO_HANDOFF_PEER: '' },
  });
  assert.equal(run('', 'hook', 'codex').trim(), '{}');
  assert.throws(() => run(root, 'read', 'codex'), /SONETTO_HANDOFF_DIR/);
  const id = token(run(dir, 'read', 'codex'));
  assert.equal(fs.existsSync(file), false);
  run(dir, 'note', 'codex', id, '完成检查', '通过', '请复核');
  assert.match(run(dir, 'read', 'antigravity'), /完成检查/);
});
