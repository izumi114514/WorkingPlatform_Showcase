window.Workbench.storeModules.memos = function (state, domain, Workbench) {
  'use strict';

  const MEMOS_KEY = 'workbench_memos_v1';
  const MEMO_MAX_CHARS = 100000;

  // -------------------- 简单备忘录 --------------------
  // 每条备忘录是一段纯文本；列表顺序就是数组顺序，新建的放最上面。
  function normalizeMemo(raw) {
    const createdAt = Number(raw.createdAt) || Date.now();
    return {
      id: raw.id,
      content: String(raw.content || '').slice(0, MEMO_MAX_CHARS),
      createdAt: createdAt,
      updatedAt: Number(raw.updatedAt) || createdAt,
    };
  }

  function parseMemos(raw) {
    try {
      const list = raw ? JSON.parse(raw) : [];
      return (Array.isArray(list) ? list : [])
        .filter(function (m) { return m && typeof m.id === 'string' && m.id; })
        .map(normalizeMemo);
    } catch (err) {
      return [];
    }
  }

  function readMemos() {
    try {
      return parseMemos(domain.storage.storage().getItem(MEMOS_KEY));
    } catch (err) {
      return [];
    }
  }

  // 备忘录以列表提交，逐条核对。另一条的保存结果和上一版的回执都不能替当前正文确认。
  function getMemoSaveStates(memos) {
    const sync = Workbench.stateSync;
    const states = new Map();
    if (!sync || !sync.ready) return states;
    const receipt = sync.getCollectionReceipt(MEMOS_KEY);
    if (receipt.sending === undefined && receipt.confirmed === sync.getItem(MEMOS_KEY)) {
      memos.forEach(m => states.set(m.id, 'saved'));
      return states;
    }
    const index = function (raw) { return new Map(parseMemos(raw).map(m => [m.id, m])); };
    const confirmed = index(receipt.confirmed);
    const sending = receipt.sending === undefined ? null : index(receipt.sending);
    memos.forEach(function (memo) {
      const matches = function (other) {
        return other && other.content === memo.content && other.updatedAt === memo.updatedAt;
      };
      const saved = matches(confirmed.get(memo.id)) && (!sending || matches(sending.get(memo.id)));
      states.set(memo.id, saved ? 'saved' : (receipt.online || sending ? 'saving' : 'retrying'));
    });
    return states;
  }

  function onMemoSync(listener) {
    if (!Workbench.stateSync) return;
    Workbench.stateSync.on('collectionsSettled', function (keys) {
      if (keys.includes(MEMOS_KEY)) listener();
    });
  }

  function getMemos() {
    return readMemos();
  }

  // 列表里显示的标题：正文第一行非空文字
  function memoTitle(memo) {
    const line = String((memo && memo.content) || '').split(/\r?\n/).find(function (l) { return l.trim(); });
    return line ? line.trim().slice(0, 60) : '';
  }

  function createMemo() {
    const list = readMemos();
    const now = Date.now();
    const memo = { id: domain.storage.generateId('memo'), content: '', createdAt: now, updatedAt: now };
    list.unshift(memo);
    domain.storage.writeStorage(MEMOS_KEY, list);
    return Object.assign({}, memo);
  }

  function updateMemoContent(id, content, baseContent) {
    const list = readMemos();
    const memo = list.find(function (m) { return m.id === id; });
    if (!memo) return null;
    const text = String(content || '').slice(0, MEMO_MAX_CHARS);
    if (memo.content === text) return Object.assign({}, memo);
    // 停笔前轮询也可能收到另一页的改动，不能把旧草稿当作基于新版本的编辑。
    if (baseContent !== undefined && memo.content !== baseContent) return null;
    memo.content = text;
    memo.updatedAt = Date.now();
    domain.storage.writeStorage(MEMOS_KEY, list);
    return Object.assign({}, memo);
  }

  // 删除可撤销：仅记录这一条及其位置
  function deleteMemo(id) {
    const list = readMemos();
    const index = list.findIndex(function (m) { return m.id === id; });
    if (index < 0) return null;
    domain.undo.trackUndo(MEMOS_KEY, list[index], null, index);
    const removed = list.splice(index, 1)[0];
    domain.storage.writeStorage(MEMOS_KEY, list);
    return removed;
  }

  // 拖拽换序：把 id 这条挪到 toIndex（按挪走之后的列表算）
  function moveMemo(id, toIndex) {
    const list = readMemos();
    const from = list.findIndex(function (m) { return m.id === id; });
    if (from < 0) return false;
    const memo = list.splice(from, 1)[0];
    const target = Math.max(0, Math.min(list.length, Number(toIndex) || 0));
    list.splice(target, 0, memo);
    if (target === from) return false;
    domain.storage.writeStorage(MEMOS_KEY, list);
    return true;
  }

  return {
    MEMO_MAX_CHARS,
    readMemos, getMemos, getMemoSaveStates, onMemoSync, memoTitle, createMemo, updateMemoContent, deleteMemo, moveMemo
  };
};
