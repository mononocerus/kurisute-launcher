'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { AutoRunner, COORDS } = require('../src/services/auto-runner');

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const wc = new EventEmitter();
  const inventory = { known: true, currentStamina: 0, limitedTotal: 0, limitedBatches: [], normalSmallCount: 2 };
  const runner = new AutoRunner({
    getGameView: () => ({ webContents: wc }), log() {},
    growthTracker: {
      getSessionSummary() {}, startSession() {},
      getStaminaInventory: () => ({ ...inventory }),
      getStageMeta: () => ({ stamina: 10 })
    }
  });
  runner.currentStageId = '5300601';
  const clicks = [];
  runner.clickNorm = async (pt, label) => { clicks.push(label); };
  const tick = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  t.after(() => runner.stop());
  return { runner, wc, inventory, clicks, tick };
}

test('last potion is followed by all affordable fights, then one exit', async t => {
  const { runner, inventory, clicks, tick } = fixture(t);
  runner.emitEvent('stage_result');
  runner.detectSettlementOutcomeUi = async () => ({ ui: 'WIN_READY' });
  runner.detectUiAfterCardClick = async () => ({
    ui: clicks.includes('staminaClose_done') ? 'BATTLE_CONFIRM' : 'STAMINA_MODAL'
  });
  runner.locateAndClickActivityStage = async (_, id) => assert.equal(id, '5300601');
  runner.clickNorm = async (_, label) => {
    clicks.push(label);
    if (label === 'resultExit_for_stamina') runner.emitEvent('activity_select_open');
    if (label === 'staminaConfirm') {
      inventory.currentStamina += 30;
      inventory.normalSmallCount--;
    }
    if (['battleConfirmCheck', 'resultRetry'].includes(label) && inventory.currentStamina >= 10) {
      inventory.currentStamina -= 10;
      runner.emitEvent('stage_entered');
      runner.emitEvent('stage_result');
    }
  };
  const run = runner.startRepeatBattle({ maxNormalPots: 1 });
  for (let i = 0; i < 80 && runner.running; i++) await tick(1000);
  assert.equal(runner.running, false);
  await run;
  assert.equal(runner.wins, 4);
  assert.equal(inventory.currentStamina, 0);
  assert.equal(clicks.filter(label => label === 'staminaConfirm').length, 1);
  assert.equal(clicks.at(-1), 'resultExit_done');
  assert.match(runner.statusMessage, /普通药 1/);
});

test('no retry or second dose without inventory acknowledgement', async t => {
  const { runner, clicks, tick } = fixture(t);
  const token = runner.beginRun();
  runner._initStaminaPolicy({ enabled: true, maxNormalPots: 2 });
  const done = assert.rejects(runner.handleStaminaModal(token, { desiredPots: 2 }), /未确认药水/);
  for (let i = 0; i < 20; i++) await tick(1000);
  await done;
  assert.deepEqual(clicks, ['staminaSlot1', 'staminaConfirm']);
  assert.equal(runner.staminaPolicy.usedNormal, 0);
});

test('unknown stamina, zero budget and overflow never start a potion', async t => {
  const { runner, inventory, clicks } = fixture(t);
  const token = runner.beginRun();
  runner._initStaminaPolicy({ enabled: true, maxNormalPots: 2 });
  for (const stamina of [null, -1, 966, 999]) {
    inventory.currentStamina = stamina;
    assert.equal(runner._calcDesiredPotsForRepeat(), 0);
    await assert.rejects(runner.handleStaminaModal(token), /未同步|上限/);
  }
  inventory.currentStamina = 965;
  assert.equal(runner._calcDesiredPotsForRepeat(), 1);
  await assert.rejects(runner.handleStaminaModal(token, { desiredPots: 0 }), /额度/);
  assert.deepEqual(clicks, []);
});

