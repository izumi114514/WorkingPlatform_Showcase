// 「设置管理 → 软件」：只在桌面软件里出现。窗口行为和更新由软件外壳负责，这里只显示和调用。
(function (global) {
  'use strict';

  const Workbench = global.Workbench;
  const desktop = Workbench.host.desktop;
  if (!desktop) return;

  const els = {};
  let update = { state: 'idle' };

  function mb(bytes) { return (bytes / 1024 / 1024).toFixed(0) + ' MB'; }

  const TEXT = {
    idle: function () { return '还没有检查。'; },
    checking: function () { return '正在检查…'; },
    latest: function () { return '已经是最新版本。'; },
    available: function (u) { return '有新版本 v' + u.version + '，需要下载 ' + mb(u.size) + '。'; },
    downloading: function (u) { return '正在下载 v' + u.version + '：' + Math.floor(u.received / u.size * 100) + '%（' + mb(u.received) + ' / ' + mb(u.size) + '）'; },
    unpacking: function (u) { return '正在解压并核对 v' + u.version + '…'; },
    ready: function (u) { return 'v' + u.version + ' 已下载好，重启后生效。数据不受影响。'; },
    error: function (u) { return u.message; },
  };
  const BUTTON = {
    idle: '检查更新', latest: '检查更新', error: '重试', checking: '正在检查…',
    available: '下载更新', downloading: '取消下载', unpacking: '正在解压…', ready: '重启并更新',
  };

  function renderUpdate(next) {
    update = next;
    els.status.textContent = TEXT[update.state](update);
    els.button.textContent = BUTTON[update.state];
    els.button.disabled = update.state === 'checking' || update.state === 'unpacking';
    els.notes.textContent = update.notes || '';
    els.notes.hidden = !update.notes;
  }

  async function init() {
    document.querySelector('[data-settings-view="desktop"]').hidden = false;
    els.close = document.getElementById('desktopCloseAction');
    els.version = document.getElementById('desktopVersion');
    els.status = document.getElementById('desktopUpdateStatus');
    els.button = document.getElementById('desktopUpdateBtn');
    els.notes = document.getElementById('desktopUpdateNotes');
    const info = await desktop.getInfo();
    els.version.textContent = 'v' + info.version;
    els.close.value = info.closeAction;
    renderUpdate(info.update);
    els.close.addEventListener('change', function () { desktop.setCloseAction(els.close.value); });
    els.button.addEventListener('click', function () {
      if (update.state === 'available') desktop.downloadUpdate();
      else if (update.state === 'downloading') desktop.cancelUpdate();
      else if (update.state === 'ready') desktop.installUpdate();
      else desktop.checkUpdate();
    });
    document.getElementById('desktopOpenDataBtn').addEventListener('click', function () { desktop.openDataFolder(); });
    desktop.onUpdateChanged(renderUpdate);
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
