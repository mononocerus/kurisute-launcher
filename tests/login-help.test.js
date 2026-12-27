'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {provider, classify, unsupportedBrowser} = require('../src/services/login-help');

test('allow login origins only and ignore cancellation', () => {
  assert.equal(provider('https://api.x.com/oauth/authorize'), 'X');
  assert.equal(provider('https://accounts.google.com.example.org/login'), '');
  assert.equal(provider('https://play.games.dmm.co.jp/game/test'), '');
  assert.equal(classify(-3), '');
  assert.equal(classify(200), '');
  assert.equal(classify(429), 'limit');
  assert.equal(classify(-105), 'dns');
  assert.equal(classify(-130), 'proxy');
});

test('unsafe browser message is not an X account challenge', () => {
  const check = (innerText, hostname='accounts.google.com') => vm.runInNewContext('(' + unsupportedBrowser.toString() + ')()', { location:{hostname},document:{body:{innerText}} });
  assert.equal(check('此浏览器或应用可能不安全'), true);
  assert.equal(check('This browser or app may not be secure.'), true);
  assert.equal(check('确认你的帐户', 'x.com'), false);
  assert.equal(check('继续'), false);
});
