// 模型信息表：字段取值有效、没登记的不猜、本地服务也能读到。
// 运行：node --test tests/model-catalog.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function open(scripts) {
  const data = new Map([['workbench_error_test_injected_v1', 'true']]);
  const context = vm.createContext({
    window: {
      localStorage: {
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => data.set(key, value),
      },
    },
    console,
  });
  for (const script of scripts) {
    vm.runInContext(fs.readFileSync(path.join(root, 'src', 'js', script), 'utf8'), context, { filename: script });
  }
  return context.window.Workbench;
}

test('每一行的类型、输入、输出都是有效取值，编号不重复，并写明依据和核对日期', () => {
  const { modelCatalog } = open(['model-catalog.js']);
  const rows = modelCatalog.list();
  assert.equal(new Set(rows.map((r) => r.id.toLowerCase())).size, rows.length);
  for (const row of rows) {
    assert.ok(modelCatalog.KIND_LABELS[row.kind], row.id);
    assert.ok(row.input.length && row.output.length, row.id);
    for (const m of [...row.input, ...row.output, ...row.unconfirmed]) assert.ok(modelCatalog.MODALITY_LABELS[m], row.id);
    assert.ok(!row.unconfirmed.some((m) => row.input.includes(m)), `${row.id} 同一项不能既支持又未确认`);
    assert.match(row.basis, /^https:\/\//, row.id);
    assert.match(row.checkedAt, /^\d{4}-\d{2}-\d{2}$/, row.id);
  }
});

test('登记的厂商与 store 按模型名判定的厂商一致', () => {
  const { modelCatalog, store } = open([...require('../store-scripts.cjs')]);
  store.load();
  store.setAliyunConfig({ enabledModels: ['z-image-turbo'] });
  for (const row of modelCatalog.list()) assert.equal(store.getModelProvider(row.id), row.provider, row.id);
});

test('没登记的模型返回 null，不按相近的名字猜；返回值改了不影响表', () => {
  const { modelCatalog } = open(['model-catalog.js']);
  assert.equal(modelCatalog.get('gemini-4-neon-next'), null);
  assert.equal(modelCatalog.get(''), null);
  assert.equal(modelCatalog.describe('gemini-4-neon-next'), '未登记');
  modelCatalog.get('deepseek-v4-pro').input.push('image');
  assert.equal(modelCatalog.describe('deepseek-v4-pro'), '对话 · 能接收 文字 · 输出 文字');
  assert.equal(modelCatalog.describe('agy:gemini-4-neon-high'),
    '对话 · 能接收 文字 / 图片（音频 / 视频 / 文档 未确认） · 输出 文字');
});

test('页面和本地服务都加载了模型信息表', () => {
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /src\/js\/model-catalog\.js/);
  const scripts = require('../store-scripts.cjs');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const browser = Array.from(html.matchAll(/src="src\/js\/([^"?]+)\?/g), m => m[1]);
  assert.deepEqual(browser.filter(name => scripts.includes(name)), scripts);
  assert.deepEqual(browser.filter(name => /^(domain|state)\//.test(name) && !['state/merge.js', 'state/sync.js'].includes(name)),
    scripts.filter(name => /^(domain|state)\//.test(name)));
  assert.ok(scripts.includes('model-catalog.js'));
  assert.ok(fs.readFileSync(path.join(root, 'store_ops.cjs'), 'utf8').includes("require('./store-scripts.cjs')"));
});

test('按系列匹配的规则：厂商、推理档位、员工模式、批量生图', () => {
  const { modelCatalog: c } = open(['model-catalog.js']);
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.equal(c.providerFromName('DeepSeek-V4-Pro'), 'deepseek');
  assert.equal(c.providerFromName('z-image-turbo'), '');
  assert.equal(c.fallbackProvider('fal/z-image-turbo'), 'fal');
  assert.equal(c.fallbackProvider('unknown'), 'gemini');
  assert.deepEqual(plain(c.getThinking('gemini', 'models/gemini-3.1-flash-lite-image')), { levels: ['minimal', 'high'], defaultLevel: 'minimal' });
  assert.deepEqual(plain(c.getThinking('aliyun', 'qwen-plus')), { levels: ['off', 'on'], defaultLevel: 'off' });
  assert.equal(c.getThinking('aliyun', 'qwen3.7-max-preview'), null);
  assert.equal(c.getThinking('fal', 'gemini-4-neon'), null);
  assert.deepEqual(['qwen3-tts-flash', 'gemini-2.5-flash-preview-tts', 'wan2.6-t2v', 'gemini-nano-banana-2.1', 'deepseek-flash', ''].map(c.inferMemberMode),
    ['cloud_tts', 'tts', 'video', 'image', 'text', '']);
  assert.ok(c.isBatchImageModel('qwen-image-3.0') && !c.isBatchImageModel('qwen-plus'));
  c.getPresetModels('aliyun')[0].id = 'changed';
  assert.equal(c.getPresetModels('aliyun')[0].id, 'wan2.6-t2v');
});

test('store.js 里不再写死具体模型的档位表和生图规则', () => {
  const source = require('../store-scripts.cjs').filter(file => file !== 'model-catalog.js')
    .map(file => fs.readFileSync(path.join(root, 'src', 'js', file), 'utf8')).join('\n');
  assert.doesNotMatch(source, /THINKING_TABLE|BATCH_IMAGE_MODEL_RE|'gemini-\d/);
});
