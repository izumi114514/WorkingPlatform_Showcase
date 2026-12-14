(function (global) {
  'use strict';

  function showStartupError(message) {
    let box = document.getElementById('startupError');
    if (!box) {
      box = document.createElement('div');
      box.id = 'startupError';
      box.className = 'startup-error';
      document.body.appendChild(box);
    }
    box.innerHTML = '';
    const title = document.createElement('strong');
    title.textContent = '工作台数据暂时无法读取';
    const text = document.createElement('p');
    text.textContent = message;
    box.appendChild(title);
    box.appendChild(text);
  }

  async function bootstrap() {
    const Workbench = global.Workbench;
    if (!Workbench || !Workbench.store || !Workbench.gemini || !Workbench.ui || !Workbench.stateSync || !Workbench.account) {
      console.error('工作台模块未完整加载');
      return;
    }
    // 先登录账号，再读取这个账号的数据（数据保存在本地服务里）；服务没开时每 3 秒重试
    for (;;) {
      try {
        const pending = document.getElementById('startupError');
        if (pending) pending.remove();
        await Workbench.account.ensureLogin();
        break;
      } catch (err) {
        showStartupError('请' + Workbench.host.restart + '，并保持' + Workbench.host.service + '开启，页面会自动重连。（' + ((err && err.message) || '连接失败') + '）');
        await new Promise(function (resolve) { setTimeout(resolve, 3000); });
      }
    }
    for (;;) {
      try {
        await Workbench.stateSync.init();
        break;
      } catch (err) {
        showStartupError('请' + Workbench.host.restart + '，并保持' + Workbench.host.service + '开启，页面会自动重连。（' + ((err && err.message) || '连接失败') + '）');
        await new Promise(function (resolve) { setTimeout(resolve, 3000); });
      }
    }
    const box = document.getElementById('startupError');
    if (box) box.remove();
    Workbench.store.load();
    Workbench.ui.init();
    Workbench.account.mountTopbar();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window);
