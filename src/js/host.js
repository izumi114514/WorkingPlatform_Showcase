// 工作台现在由谁启动：桌面软件，还是 start.bat。提示语里「怎么重新启动」只在这里定。
// 桌面软件的窗口会提供 workbenchDesktop；本地服务运行业务规则时由 store_ops.cjs 传入。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const desktop = global.workbenchDesktop || null;
  Workbench.host = {
    desktop: desktop,
    // 用在「请……」后面
    restart: desktop ? '退出并重新打开工作台' : '重新双击 start.bat',
    // 用在「请保持……开启」「请确认……仍在运行」里
    service: desktop ? '工作台' : 'start.bat 黑窗口',
  };
})(window);
