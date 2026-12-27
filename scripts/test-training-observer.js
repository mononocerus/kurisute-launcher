'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { buildCombinedInjectSource } = require('../src/services/game-scripts');

test('training observer keeps existing packets and accepts only bounded field matches', async () => {
  const packets = [];
  const game = 'https://games.mofushippo.com/game/';
  const make = (msg, ascii = '', tag = 10, count = true) => Uint8Array.of(
    8, 128 | (msg & 127), msg >> 7, tag, 8, ...Buffer.from(ascii), ...(count ? [16, 2] : [])
  ).buffer;
  class FakeXHR {
    open() {}
    addEventListener(_, cb) { this.callback = cb; }
    send(body) { this.response = body; this.callback?.(); }
  }
  const context = vm.createContext({
    location: { hostname: 'games.mofushippo.com', href: game },
    URL, Uint8Array, ArrayBuffer, XMLHttpRequest: FakeXHR, btoa,
    console: { info(message) { packets.push(JSON.parse(message.slice('__CRYSTAL_PROTO__:'.length))); } },
    window: { fetch: async (_, buf) => ({ clone: () => ({ arrayBuffer: async () => buf }) }) }
  });
  const src = buildCombinedInjectSource({ borderlessEnabled: true });
  vm.runInContext(src, context);
  vm.runInContext(src, context);
  const send = (buf, url = game) => {
    const xhr = new FakeXHR();
    xhr.open('POST', url);
    xhr.send(buf);
  };
  for (const msg of [101, 1020, 3035, 3055]) send(make(msg));
  const item = make(4201, '20930003');
  send(item);
  send(make(4202, '10000112', 10, false));
  send(make(4203, '20820001', 10, false));
  send(make(4204, '20820001', 18));
  send(make(4205, '12345614'));
  send(make(4206, '20820000'));
  send(make(980, '20820001'));
  send(make(10000, '20820001'));
  send(item, 'https://games.mofushippo.com/news/');
  send(item, 'https://example.org/game/');
  const large = new Uint8Array(512 * 1024 + 1);
  large.set(new Uint8Array(item));
  send(large.buffer);
  await context.window.fetch(game, make(4210, '20810001'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(packets.map(p => p.msgId), [101, 1020, 3035, 3055, 4201, 4202, 4210]);
  assert.equal(packets[4].b64, Buffer.from(item).toString('base64'));
});