test('stale clicks are cancelled before mouseDown even after immediate restart', async t => {
  const { runner, wc, tick } = fixture(t);
  const events = [];
  wc.sendInputEvent = e => events.push(e.type);
  runner.getCanvasViewportRect = async () => ({ x: 0, y: 0, w: 1280, h: 720 });
  const pending = AutoRunner.prototype.clickNorm.call(runner, COORDS.staminaConfirm, 'confirm', runner.beginRun());
  const done = assert.rejects(pending, /STOPPED/);
  await tick(0);
  runner.stop();
  runner.beginRun();
  await tick(100);
  await done;
  assert.deepEqual(events, ['mouseMove']);
});

test('page reload cancels waiters and releases listeners', async t => {
  const { runner, wc } = fixture(t);
  const token = runner.beginRun();
  const pending = runner.awaitSettlement(token);
  wc.emit('did-start-navigation', {}, '', false, false);
  assert.equal(runner.running, true);
  wc.emit('did-start-navigation', {}, '', false, true);
  await assert.rejects(pending, /STOPPED/);
  assert.match(runner.statusMessage, /重新加载/);
  assert.equal(wc.listenerCount('did-start-navigation'), 0);
  assert.equal(runner.waiters.length, 0);
});

test('a settlement packet plus banner recovers a lost console event without combat screenshots', async t => {
  const { runner, tick } = fixture(t);
  let reads = 0;
  runner.detectSettlementOutcomeUi = async () => { reads++; return { ui: 'WIN_READY' }; };
  const pending = runner.awaitSettlement(runner.beginRun());
  await tick(61000);
  assert.equal(reads, 0);
  runner.onApiResponse('example', 3035);
  await tick(0);
  runner.onConsoleMessage('eventId:stage_result');
  await tick(1600);
  assert.equal((await pending).ui, 'WIN_READY');
  assert.equal(runner.inSettlement, false);
  assert.equal(reads, 3);
});

test('a frozen battle times out with no clicks or screenshot polling', async t => {
  const { runner, clicks, tick } = fixture(t);
  runner.detectSettlementOutcomeUi = async () => assert.fail('no trusted battle-end signal');
  const done = assert.rejects(runner.awaitSettlement(runner.beginRun()), /5 分钟/);
  await tick(300000);
  await done;
  assert.deepEqual(clicks, []);
});

test('re-entry uses the correct tier snapshot for a final Boss', async t => {
  const { runner, clicks, tick } = fixture(t);
  runner.activityProgress = { tiers: { hard: { stages: [{ id: '5300600' }, { id: '5300601' }] } } };
  runner.readVisibleStageSlots = async () => assert.fail('final Boss does not need OCR');
  const pending = runner.locateAndClickActivityStage(runner.beginRun(), '5300601');
  await tick(0);
  await tick(1000);
  await pending;
  assert.deepEqual(clicks, ['reselect_hard', 'refindLastSlot']);
});

test('a stalled page read aborts before dispatching any mouse input', async t => {
  const { runner, wc, tick } = fixture(t);
  wc.mainFrame = { framesInSubtree: [{
    url: 'https://games.mofushippo.com/', executeJavaScript: () => new Promise(() => {})
  }] };
  wc.sendInputEvent = () => assert.fail('unverified canvas');
  const pending = AutoRunner.prototype.clickNorm.call(runner, COORDS.resultRetry, 'retry', runner.beginRun());
  const done = assert.rejects(pending, /无法确认游戏画布/);
  await tick(5100);
  await done;
});

test('late entry while checking a slow transition suppresses duplicate input', async t => {
  const { runner, clicks, tick } = fixture(t);
  const pending = runner.repeatUntilEvent(runner.beginRun(), {
    actionFn: () => clicks.push('start'), predicate: n => n === 'stage_entered',
    canRetry: async () => { runner.emitEvent('stage_entered'); return true; }
  });
  await tick(0);
  await tick(1500);
  assert.equal((await pending).name, 'stage_entered');
  assert.deepEqual(clicks, ['start']);
});
