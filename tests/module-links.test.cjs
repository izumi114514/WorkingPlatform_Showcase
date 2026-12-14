'use strict';

// 拆分后的文件靠名字互相调用，写错或漏登记要到点击时才报错。这里提前核对每个名字都有来源。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const js = path.join(root, 'src', 'js');

function read(file) {
  return fs.readFileSync(path.join(js, file), 'utf8').replace(/\r\n/g, '\n').replace(/^\s*\/\/.*$/gm, '');
}

function listFiles(dir) {
  return fs.readdirSync(path.join(js, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = dir + '/' + entry.name;
    return entry.isDirectory() ? listFiles(file) : [file];
  });
}

test('界面文件通过 U 调用的函数都有文件登记', () => {
  const sources = listFiles('ui').map((file) => [file, read(file)]);
  const defined = new Set();
  for (const [, text] of sources) {
    for (const block of text.matchAll(/Object\.assign\((?:U|Workbench\.uiParts), \{([\s\S]*?)\n  \}\)/g)) {
      for (const name of block[1].match(/\w+/g)) defined.add(name);
    }
    for (const m of text.matchAll(/\bU\.(\w+)\s*=(?!=)/g)) defined.add(m[1]);
  }
  for (const [file, text] of sources) {
    for (const m of text.matchAll(/\bU\.(\w+)/g)) assert.ok(defined.has(m[1]), `${file} 用到的 U.${m[1]} 没有登记`);
  }
});

test('业务模块之间调用的函数都由对应模块提供', () => {
  const modules = {};
  const sources = require('../store-scripts.cjs').map((file) => [file, read(file)]);
  for (const [, text] of sources) {
    const name = text.match(/storeModules\.(\w+) = function/);
    if (name) modules[name[1]] = new Set(text.slice(text.lastIndexOf('\n  return {')).match(/\w+/g));
  }
  assert.ok(Object.keys(modules).length > 20);
  for (const [file, text] of sources) {
    for (const m of text.matchAll(/\bdomain\.(\w+)\.(\w+)/g)) {
      assert.ok(modules[m[1]] && modules[m[1]].has(m[2]), `${file} 用到的 ${m[0]} 不存在`);
    }
  }
});

test('src/js 下的脚本都被页面加载，页面也没有引用不存在的脚本', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const loaded = Array.from(html.matchAll(/src="src\/js\/([^"?]+)\?/g), (m) => m[1]).sort();
  assert.deepEqual(loaded, listFiles('.').map((file) => file.slice(2)).sort());
});
