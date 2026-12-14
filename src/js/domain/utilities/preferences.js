window.Workbench.storeModules.preferences = function (state, domain) {
  'use strict';
  const { DASHBOARD_BG_KEY, WEATHER_CITY_KEY, THEME_KEY, PREFERENCES_KEY, DAY_MS, PREFERENCE_DEFAULTS,
    PREFERENCE_CHOICES } = domain.constants;

  function getDashboardBg() {
    try {
      return domain.storage.storage().getItem(DASHBOARD_BG_KEY) || '';
    } catch (err) {
      return '';
    }
  }

  function setDashboardBg(dataUrl) {
    try {
      if (!dataUrl) {
        domain.storage.storage().removeItem(DASHBOARD_BG_KEY);
      } else {
        domain.storage.storage().setItem(DASHBOARD_BG_KEY, dataUrl);
      }
      return true;
    } catch (err) {
      console.warn('背景图保存失败（可能超出存储上限）:', err);
      return false;
    }
  }

  function getWeatherCity() {
    try {
      return domain.storage.storage().getItem(WEATHER_CITY_KEY) || '北京';
    } catch (err) {
      return '北京';
    }
  }

  function setWeatherCity(city) {
    const clean = (city || '').trim() || '北京';
    try {
      domain.storage.storage().setItem(WEATHER_CITY_KEY, clean);
    } catch (err) {
      // ignore
    }
    return clean;
  }

  function getPreferences() {
    let saved = null;
    try {
      const raw = domain.storage.storage().getItem(PREFERENCES_KEY);
      saved = raw ? JSON.parse(raw) : null;
    } catch (err) {
      saved = null;
    }
    const prefs = {};
    Object.keys(PREFERENCE_DEFAULTS).forEach(function (key) {
      const value = saved && typeof saved === 'object' ? Number(saved[key]) : NaN;
      prefs[key] = PREFERENCE_CHOICES[key].indexOf(value) !== -1 ? value : PREFERENCE_DEFAULTS[key];
    });
    return prefs;
  }

  function setPreferences(patch) {
    const next = getPreferences();
    Object.keys(patch || {}).forEach(function (key) {
      if (!PREFERENCE_CHOICES[key]) return;
      const value = Number(patch[key]);
      if (PREFERENCE_CHOICES[key].indexOf(value) !== -1) next[key] = value;
    });
    domain.storage.writeStorage(PREFERENCES_KEY, next);
    return next;
  }

  // 已完成多久后自动归档；0 表示不自动归档
  function getAutoArchiveMs() {
    return getPreferences().autoArchiveDays * DAY_MS;
  }

  // 已删除任务在表盘保留多久（到期只隐藏，数据库不清理）
  function getDeletedRetentionMs() {
    return getPreferences().deletedRetentionDays * DAY_MS;
  }

  function getTheme() {
    try {
      const saved = domain.storage.storage().getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (err) {
      // ignore
    }
    return 'light';
  }

  function setTheme(theme) {
    const valid = theme === 'dark' ? 'dark' : 'light';
    try {
      domain.storage.storage().setItem(THEME_KEY, valid);
    } catch (err) {
      // ignore
    }
    return valid;
  }

  return {
    getDashboardBg, setDashboardBg, getWeatherCity, setWeatherCity, getPreferences,
    setPreferences, getAutoArchiveMs, getDeletedRetentionMs, getTheme, setTheme
  };
};
