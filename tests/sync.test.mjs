import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { makeRssItemKey, resolveRssItemIndex } from '../src/utils/rssClient.ts';

test('RSS keys survive reordering and never fall through to a different article', () => {
  const article = { title: 'Article', link: 'https://example.org/article' };
  const other = { title: 'Next', link: 'https://example.org/next' };
  const key = makeRssItemKey('feed', article);
  assert.equal(resolveRssItemIndex('feed', [other, article], key, 0), 1);
  assert.equal(resolveRssItemIndex('feed', [other], key, 0), -1);
  assert.equal(resolveRssItemIndex('feed', [], key, 0), -1);
  assert.equal(resolveRssItemIndex('feed', [other], '', 5), 0);
});

async function loadModule(entry, globals) {
  const bundle = await build({
    entryPoints: [entry], bundle: true, format: 'cjs', write: false, external: ['cloudflare:workers'],
  });
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, { module, console, URL, URLSearchParams, ...globals });
  return module.exports;
}

test('a heartbeat broadcasts guest promotion after the host times out, only once', async () => {
  const { MusicRoomDO } = await loadModule('src/worker.ts', {
    require(name) {
      assert.equal(name, 'cloudflare:workers');
      return { DurableObject: class { constructor(ctx) { this.ctx = ctx; } } };
    },
  });
  const messages = [];
  const ws = { deserializeAttachment: () => ({ peerId: 'guest' }), send: msg => messages.push(JSON.parse(msg)) };
  const now = Date.now();
  const room = {
    code: 'ABC123', updatedAt: now, hostPeerId: 'host',
    members: { host: now - 46_000, guest: now - 10_000 },
  };
  const instance = new MusicRoomDO({
    getWebSockets: () => [ws],
    storage: { get: async () => room, put: async () => {}, setAlarm: async () => {} },
  }, {});
  await instance.webSocketMessage(ws, '{"type":"heartbeat"}');
  await instance.webSocketMessage(ws, '{"type":"heartbeat"}');
  assert.deepEqual(messages.map(msg => msg.type), ['room', 'pong', 'pong']);
  assert.equal(messages[0].members.length, 1);
  assert.equal(messages[0].members[0].role, 'host');
  assert.equal(messages[0].members[0].peerId, 'guest');
});

test('five failed WebSocket reconnects back off without resetting the HTTP heartbeat', async () => {
  let socket, retry, polls = 0;
  const delays = [];
  const { SonettoMusicEngine } = await loadModule('src/utils/musicEngine.ts', {
    WebSocket: class { constructor() { socket = this; } },
    window: {
      location: { protocol: 'https:', host: 'example.org' },
      setTimeout(cb, delay) { retry = cb; delays.push(delay); return 42; },
      clearTimeout() {}, clearInterval() {},
      setInterval() { return ++polls; },
    },
  });
  const client = Object.assign(Object.create(SonettoMusicEngine.prototype), {
    room: { code: 'ABC123', active: true, transport: 'cloud' }, peerId: 'guest',
    roomPeerSecret: 'test', roomSupportsRealtime: true, roomPollTimer: null,
    roomWsReconnectTimer: null, roomWsPingTimer: null, roomWsReconnectAttempts: 0, emit() {},
  });
  client.connectRoomWebSocket(client.room.code);
  for (let attempt = 0; attempt <= 5; attempt++) {
    retry = null;
    socket.onclose({ code: 1006 });
    retry?.();
  }
  assert.equal(retry, null);
  assert.deepEqual(delays, [2000, 4000, 8000, 15000, 15000]);
  assert.equal(polls, 1);
});
