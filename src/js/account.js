(function (global) {
  'use strict';

  // 账号：打开页面先选择或输入账号名登录（暂不需要密码），之后这个标签页的所有
  // 接口请求都带上账号名，本地服务据此读写该账号自己的数据库和员工目录。
  // 账号名单与账号名规则由本地服务（accounts.py）负责，这里只负责界面和请求。

  const Workbench = (global.Workbench = global.Workbench || {});

  const HEADER = 'X-Workbench-Account';
  const COOKIE = 'wb_account';
  // 不以 workbench_ 开头：这类键会被当作旧版浏览器数据迁移到本地服务
  const SESSION_KEY = 'wb_session_account';
  const LAST_KEY = 'wb_last_account';
  const THEME_KEY = 'wb_login_theme';

  let activeName = '';   // 本页面登录的账号，页面生命周期内不变（切换账号会重新加载页面）
  let activeInfo = null;
  let avatarFileInput = null;
  let topbarChipAvatar = null;
  let menuHeadAvatar = null;
  let resetAvatarMenuBtn = null;

  function readStore(store, key) {
    try { return global[store].getItem(key) || ''; } catch (err) { return ''; }
  }

  function writeStore(store, key, value) {
    try {
      if (value) global[store].setItem(key, value);
      else global[store].removeItem(key);
    } catch (err) { /* 存不进去不影响使用 */ }
  }

  function setCookie() {
    if (!activeName) return;
    // 图片、交付文件等直接打开的链接不带请求头，靠 Cookie 告诉本地服务是哪个账号
    document.cookie = COOKIE + '=' + encodeURIComponent(activeName) + '; path=/; SameSite=Strict';
  }

  function isOwnApi(input) {
    try {
      const url = new URL(typeof input === 'string' ? input : String(input && input.url || input), global.location.href);
      return url.origin === global.location.origin && url.pathname.indexOf('/api/') === 0;
    } catch (err) {
      return false;
    }
  }

  // 所有发往本地服务的请求自动带上账号名
  const nativeFetch = global.fetch.bind(global);
  global.fetch = function (input, init) {
    if (!activeName || !isOwnApi(input) || (typeof Request !== 'undefined' && input instanceof Request)) {
      return nativeFetch(input, init);
    }
    const opts = Object.assign({}, init || {});
    const headers = new Headers(opts.headers || {});
    headers.set(HEADER, encodeURIComponent(activeName));
    opts.headers = headers;
    return nativeFetch(input, opts);
  };

  async function getJson(method, path, body) {
    const opts = { method: method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const resp = await nativeFetch(path, opts);
    let data = null;
    try { data = await resp.json(); } catch (err) { data = null; }
    return { status: resp.status, data: data };
  }

  async function listAccounts() {
    const res = await getJson('GET', '/api/accounts');
    if (res.status !== 200 || !res.data || !res.data.ok) throw new Error('无法连接本地服务');
    return res.data.accounts || [];
  }

  function activate(info) {
    activeName = info.name;
    activeInfo = info;
    writeStore('sessionStorage', SESSION_KEY, info.name);
    writeStore('localStorage', LAST_KEY, info.name);
    setCookie();
    document.title = info.name + ' · 工作台';
  }

  // 本标签页刷新时沿用已登录的账号；新打开的页面先登录
  async function resumeSession() {
    const saved = readStore('sessionStorage', SESSION_KEY);
    if (!saved) return null;
    const list = await listAccounts();
    const found = list.find(function (a) { return a.name.toLowerCase() === saved.toLowerCase(); });
    if (!found) {
      writeStore('sessionStorage', SESSION_KEY, '');
      return null;
    }
    activate(found);
    return found;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function initial(name) {
    return Array.from(String(name || '?'))[0].toUpperCase();
  }

  function renderAvatarNode(node, acct) {
    if (!node || !acct) return;
    node.textContent = '';
    node.classList.toggle('admin', Boolean(acct.isAdmin));
    const url = String(acct.avatar || '').trim();
    if (!url) {
      node.classList.remove('has-image');
      node.textContent = initial(acct.name);
      return;
    }
    node.classList.add('has-image');
    const img = document.createElement('img');
    img.className = 'account-avatar-img';
    img.alt = '';
    img.src = url;
    img.addEventListener('error', function () {
      node.classList.remove('has-image');
      node.textContent = initial(acct.name);
    });
    node.append(img);
  }

  function syncTopbarAvatar() {
    if (!activeInfo) return;
    renderAvatarNode(topbarChipAvatar, activeInfo);
    renderAvatarNode(menuHeadAvatar, activeInfo);
    if (resetAvatarMenuBtn) {
      resetAvatarMenuBtn.hidden = !activeInfo.hasAvatar;
    }
  }

  async function saveAvatar(dataUrl) {
    if (!activeName) throw new Error('请先登录账号。');
    const resp = await global.fetch('/api/accounts/avatar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar: String(dataUrl || '') }),
    });
    let data = null;
    try { data = await resp.json(); } catch (err) { data = null; }
    if (resp.status !== 200 || !data || !data.ok || !data.account) {
      throw new Error((data && data.error && data.error.message) || '头像保存失败，请重试。');
    }
    activeInfo = data.account;
    syncTopbarAvatar();
    return activeInfo;
  }

  function pickAvatarFile() {
    if (!avatarFileInput) return;
    avatarFileInput.value = '';
    avatarFileInput.click();
  }

  // 登录界面：选一个已有账号，或输入账号名（不存在时可新建一个空的工作台）
  function showLogin(accounts) {
    const theme = readStore('localStorage', THEME_KEY);
    if (theme === 'dark' || theme === 'light') document.documentElement.setAttribute('data-theme', theme);
    const last = readStore('localStorage', LAST_KEY).toLowerCase();

    return new Promise(function (resolve) {
      const screen = el('div', 'login-screen');
      screen.id = 'loginScreen';
      const card = el('div', 'login-card');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-labelledby', 'loginTitle');
      const title = el('h1', 'login-title', '登录工作台');
      title.id = 'loginTitle';
      const sub = el('p', 'login-sub', '选择账号进入。每个账号的任务、人员、设置和模板各自保存，互相看不到。');
      card.append(title, sub);

      let busy = false;
      const error = el('p', 'login-error');
      error.hidden = true;

      function showError(message, isHint) {
        error.textContent = message;
        error.hidden = !message;
        error.classList.toggle('hint', Boolean(isHint));
      }

      async function login(name, create) {
        if (busy) return;
        busy = true;
        showError('');
        try {
          const res = await getJson('POST', '/api/accounts/login', { name: name, create: Boolean(create) });
          if (res.status === 200 && res.data && res.data.ok) {
            activate(res.data.account);
            screen.remove();
            document.documentElement.classList.remove('login-open');
            if (shell) shell.removeAttribute('aria-hidden');
            resolve(res.data.account);
            return;
          }
          if (res.status === 404 && res.data && res.data.notFound) {
            pendingCreate = name.trim();
            submit.textContent = '创建并进入';
            showError('账号「' + pendingCreate + '」还不存在。点击「创建并进入」会新建一个空的工作台。', true);
            return;
          }
          showError((res.data && res.data.error && res.data.error.message) || '登录失败，请重试。');
        } catch (err) {
          showError('无法连接本地服务，请确认 ' + Workbench.host.service + '开着。');
        } finally {
          busy = false;
        }
      }

      if (accounts.length) {
        const list = el('div', 'login-account-list');
        accounts.forEach(function (acct) {
          const btn = el('button', 'login-account-btn');
          btn.type = 'button';
          const avatar = el('span', 'login-account-avatar');
          renderAvatarNode(avatar, acct);
          const name = el('span', 'login-account-name', acct.name);
          btn.append(avatar, name);
          if (acct.isAdmin) btn.append(el('span', 'login-account-tag', '管理员'));
          if (acct.name.toLowerCase() === last) btn.append(el('span', 'login-account-tag last', '上次使用'));
          btn.addEventListener('click', function () { login(acct.name, false); });
          list.append(btn);
        });
        card.append(list, el('div', 'login-divider', '或输入账号名'));
      }

      const form = el('form', 'login-form');
      const input = el('input', 'field-input login-input');
      input.type = 'text';
      input.maxLength = 24;
      input.placeholder = '账号名（中文、字母、数字均可）';
      input.setAttribute('aria-label', '账号名');
      input.autocomplete = 'username';
      const submit = el('button', 'btn btn-primary login-submit', '进入');
      submit.type = 'submit';
      let pendingCreate = '';
      input.addEventListener('input', function () {
        if (pendingCreate && input.value.trim() !== pendingCreate) {
          pendingCreate = '';
          submit.textContent = '进入';
          showError('');
        }
      });
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        const name = input.value.trim();
        if (!name) {
          showError('请输入账号名。');
          input.focus();
          return;
        }
        login(name, pendingCreate === name);
      });
      form.append(input, submit);
      card.append(form, error, el('p', 'login-note', '暂不需要密码。'));
      screen.append(card);
      // 登录前背后的工作台不能滚动，读屏也只读登录框
      const shell = document.querySelector('.app-shell');
      if (shell) shell.setAttribute('aria-hidden', 'true');
      document.documentElement.classList.add('login-open');
      document.body.append(screen);
      if (!accounts.length) input.focus();
    });
  }

  async function leave(forget) {
    // 先把还没保存的改动交给本地服务，再回到登录界面；没存上时由用户决定要不要放弃
    try {
      if (Workbench.stateSync && Workbench.stateSync.ready) await Workbench.stateSync.ensureSaved();
    } catch (err) {
      if (!global.confirm('最近的改动还没有保存到本地服务，现在退出会丢失这些改动。仍要退出吗？')) return;
    }
    writeStore('localStorage', THEME_KEY, document.documentElement.getAttribute('data-theme') || '');
    writeStore('sessionStorage', SESSION_KEY, '');
    if (forget) writeStore('localStorage', LAST_KEY, '');
    global.location.reload();
  }

  // 顶栏右侧：当前账号，点开可切换账号或退出登录
  function mountTopbar() {
    const host = document.querySelector('.topbar-right');
    if (!host || !activeInfo || document.getElementById('accountChipBtn')) return;
    const wrap = el('div', 'account-chip-wrap');
    const btn = el('button', 'account-chip');
    btn.type = 'button';
    btn.id = 'accountChipBtn';
    btn.title = '当前账号：' + activeInfo.name;
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    topbarChipAvatar = el('span', 'account-chip-avatar');
    btn.append(
      topbarChipAvatar,
      el('span', 'account-chip-name', activeInfo.name)
    );

    const menu = el('div', 'account-menu');
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    const head = el('div', 'account-menu-head');
    menuHeadAvatar = el('span', 'account-menu-avatar');
    const headMeta = el('div', 'account-menu-meta');
    headMeta.append(el('strong', '', activeInfo.name), el('span', '', activeInfo.isAdmin ? '管理员账号' : '普通账号'));
    head.append(menuHeadAvatar, headMeta);

    avatarFileInput = document.createElement('input');
    avatarFileInput.type = 'file';
    avatarFileInput.accept = 'image/*';
    avatarFileInput.hidden = true;
    avatarFileInput.addEventListener('change', function () {
      const file = avatarFileInput.files && avatarFileInput.files[0];
      if (file && Workbench.uiParts && typeof Workbench.uiParts.handleImageFileForCrop === 'function') {
        Workbench.uiParts.handleImageFileForCrop(file, 'accountAvatar');
      }
      avatarFileInput.value = '';
    });

    const switchBtn = el('button', 'account-menu-item', '切换账号');
    switchBtn.type = 'button';
    switchBtn.setAttribute('role', 'menuitem');
    const avatarBtn = el('button', 'account-menu-item', '修改头像');
    avatarBtn.type = 'button';
    avatarBtn.setAttribute('role', 'menuitem');
    resetAvatarMenuBtn = el('button', 'account-menu-item', '恢复默认头像');
    resetAvatarMenuBtn.type = 'button';
    resetAvatarMenuBtn.setAttribute('role', 'menuitem');
    const logoutBtn = el('button', 'account-menu-item', '退出登录');
    logoutBtn.type = 'button';
    logoutBtn.setAttribute('role', 'menuitem');
    menu.append(head, switchBtn, avatarBtn, resetAvatarMenuBtn, logoutBtn);
    syncTopbarAvatar();

    function setOpen(open) {
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    btn.addEventListener('click', function (event) {
      event.stopPropagation();
      setOpen(menu.hidden);
    });
    document.addEventListener('click', function (event) {
      if (!wrap.contains(event.target)) setOpen(false);
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') setOpen(false);
    });
    switchBtn.addEventListener('click', function () { leave(false); });
    avatarBtn.addEventListener('click', function () {
      setOpen(false);
      pickAvatarFile();
    });
    resetAvatarMenuBtn.addEventListener('click', function () {
      setOpen(false);
      saveAvatar('')
        .then(function () {
          if (Workbench.uiParts && typeof Workbench.uiParts.showToast === 'function') {
            Workbench.uiParts.showToast('已恢复默认头像', { undoable: false });
          }
        })
        .catch(function (err) {
          if (Workbench.uiParts && typeof Workbench.uiParts.showToast === 'function') {
            Workbench.uiParts.showToast((err && err.message) || '恢复默认头像失败', { undoable: false });
          }
        });
    });
    logoutBtn.addEventListener('click', function () { leave(true); });

    wrap.append(btn, menu, avatarFileInput);
    host.insertBefore(wrap, host.firstChild);
  }

  // 多个标签页登录不同账号时，回到哪个页面就让文件链接按哪个账号打开
  function keepCookieFresh() {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') setCookie();
    });
    global.addEventListener('focus', setCookie);
  }

  // 返回登录后的账号信息；服务没开时抛出错误，由 app.js 重试
  async function ensureLogin() {
    const resumed = await resumeSession();
    const info = resumed || await showLogin(await listAccounts());
    keepCookieFresh();
    return info;
  }

  Workbench.account = {
    get name() { return activeName; },
    get info() { return activeInfo; },
    ensureLogin: ensureLogin,
    mountTopbar: mountTopbar,
    pickAvatarFile: pickAvatarFile,
    saveAvatar: saveAvatar,
    switchAccount: function () { return leave(false); },
    logout: function () { return leave(true); },
  };
})(window);
