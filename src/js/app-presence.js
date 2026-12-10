// 告诉本地服务「这个工作台页面还开着」：打开时和每 10 秒报一次在线，关闭时报离开。
// 用桌面「工作台」快捷方式启动时，所有页面都关了服务就自动停止；这时如果还有任务在跑，关闭前先提示。
// 其他启动方式（start.bat、开机自启）服务一直运行，关页面不提示。
(function (global) {
  'use strict';

  const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const PING = '/api/client/ping?id=' + id;
  const BYE = '/api/client/bye?id=' + id;
  const LEAVE_MESSAGE = '目前有任务正在跑，退出工作台将中断任务，是否退出？';
  let exitWithApp = false;
  let activeJobs = 0;

  function ping() {
    try {
      global.fetch(PING, { method: 'POST', keepalive: true })
        .then(function (resp) { return resp.ok ? resp.json() : null; })
        .then(function (data) {
          if (!data) return;
          exitWithApp = Boolean(data.exitWithApp);
          activeJobs = Number(data.activeJobs) || 0;
        })
        .catch(function () {});
    } catch (err) {
      // 服务没开时忽略，页面自己会提示
    }
  }

  function bye() {
    try {
      if (global.navigator.sendBeacon) global.navigator.sendBeacon(BYE);
      else global.fetch(BYE, { method: 'POST', keepalive: true }).catch(function () {});
    } catch (err) {
      // 发不出去也没关系：3 分钟没报在线会按已关闭处理
    }
  }

  ping();
  global.setInterval(ping, 10000);
  // 关窗口前：服务会跟着停，且有任务在跑时请浏览器弹确认框
  // （浏览器只显示自己的「离开此网站？」文字，不显示网页写的提示语）
  global.addEventListener('beforeunload', function (event) {
    if (!exitWithApp || activeJobs <= 0) return undefined;
    event.preventDefault();
    event.returnValue = LEAVE_MESSAGE;
    return LEAVE_MESSAGE;
  });
  global.addEventListener('pagehide', bye);
  // 从后退缓存恢复、或窗口从最小化切回来时立即报一次
  global.addEventListener('pageshow', function (event) { if (event.persisted) ping(); });
  global.document.addEventListener('visibilitychange', function () {
    if (global.document.visibilityState === 'visible') ping();
  });
  global.WorkbenchPresence = { refresh: ping };
})(window);
