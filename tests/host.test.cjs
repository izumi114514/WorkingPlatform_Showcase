'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = path.join(__dirname, '..', 'src', 'js');

function load(window) {
  vm.runInContext(fs.readFileSync(path.join(SRC, 'host.js'), 'utf8'), vm.createContext({ window }));
  return window.Workbench.host;
}

test('桌面软件里的提示语不提 start.bat', () => {
  assert.match(load({}).restart, /start\.bat/);
  const host = load({ workbenchDesktop: {} });
  assert.doesNotMatch(host.restart + host.service, /start\.bat|黑窗口/);
});

test('怎么重新启动只在 host.js 里写', () => {
  const files = fs.readdirSync(SRC, { recursive: true }).filter((name) => name.endsWith('.js') && name !== 'host.js');
  const found = files.filter((name) => /start\.bat|黑窗口/.test(fs.readFileSync(path.join(SRC, name), 'utf8')));
  assert.deepEqual(found, []);
});
