'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GrowthTracker } = require('../src/services/growth-tracker');
const { availableSources } = require('../src/services/training-sources');
const { buildCombinedInjectSource } = require('../src/services/game-scripts');

test('only confirmed first clears are listed and the quantity is a single reward', () => {
  const ctx = { unclaimed: new Set(), currentStageId: '9600605' };
  const sync = (id, body = '') => GrowthTracker.prototype._syncFirstClears.call(ctx, id, Buffer.from(body, 'latin1'));
  const rows = [{ type: 'first', id: '9600605', qty: 4, stage: {} }];
  const sources = () => availableSources({ materials: { item: { rows } }, events: {} }, 0, ctx.unclaimed).item.rows;
  assert.deepEqual(sources(), []);
  sync(2202, '\x1a\x09\n\x079600605');
  assert.deepEqual(sources().map(r => r.qty), [4]);
  sync(3035);
  assert.deepEqual(sources(), []);
  sync(2202, '\x1a\x0b\n\x079600605\x10\x01');
  assert.deepEqual(sources(), []);
  sync(3075, '\n\x078800100\n\x078800101');
  assert.deepEqual([...ctx.unclaimed], ['8800102']);
  sync(101);
  assert.equal(ctx.unclaimed.size, 0);
});

test('stalled RAF uses a single background clock and returns to native frames', () => {
  let now = 0, pump, id = 0, calls = 0;
  const frames = new Map();
  const window = {requestAnimationFrame(cb) { frames.set(++id, cb); return id; },
    cancelAnimationFrame(i) { frames.delete(i); }};
  const src = buildCombinedInjectSource({borderlessEnabled:false, performance:{fgFps:60,bgFps:15}});
  require('node:vm').runInNewContext(src, {window, location:{hostname:'games.mofushippo.com'},
    performance:{now:()=>now}, setInterval(fn){pump=fn;return 1;},clearInterval(){pump=null;}});
  const tick = () => { calls++; window.requestAnimationFrame(tick); };
  window.requestAnimationFrame(tick);
  window.__crystalUpdatePerf({isBackground:true});
  now = 200; pump();
  now = 220; pump();
  assert.equal(calls,1);
  now = 280; pump();
  assert.equal(calls,2);
  assert.equal(frames.size,1);
  window.__crystalUpdatePerf({isBackground:false});
  assert.equal(pump,null);
  frames.values().next().value(310);
  assert.equal(calls,3);
});
