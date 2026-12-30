import { test } from 'node:test';
import assert from 'node:assert/strict';
import { protectionError, serializeDraft, readDraft } from '../src/utils/postPolicy.ts';

test('only public drafts can restore a local body, never a password', () => {
  const draft = {
    title: 'Title', body: 'Private text', description: 'Private summary', password: 'Secret',
    slug: '', cover: '', tags: '', category: '随笔', draft: true, pinned: true, encrypted: true,
  };
  const protectedDraft = serializeDraft(draft);
  assert.deepEqual(JSON.parse(protectedDraft), { draft: true, pinned: true, encrypted: true });
  assert.equal(readDraft(protectedDraft).encrypted, true);
  const publicDraft = readDraft(serializeDraft({ ...draft, encrypted: false }));
  assert.equal(publicDraft.body, draft.body);
  assert.equal(publicDraft.pinned, true);
  assert.equal(publicDraft.draft, true);
  assert.equal(publicDraft.encrypted, false);
  assert.equal(publicDraft.password, undefined);
});

test('a legacy draft without visibility metadata is restored as private and unpublished', () => {
  const restored = readDraft(JSON.stringify({ body: 'Old text' }));
  assert.equal(restored.body, 'Old text');
  assert.ok(restored.draft && restored.encrypted && restored.legacy);
});

test('incomplete protection metadata fails closed, old complete formats remain supported', () => {
  const locked = { encrypted: true };
  assert.ok(protectionError(locked));
  assert.ok(protectionError({ ...locked, encryptedStorage: 'inline' }));
  assert.ok(protectionError({ ...locked, encryptedStorage: 'kv', password: 'plaintext' }));
  assert.ok(protectionError({ encryptedStorage: 'kv' }));
  assert.equal(protectionError({ ...locked, encryptedStorage: 'kv' }), null);
  assert.equal(protectionError({ ...locked, password: 'legacy' }), null);
  assert.equal(protectionError({ ...locked, encryptedPayload: { salt: 'YQ==', iv: 'YQ==', ciphertext: 'YQ==' } }), null);
});
