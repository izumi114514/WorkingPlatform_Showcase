// 数据表盘：汇率、美债十年期利率、联邦基金利率、黄金价格、Nasdaq 科技七姐妹，每 5 分钟自动刷新；各板块可折叠。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自其他文件的函数
  function formatTimeWithSeconds() { return U.formatTimeWithSeconds.apply(this, arguments); }
  function showToast() { return U.showToast.apply(this, arguments); }

  // -------------------- 数据表盘（汇率 / 美债10Y / 黄金） --------------------

  const MARKET_SWAP_KEY = 'workbench_market_fx_swap_v1';
  S.marketDataCache = null;
  let marketFetching = false;
  let marketCountdownTimer = null;
  let marketFxSwap = (function () {
    try {
      const raw = global.localStorage.getItem(MARKET_SWAP_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        return {
          cny_jpy: Boolean(parsed.cny_jpy),
          cny_usd: Boolean(parsed.cny_usd),
          usd_jpy: Boolean(parsed.usd_jpy),
        };
      }
    } catch (err) {
      // ignore storage error
    }
    return { cny_jpy: false, cny_usd: false, usd_jpy: false };
  })();
  const marketFxAmounts = { cny_jpy: '100', cny_usd: '100', usd_jpy: '100' };

  function saveMarketFxSwap() {
    try {
      global.localStorage.setItem(MARKET_SWAP_KEY, JSON.stringify(marketFxSwap));
    } catch (err) {
      // ignore storage error
    }
  }

  function resolveMarketApiUrl(force) {
    const base = (global.location && global.location.protocol === 'file:')
      ? 'http://127.0.0.1:8765'
      : '';
    return base + '/api/market/dashboard' + (force ? '?force=1' : '');
  }

  function formatMarketRate(val) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '--';
    if (val < 0.1) return val.toFixed(5);
    return val.toFixed(4);
  }

  function formatMarketMoney(val, digits) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '--';
    return val.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function formatMarketCountdown(nextRefreshAt) {
    if (!nextRefreshAt) return '';
    const remainSec = Math.max(0, Math.ceil((nextRefreshAt - Date.now()) / 1000));
    const min = Math.floor(remainSec / 60);
    const sec = remainSec % 60;
    return '距下次更新 ' + min + '分' + (sec < 10 ? '0' : '') + sec + '秒';
  }

  function updateMarketCountdownUI() {
    if (!els.marketCountdownText || !els.marketCountdownSep) return;
    if (!S.marketDataCache || !S.marketDataCache.nextRefreshAt) {
      els.marketCountdownSep.hidden = true;
      els.marketCountdownText.hidden = true;
      return;
    }
    els.marketCountdownSep.hidden = false;
    els.marketCountdownText.hidden = false;
    els.marketCountdownText.textContent = formatMarketCountdown(S.marketDataCache.nextRefreshAt);
  }

  function ensureMarketAutoTicker() {
    if (marketCountdownTimer) return;
    marketCountdownTimer = setInterval(function () {
      if (S.currentView !== 'utilities' || S.activeUtilityView !== 'market') return;
      updateMarketCountdownUI();
      if (
        !marketFetching &&
        S.marketDataCache &&
        S.marketDataCache.nextRefreshAt &&
        Date.now() >= S.marketDataCache.nextRefreshAt + 1500
      ) {
        loadMarketDashboard(false);
      }
    }, 1000);
  }

  function renderMarketFx(fx) {
    if (!els.marketFxGrid) return;
    els.marketFxGrid.textContent = '';

    if (!fx || !fx.ok) {
      els.marketFxMeta.textContent = '暂无可用汇率数据';
      if (els.marketFxError) {
        els.marketFxError.hidden = false;
        els.marketFxError.textContent = (fx && fx.error) || '暂时无法获取最新汇率，请稍后点击「立即刷新」。';
      }
      return;
    }

    if (els.marketFxError) {
      if (fx.stale && fx.staleError) {
        els.marketFxError.hidden = false;
        els.marketFxError.textContent = '本轮抓取暂未连通，当前展示上次缓存（' + fx.staleError + '）';
      } else {
        els.marketFxError.hidden = true;
      }
    }

    const metaParts = [];
    if (fx.source) metaParts.push('来源：' + fx.source);
    if (fx.quoteTime) metaParts.push('报价时间：' + fx.quoteTime);
    els.marketFxMeta.textContent = metaParts.join(' · ') || '实时汇率';

    const pairs = [
      {
        key: 'cny_jpy',
        normal: { title: '中日汇率', base: 'CNY', quote: 'JPY', baseName: '人民币', quoteName: '日元', rate: fx.cnyToJpy, prev: fx.prevCnyToJpy },
        swapped: {
          title: '日中汇率',
          base: 'JPY',
          quote: 'CNY',
          baseName: '日元',
          quoteName: '人民币',
          rate: fx.cnyToJpy ? (1 / fx.cnyToJpy) : null,
          prev: fx.prevCnyToJpy ? (1 / fx.prevCnyToJpy) : null,
        },
      },
      {
        key: 'cny_usd',
        normal: {
          title: '中美汇率',
          base: 'CNY',
          quote: 'USD',
          baseName: '人民币',
          quoteName: '美元',
          rate: fx.usdToCny ? (1 / fx.usdToCny) : null,
          prev: fx.prevUsdToCny ? (1 / fx.prevUsdToCny) : null,
        },
        swapped: { title: '美中汇率', base: 'USD', quote: 'CNY', baseName: '美元', quoteName: '人民币', rate: fx.usdToCny, prev: fx.prevUsdToCny },
      },
      {
        key: 'usd_jpy',
        normal: { title: '美日汇率', base: 'USD', quote: 'JPY', baseName: '美元', quoteName: '日元', rate: fx.usdToJpy, prev: fx.prevUsdToJpy },
        swapped: {
          title: '日美汇率',
          base: 'JPY',
          quote: 'USD',
          baseName: '日元',
          quoteName: '美元',
          rate: fx.usdToJpy ? (1 / fx.usdToJpy) : null,
          prev: fx.prevUsdToJpy ? (1 / fx.prevUsdToJpy) : null,
        },
      },
    ];

    pairs.forEach(function (pair) {
      const isSwapped = Boolean(marketFxSwap[pair.key]);
      const cfg = isSwapped ? pair.swapped : pair.normal;

      const card = document.createElement('article');
      card.className = 'market-fx-card';

      const head = document.createElement('div');
      head.className = 'market-fx-card-head';

      const info = document.createElement('div');
      info.className = 'market-fx-pair-info';
      const titleEl = document.createElement('span');
      titleEl.className = 'market-fx-pair-title';
      titleEl.textContent = cfg.title;
      const codeEl = document.createElement('span');
      codeEl.className = 'market-fx-pair-code';
      codeEl.textContent = '1 ' + cfg.base + ' → ' + cfg.quote;
      info.append(titleEl, codeEl);

      const swapBtn = document.createElement('button');
      swapBtn.type = 'button';
      swapBtn.className = 'market-fx-swap-btn';
      swapBtn.textContent = '⇄ 互换';
      swapBtn.title = '切换为 ' + (isSwapped ? pair.normal.title : pair.swapped.title);
      swapBtn.addEventListener('click', function () {
        marketFxSwap[pair.key] = !marketFxSwap[pair.key];
        saveMarketFxSwap();
        renderMarketFx(fx);
      });

      head.append(info, swapBtn);

      const rateRow = document.createElement('div');
      rateRow.className = 'market-fx-rate-row';

      const mainWrap = document.createElement('div');
      const mainVal = document.createElement('span');
      mainVal.className = 'market-fx-rate-main';
      mainVal.textContent = formatMarketRate(cfg.rate);
      const unitEl = document.createElement('span');
      unitEl.className = 'market-fx-rate-unit';
      unitEl.textContent = cfg.quote;
      mainWrap.append(mainVal, unitEl);
      rateRow.appendChild(mainWrap);

      if (typeof cfg.rate === 'number' && typeof cfg.prev === 'number' && cfg.prev > 0) {
        const pct = ((cfg.rate - cfg.prev) / cfg.prev) * 100;
        const delta = document.createElement('span');
        delta.className = 'market-delta-pill ' + (pct > 0.005 ? 'is-up' : (pct < -0.005 ? 'is-down' : ''));
        delta.textContent = (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%';
        rateRow.appendChild(delta);
      }

      const subEl = document.createElement('p');
      subEl.className = 'market-fx-sub';
      if (typeof cfg.rate === 'number' && Number.isFinite(cfg.rate)) {
        if (cfg.base === 'JPY') {
          subEl.textContent = '100 日元 = ' + (cfg.rate * 100).toFixed(4) + ' ' + cfg.quoteName;
        } else {
          subEl.textContent = '100 ' + cfg.baseName + ' = ' + formatMarketMoney(cfg.rate * 100, 2) + ' ' + cfg.quoteName;
        }
      } else {
        subEl.textContent = '暂无报价';
      }

      const calcRow = document.createElement('div');
      calcRow.className = 'market-fx-calc';
      const amtInput = document.createElement('input');
      amtInput.type = 'number';
      amtInput.min = '0';
      amtInput.step = 'any';
      amtInput.className = 'market-fx-calc-input';
      amtInput.ariaLabel = cfg.title + '换算金额';
      amtInput.value = marketFxAmounts[pair.key] || '100';

      const baseTag = document.createElement('span');
      baseTag.textContent = cfg.base + ' ≈';

      const outEl = document.createElement('span');
      outEl.className = 'market-fx-calc-out';

      const syncCalc = function () {
        const num = parseFloat(amtInput.value);
        if (!Number.isFinite(num) || num < 0 || typeof cfg.rate !== 'number') {
          outEl.textContent = '-- ' + cfg.quote;
        } else {
          outEl.textContent = formatMarketMoney(num * cfg.rate, 2) + ' ' + cfg.quote;
        }
      };
      syncCalc();

      amtInput.addEventListener('input', function () {
        marketFxAmounts[pair.key] = amtInput.value;
        syncCalc();
      });

      calcRow.append(amtInput, baseTag, outEl);
      card.append(head, rateRow, subEl, calcRow);
      els.marketFxGrid.appendChild(card);
    });
  }

  function renderMarketUs10y(us10y) {
    if (!els.marketUs10yContent) return;

    if (!us10y || !us10y.ok) {
      els.marketUs10yMeta.textContent = '暂无可用国债利率数据';
      if (els.marketUs10yBadge) els.marketUs10yBadge.hidden = true;
      if (els.marketUs10yError) {
        els.marketUs10yError.hidden = false;
        els.marketUs10yError.textContent = (us10y && us10y.error) || '暂时无法获取十年期美债基准利率。';
      }
      els.marketUs10yValue.textContent = '--%';
      if (els.marketUs10yChange) els.marketUs10yChange.hidden = true;
      els.marketUs10yDetails.textContent = '';
      return;
    }

    if (els.marketUs10yError) {
      if (us10y.stale && us10y.staleError) {
        els.marketUs10yError.hidden = false;
        els.marketUs10yError.textContent = '本轮抓取暂未连通，暂显示上次缓存（' + us10y.staleError + '）';
      } else {
        els.marketUs10yError.hidden = true;
      }
    }

    const metaParts = [];
    if (us10y.source) metaParts.push('来源：' + us10y.source);
    if (us10y.quoteTime) metaParts.push('时间：' + us10y.quoteTime);
    els.marketUs10yMeta.textContent = metaParts.join(' · ');

    if (els.marketUs10yBadge) {
      els.marketUs10yBadge.hidden = false;
      els.marketUs10yBadge.className = 'market-tag-pill' + (us10y.stale ? ' is-stale' : '');
      els.marketUs10yBadge.textContent = us10y.stale
        ? '缓存数据'
        : (us10y.isRealtime ? '盘中实时' : '官方日基准');
    }

    els.marketUs10yValue.textContent =
      typeof us10y.yieldPct === 'number' ? (us10y.yieldPct.toFixed(3) + '%') : '--%';

    if (els.marketUs10yChange) {
      if (typeof us10y.changeBp === 'number' && Number.isFinite(us10y.changeBp)) {
        const bp = us10y.changeBp;
        els.marketUs10yChange.hidden = false;
        els.marketUs10yChange.className = 'market-delta-pill ' + (bp > 0.05 ? 'is-up' : (bp < -0.05 ? 'is-down' : ''));
        els.marketUs10yChange.textContent = (bp >= 0 ? '+' : '') + bp.toFixed(1) + ' BP';
      } else {
        els.marketUs10yChange.hidden = true;
      }
    }

    els.marketUs10yDetails.textContent = '';
    const kvItems = [];
    if (typeof us10y.prevYieldPct === 'number') {
      kvItems.push(['前收 / 上期利率', us10y.prevYieldPct.toFixed(3) + '%']);
    }
    const fed = us10y.fedBenchmark;
    if (fed && typeof fed.yieldPct === 'number') {
      kvItems.push([
        '美联储 FRED 基准 (DGS10)',
        fed.yieldPct.toFixed(3) + '%' + (fed.observationDate ? ('（' + fed.observationDate + '）') : ''),
      ]);
    }
    kvItems.push(['主要报价源', us10y.source || '—']);
    kvItems.push(['最新报价时间', us10y.quoteTime || '—']);

    kvItems.forEach(function (pair) {
      const box = document.createElement('div');
      box.className = 'market-kv-item';
      const dt = document.createElement('dt');
      dt.textContent = pair[0];
      const dd = document.createElement('dd');
      dd.textContent = pair[1];
      box.append(dt, dd);
      els.marketUs10yDetails.appendChild(box);
    });
  }

  function renderMarketGold(gold) {
    if (!els.marketGoldContent) return;

    if (!gold || !gold.ok) {
      els.marketGoldMeta.textContent = '暂无可用黄金行情数据';
      if (els.marketGoldBadge) els.marketGoldBadge.hidden = true;
      if (els.marketGoldError) {
        els.marketGoldError.hidden = false;
        els.marketGoldError.textContent = (gold && gold.error) || '暂时无法获取今日黄金价格。';
      }
      els.marketGoldUsdValue.textContent = '--';
      els.marketGoldCnyValue.textContent = '--';
      if (els.marketGoldUsdChange) els.marketGoldUsdChange.hidden = true;
      els.marketGoldFoot.textContent = '';
      return;
    }

    if (els.marketGoldError) {
      if (gold.stale && gold.staleError) {
        els.marketGoldError.hidden = false;
        els.marketGoldError.textContent = '本轮抓取暂未连通，暂显示上次缓存（' + gold.staleError + '）';
      } else {
        els.marketGoldError.hidden = true;
      }
    }

    const metaParts = [];
    if (gold.source) metaParts.push('来源：' + gold.source);
    if (gold.quoteTime) metaParts.push('报价时间：' + gold.quoteTime);
    els.marketGoldMeta.textContent = metaParts.join(' · ');

    if (els.marketGoldBadge) {
      els.marketGoldBadge.hidden = false;
      els.marketGoldBadge.className = 'market-tag-pill ' + (gold.stale ? 'is-stale' : 'is-gold');
      els.marketGoldBadge.textContent = gold.stale ? '缓存数据' : 'XAU 现货/基准';
    }

    els.marketGoldUsdValue.textContent =
      typeof gold.usdPerOz === 'number' ? ('$' + formatMarketMoney(gold.usdPerOz, 2)) : '--';

    if (els.marketGoldUsdChange) {
      if (typeof gold.changePct === 'number' && Number.isFinite(gold.changePct)) {
        const pct = gold.changePct;
        const chgText = (typeof gold.changeUsd === 'number'
          ? ((gold.changeUsd >= 0 ? '+' : '') + gold.changeUsd.toFixed(2) + ' / ')
          : '') + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%';
        els.marketGoldUsdChange.hidden = false;
        els.marketGoldUsdChange.className = 'market-delta-pill ' + (pct > 0.01 ? 'is-up' : (pct < -0.01 ? 'is-down' : ''));
        els.marketGoldUsdChange.textContent = chgText;
      } else {
        els.marketGoldUsdChange.hidden = true;
      }
    }

    els.marketGoldUsdSub.textContent =
      typeof gold.prevUsdPerOz === 'number'
        ? ('昨收 $' + formatMarketMoney(gold.prevUsdPerOz, 2) + ' / 盎司')
        : '国际现货 / COMEX 黄金基准';

    els.marketGoldCnyValue.textContent =
      typeof gold.cnyPerGram === 'number' ? ('¥' + formatMarketMoney(gold.cnyPerGram, 2)) : '--';

    if (typeof gold.cnyPerOz === 'number') {
      els.marketGoldCnySub.textContent =
        '折合 ¥' + formatMarketMoney(gold.cnyPerOz, 2) + ' / 盎司' +
        (gold.cnyBasis ? ('（' + gold.cnyBasis + '）') : '');
    } else {
      els.marketGoldCnySub.textContent = gold.cnyBasis || '按 1 金衡盎司 = 31.1035 克实时折算';
    }

    els.marketGoldFoot.textContent = '';
    const footChips = [];
    footChips.push('换算常数：1 盎司 = 31.1035 克');
    if (typeof gold.usdToCnyUsed === 'number') {
      footChips.push('折算汇率：1 USD = ' + gold.usdToCnyUsed.toFixed(4) + ' CNY');
    }
    if (typeof gold.sgeCnyPerGram === 'number') {
      footChips.push('上海金 Au(T+D) 参考：¥' + formatMarketMoney(gold.sgeCnyPerGram, 2) + ' / 克');
    }
    footChips.forEach(function (txt) {
      const sp = document.createElement('span');
      sp.textContent = txt;
      els.marketGoldFoot.appendChild(sp);
    });
  }

  function renderMarketFedFunds(fed) {
    if (!els.marketFedFundsContent) return;

    if (!fed || !fed.ok) {
      els.marketFedFundsMeta.textContent = '暂无可用联邦基金利率数据';
      if (els.marketFedFundsBadge) els.marketFedFundsBadge.hidden = true;
      if (els.marketFedFundsError) {
        els.marketFedFundsError.hidden = false;
        els.marketFedFundsError.textContent = (fed && fed.error) || '暂时无法获取美联储联邦基金利率。';
      }
      els.marketFedFundsValue.textContent = '--%';
      if (els.marketFedFundsChange) els.marketFedFundsChange.hidden = true;
      els.marketFedFundsDetails.textContent = '';
      return;
    }

    if (els.marketFedFundsError) {
      if (fed.stale && fed.staleError) {
        els.marketFedFundsError.hidden = false;
        els.marketFedFundsError.textContent = '本轮抓取暂未连通，暂显示上次缓存（' + fed.staleError + '）';
      } else {
        els.marketFedFundsError.hidden = true;
      }
    }

    const metaParts = [];
    if (fed.source) metaParts.push('来源：' + fed.source);
    if (fed.effectiveDate) metaParts.push('生效日：' + fed.effectiveDate);
    els.marketFedFundsMeta.textContent = metaParts.join(' · ');

    if (els.marketFedFundsBadge) {
      els.marketFedFundsBadge.hidden = false;
      els.marketFedFundsBadge.className = 'market-tag-pill' + (fed.stale ? ' is-stale' : '');
      els.marketFedFundsBadge.textContent = fed.stale ? '缓存数据' : '美联储政策基准';
    }

    if (fed.targetRangeText) {
      els.marketFedFundsValue.textContent = fed.targetRangeText;
      els.marketFedFundsValue.classList.add('market-hero-num-range');
      els.marketFedFundsSub.textContent =
        typeof fed.effectiveRate === 'number'
          ? ('联邦基金目标利率区间 · 有效利率 (EFFR) ' + fed.effectiveRate.toFixed(2) + '%')
          : '美联储联邦基金目标利率区间（FOMC Target Range）';
    } else if (typeof fed.effectiveRate === 'number') {
      els.marketFedFundsValue.textContent = fed.effectiveRate.toFixed(2) + '%';
      els.marketFedFundsValue.classList.remove('market-hero-num-range');
      els.marketFedFundsSub.textContent = '有效联邦基金利率（Effective Federal Funds Rate）';
    } else {
      els.marketFedFundsValue.textContent = '--%';
    }

    if (els.marketFedFundsChange) {
      if (typeof fed.changeBp === 'number' && Number.isFinite(fed.changeBp)) {
        const bp = fed.changeBp;
        els.marketFedFundsChange.hidden = false;
        els.marketFedFundsChange.className = 'market-delta-pill ' + (bp > 0.05 ? 'is-up' : (bp < -0.05 ? 'is-down' : ''));
        els.marketFedFundsChange.textContent = Math.abs(bp) < 0.05
          ? 'EFFR 0.0 BP'
          : ('EFFR ' + (bp >= 0 ? '+' : '') + bp.toFixed(1) + ' BP');
      } else {
        els.marketFedFundsChange.hidden = true;
      }
    }

    els.marketFedFundsDetails.textContent = '';
    const kvItems = [];
    if (typeof fed.effectiveRate === 'number') {
      kvItems.push([
        '有效联邦基金利率 (EFFR)',
        fed.effectiveRate.toFixed(2) + '%' + (typeof fed.prevEffectiveRate === 'number' ? ('（前值 ' + fed.prevEffectiveRate.toFixed(2) + '%）') : ''),
      ]);
    }
    if (fed.targetRangeText) {
      kvItems.push(['FOMC 目标区间', fed.targetRangeText]);
    }
    if (typeof fed.volumeInBillions === 'number') {
      kvItems.push(['隔夜成交规模', '$' + fed.volumeInBillions.toFixed(1) + 'B']);
    }
    kvItems.push(['主要报价源', fed.source || '—']);
    kvItems.push(['生效日期', fed.effectiveDate || '—']);

    kvItems.slice(0, 4).forEach(function (pair) {
      const box = document.createElement('div');
      box.className = 'market-kv-item';
      const dt = document.createElement('dt');
      dt.textContent = pair[0];
      const dd = document.createElement('dd');
      dd.textContent = pair[1];
      box.append(dt, dd);
      els.marketFedFundsDetails.appendChild(box);
    });
  }

  // -------------------- 板块折叠 --------------------
  // 汇率 / 美联储利率（两张卡一起）/ 黄金 / Nasdaq 七姐妹各自可折叠，折叠后只留标题行。界面偏好，记在浏览器里。
  const MARKET_COLLAPSE_KEY = 'workbench_market_blocks_collapsed_v1';
  let marketCollapsed = (function () {
    try {
      const raw = JSON.parse(global.localStorage.getItem(MARKET_COLLAPSE_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch (e) { return []; }
  })();

  function applyMarketCollapse() {
    document.querySelectorAll('.market-panel[data-market-block]').forEach(function (panel) {
      panel.classList.toggle('is-collapsed', marketCollapsed.indexOf(panel.dataset.marketBlock) !== -1);
    });
    document.querySelectorAll('[data-market-collapse]').forEach(function (btn) {
      const collapsed = marketCollapsed.indexOf(btn.dataset.marketCollapse) !== -1;
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    });
  }

  function toggleMarketBlock(key) {
    const i = marketCollapsed.indexOf(key);
    if (i === -1) marketCollapsed.push(key); else marketCollapsed.splice(i, 1);
    try { global.localStorage.setItem(MARKET_COLLAPSE_KEY, JSON.stringify(marketCollapsed)); } catch (e) {}
    applyMarketCollapse();
  }

  // -------------------- Nasdaq 科技七姐妹 --------------------
  const NASDAQ_RANGE_KEY = 'workbench_market_nasdaq_range_v1';
  const NASDAQ_RANGES = {
    '1d': { label: '1 天', basis: '较上一交易日收盘' },
    '7d': { label: '7 天', basis: '较 7 天前收盘' },
    '30d': { label: '30 天', basis: '较 30 天前收盘' },
  };
  let nasdaqRange = (function () {
    try {
      const saved = global.localStorage.getItem(NASDAQ_RANGE_KEY);
      if (NASDAQ_RANGES[saved]) return saved;
    } catch (e) {}
    return '1d';
  })();

  function trendClass(pct) {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return '';
    return pct > 0.005 ? 'is-up' : (pct < -0.005 ? 'is-down' : '');
  }

  // 小走势图：起点是对比的基准价，虚线标出基准；美股按美国习惯绿涨红跌（颜色在 CSS 里按板块区分）
  function createSparkline(series, base, cls) {
    const NS = 'http://www.w3.org/2000/svg';
    const W = 120;
    const H = 34;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('class', 'market-spark ' + cls);
    svg.setAttribute('aria-hidden', 'true');
    const values = (series || []).filter(function (v) { return typeof v === 'number' && Number.isFinite(v); });
    if (values.length < 2) return svg;
    let min = Math.min.apply(null, values.concat([base]));
    let max = Math.max.apply(null, values.concat([base]));
    if (max - min < 1e-9) { max += 1; min -= 1; }
    const pad = 3;
    const y = function (v) { return pad + (H - pad * 2) * (1 - (v - min) / (max - min)); };
    const x = function (i) { return (W * i) / (values.length - 1); };
    const baseLine = document.createElementNS(NS, 'line');
    baseLine.setAttribute('x1', '0');
    baseLine.setAttribute('x2', String(W));
    baseLine.setAttribute('y1', y(base).toFixed(1));
    baseLine.setAttribute('y2', y(base).toFixed(1));
    baseLine.setAttribute('class', 'market-spark-base');
    svg.appendChild(baseLine);
    const line = document.createElementNS(NS, 'polyline');
    line.setAttribute('points', values.map(function (v, i) { return x(i).toFixed(1) + ',' + y(v).toFixed(1); }).join(' '));
    line.setAttribute('class', 'market-spark-line');
    svg.appendChild(line);
    return svg;
  }

  function renderMarketNasdaq(nasdaq) {
    const list = document.getElementById('marketNasdaqList');
    if (!list) return;
    const meta = document.getElementById('marketNasdaqMeta');
    const badge = document.getElementById('marketNasdaqBadge');
    const errorEl = document.getElementById('marketNasdaqError');
    const foot = document.getElementById('marketNasdaqFoot');
    document.querySelectorAll('#marketNasdaqRangePicker [data-nasdaq-range]').forEach(function (btn) {
      const active = btn.dataset.nasdaqRange === nasdaqRange;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    if (nasdaq === undefined) return; // 还没拿到行情，只同步区间按钮
    list.textContent = '';

    if (!nasdaq || !nasdaq.ok) {
      meta.textContent = '暂无可用股价数据';
      badge.hidden = true;
      errorEl.hidden = false;
      errorEl.textContent = (nasdaq && nasdaq.error) || '暂时无法获取 Nasdaq 股价。';
      foot.textContent = '';
      return;
    }

    if (nasdaq.stale && nasdaq.staleError) {
      errorEl.hidden = false;
      errorEl.textContent = '本轮抓取暂未连通，暂显示上次缓存（' + nasdaq.staleError + '）';
    } else {
      errorEl.hidden = true;
    }
    const metaParts = [];
    if (nasdaq.source) metaParts.push('来源：' + nasdaq.source);
    if (nasdaq.quoteTime) metaParts.push('报价时间：' + nasdaq.quoteTime);
    meta.textContent = metaParts.join(' · ');
    badge.hidden = false;
    if (nasdaq.stale) {
      badge.className = 'market-tag-pill is-stale';
      badge.textContent = '缓存数据';
    } else {
      badge.className = 'market-tag-pill' + (nasdaq.marketState === 'open' ? ' is-open' : ' is-closed');
      badge.textContent = nasdaq.marketState === 'open' ? '交易中' : '已收盘';
    }

    const range = NASDAQ_RANGES[nasdaqRange];
    const head = document.createElement('div');
    head.className = 'market-stock-row is-head';
    head.setAttribute('role', 'row');
    ['公司', '走势（' + range.label + '）', '最新价', '涨跌（' + range.basis + '）'].forEach(function (text) {
      const cell = document.createElement('span');
      cell.setAttribute('role', 'columnheader');
      cell.textContent = text;
      head.appendChild(cell);
    });
    list.appendChild(head);

    (nasdaq.stocks || []).forEach(function (stock) {
      const period = (stock.periods || {})[nasdaqRange];
      const pct = period ? period.changePct : null;
      const cls = trendClass(pct);
      const row = document.createElement('div');
      row.className = 'market-stock-row';
      row.setAttribute('role', 'row');

      const nameCell = document.createElement('div');
      nameCell.className = 'market-stock-name';
      nameCell.setAttribute('role', 'cell');
      const ticker = document.createElement('span');
      ticker.className = 'market-stock-ticker';
      ticker.textContent = stock.symbol;
      const nameText = document.createElement('div');
      nameText.className = 'market-stock-name-text';
      const zh = document.createElement('strong');
      zh.textContent = stock.nameZh || stock.symbol;
      const en = document.createElement('span');
      en.textContent = stock.name || '';
      nameText.append(zh, en);
      nameCell.append(ticker, nameText);

      const sparkCell = document.createElement('div');
      sparkCell.className = 'market-stock-spark';
      sparkCell.setAttribute('role', 'cell');
      if (period) sparkCell.appendChild(createSparkline(period.series, period.base, cls));

      const priceCell = document.createElement('div');
      priceCell.className = 'market-stock-price';
      priceCell.setAttribute('role', 'cell');
      priceCell.textContent = '$' + formatMarketMoney(stock.price, 2);
      if (stock.quoteTime) priceCell.title = '报价时间：' + stock.quoteTime;

      const changeCell = document.createElement('div');
      changeCell.className = 'market-stock-change';
      changeCell.setAttribute('role', 'cell');
      if (period) {
        const pill = document.createElement('span');
        pill.className = 'market-delta-pill ' + cls;
        pill.textContent = (period.change >= 0 ? '+' : '') + period.change.toFixed(2) + ' / ' +
          (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%';
        pill.title = '基准价 $' + formatMarketMoney(period.base, 2);
        changeCell.appendChild(pill);
      } else {
        changeCell.textContent = '--';
      }

      row.append(nameCell, sparkCell, priceCell, changeCell);
      list.appendChild(row);
    });

    foot.textContent = '1 天：和上一交易日收盘价比，走势为当天行情；7 天 / 30 天：和 7 / 30 天前最近一个交易日的收盘价比，走势为每日收盘价。按美股习惯绿涨红跌，价格单位美元。';
  }

  // -------------------- 布伦特原油（价格 + 1 天 / 7 天 / 30 天折线图） --------------------
  const BRENT_RANGE_KEY = 'workbench_market_brent_range_v1';
  const BRENT_RANGES = {
    '1d': { label: '1 天', basis: '较上一交易日收盘' },
    '7d': { label: '7 天', basis: '较 7 天前' },
    '30d': { label: '30 天', basis: '较 30 天前' },
  };
  let brentRange = (function () {
    try {
      const saved = global.localStorage.getItem(BRENT_RANGE_KEY);
      if (BRENT_RANGES[saved]) return saved;
    } catch (e) {}
    return '1d';
  })();

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // 时间按本机时区显示；1 天只看时分，7 天带日期和时分，30 天只看日期
  function formatBrentTime(tsSec, rangeKey, forAxis) {
    const d = new Date(tsSec * 1000);
    const hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    const md = pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    if (rangeKey === '1d') return hm;
    if (rangeKey === '30d' || forAxis) return md;
    return md + ' ' + hm;
  }

  function brentEl(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // 价格折线图：线和面积用拉伸的 SVG 画，坐标文字和悬停提示用 HTML 叠在上面（不会被拉伸变形）
  function drawBrentChart(container, period, rangeKey, cls) {
    container.textContent = '';
    container.className = 'market-brent-chart' + (cls ? ' ' + cls : '');
    const pts = period && Array.isArray(period.points) ? period.points.filter(function (p) {
      return Array.isArray(p) && typeof p[1] === 'number' && Number.isFinite(p[1]);
    }) : [];
    if (pts.length < 2) {
      container.appendChild(brentEl('div', 'market-brent-empty', '这个区间暂无走势数据'));
      return;
    }
    const NS = 'http://www.w3.org/2000/svg';
    const values = pts.map(function (p) { return p[1]; });
    let min = Math.min.apply(null, values.concat([period.base]));
    let max = Math.max.apply(null, values.concat([period.base]));
    if (max - min < 1e-9) { max += 1; min -= 1; }
    const margin = (max - min) * 0.08;
    min -= margin;
    max += margin;
    const xPct = function (i) { return (i / (pts.length - 1)) * 100; };
    const yPct = function (v) { return (1 - (v - min) / (max - min)) * 100; };

    const plot = brentEl('div', 'market-brent-plot');
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    [0, 50, 100].forEach(function (y) {
      const grid = document.createElementNS(NS, 'line');
      grid.setAttribute('x1', '0');
      grid.setAttribute('x2', '100');
      grid.setAttribute('y1', String(y));
      grid.setAttribute('y2', String(y));
      grid.setAttribute('class', 'market-brent-grid');
      svg.appendChild(grid);
    });
    const coords = pts.map(function (p, i) { return xPct(i).toFixed(2) + ',' + yPct(p[1]).toFixed(2); });
    const area = document.createElementNS(NS, 'polygon');
    area.setAttribute('points', coords.join(' ') + ' 100,100 0,100');
    area.setAttribute('class', 'market-brent-area');
    svg.appendChild(area);
    const baseLine = document.createElementNS(NS, 'line');
    baseLine.setAttribute('x1', '0');
    baseLine.setAttribute('x2', '100');
    baseLine.setAttribute('y1', yPct(period.base).toFixed(2));
    baseLine.setAttribute('y2', yPct(period.base).toFixed(2));
    baseLine.setAttribute('class', 'market-brent-base');
    svg.appendChild(baseLine);
    const line = document.createElementNS(NS, 'polyline');
    line.setAttribute('points', coords.join(' '));
    line.setAttribute('class', 'market-brent-line');
    svg.appendChild(line);
    plot.appendChild(svg);

    // 右侧价格刻度：上、中、下三档
    const yAxis = brentEl('div', 'market-brent-yaxis');
    [max, (max + min) / 2, min].forEach(function (v, i) {
      const tick = brentEl('span', '', formatMarketMoney(v, 2));
      tick.style.top = (i * 50) + '%';
      yAxis.appendChild(tick);
    });
    // 底部时间刻度：起点、中间、终点
    const xAxis = brentEl('div', 'market-brent-xaxis');
    [0, Math.floor((pts.length - 1) / 2), pts.length - 1].forEach(function (idx, i) {
      const tick = brentEl('span', '', formatBrentTime(pts[idx][0], rangeKey, true));
      tick.style.left = xPct(idx) + '%';
      tick.className = i === 0 ? 'is-start' : (i === 2 ? 'is-end' : '');
      xAxis.appendChild(tick);
    });

    // 悬停：竖线 + 圆点 + 提示（时间、价格、相对基准的涨跌）
    const cross = brentEl('div', 'market-brent-cross');
    const dot = brentEl('div', 'market-brent-dot');
    const tip = brentEl('div', 'market-brent-tip');
    cross.hidden = true;
    dot.hidden = true;
    tip.hidden = true;
    plot.append(cross, dot, tip);
    plot.addEventListener('mousemove', function (e) {
      const rect = plot.getBoundingClientRect();
      if (!rect.width) return;
      const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const i = Math.round(frac * (pts.length - 1));
      const x = xPct(i);
      const y = yPct(pts[i][1]);
      const diff = pts[i][1] - period.base;
      cross.style.left = x + '%';
      dot.style.left = x + '%';
      dot.style.top = y + '%';
      tip.textContent = formatBrentTime(pts[i][0], rangeKey, false) + ' · $' + formatMarketMoney(pts[i][1], 2) +
        '（' + (diff >= 0 ? '+' : '') + (diff / period.base * 100).toFixed(2) + '%）';
      tip.style.left = x + '%';
      tip.classList.toggle('is-flip', x > 60);
      cross.hidden = false;
      dot.hidden = false;
      tip.hidden = false;
    });
    plot.addEventListener('mouseleave', function () {
      cross.hidden = true;
      dot.hidden = true;
      tip.hidden = true;
    });

    container.append(plot, yAxis, xAxis);
    container.setAttribute('aria-label', '布伦特原油价格折线图（' + BRENT_RANGES[rangeKey].label + '）：从 $' +
      formatMarketMoney(pts[0][1], 2) + ' 到 $' + formatMarketMoney(pts[pts.length - 1][1], 2));
  }

  function renderMarketBrent(brent) {
    const body = document.getElementById('marketBrentBody');
    if (!body) return;
    const meta = document.getElementById('marketBrentMeta');
    const badge = document.getElementById('marketBrentBadge');
    const errorEl = document.getElementById('marketBrentError');
    const priceEl = document.getElementById('marketBrentPrice');
    const changeEl = document.getElementById('marketBrentChange');
    const basisEl = document.getElementById('marketBrentBasis');
    const statsEl = document.getElementById('marketBrentStats');
    const chart = document.getElementById('marketBrentChart');
    const foot = document.getElementById('marketBrentFoot');
    document.querySelectorAll('#marketBrentRangePicker [data-brent-range]').forEach(function (btn) {
      const active = btn.dataset.brentRange === brentRange;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    if (brent === undefined) return; // 还没拿到行情，只同步区间按钮

    if (!brent || !brent.ok) {
      meta.textContent = '暂无可用原油价格';
      badge.hidden = true;
      errorEl.hidden = false;
      errorEl.textContent = (brent && brent.error) || '暂时无法获取布伦特原油价格。';
      body.hidden = true;
      foot.textContent = '';
      return;
    }
    body.hidden = false;
    if (brent.stale && brent.staleError) {
      errorEl.hidden = false;
      errorEl.textContent = '本轮抓取暂未连通，暂显示上次缓存（' + brent.staleError + '）';
    } else {
      errorEl.hidden = true;
    }
    const metaParts = [];
    if (brent.source) metaParts.push('来源：' + brent.source);
    if (brent.quoteTime) metaParts.push('报价时间：' + brent.quoteTime);
    meta.textContent = metaParts.join(' · ');
    badge.hidden = false;
    if (brent.stale) {
      badge.className = 'market-tag-pill is-stale';
      badge.textContent = '缓存数据';
    } else {
      badge.className = 'market-tag-pill' + (brent.marketState === 'open' ? ' is-open' : ' is-closed');
      badge.textContent = brent.marketState === 'open' ? '交易中' : '已收盘';
    }

    const range = BRENT_RANGES[brentRange];
    const period = (brent.periods || {})[brentRange];
    const pct = period ? period.changePct : null;
    const cls = trendClass(pct);
    priceEl.textContent = typeof brent.price === 'number' ? '$' + formatMarketMoney(brent.price, 2) : '--';
    if (period) {
      changeEl.hidden = false;
      changeEl.className = 'market-delta-pill ' + cls;
      changeEl.textContent = (period.change >= 0 ? '+' : '') + period.change.toFixed(2) + ' / ' +
        (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%';
      basisEl.textContent = range.label + '涨跌：' + range.basis + '（$' + formatMarketMoney(period.base, 2) + '）';
    } else {
      changeEl.hidden = true;
      basisEl.textContent = range.label + '区间暂无数据';
    }

    statsEl.textContent = '';
    const stats = [];
    if (period) {
      stats.push(['区间最高', '$' + formatMarketMoney(period.high, 2)]);
      stats.push(['区间最低', '$' + formatMarketMoney(period.low, 2)]);
    }
    if (typeof brent.prevClose === 'number') stats.push(['上一交易日收盘', '$' + formatMarketMoney(brent.prevClose, 2)]);
    stats.forEach(function (pair) {
      const row = brentEl('div', 'market-brent-stat');
      row.append(brentEl('dt', '', pair[0]), brentEl('dd', '', pair[1]));
      statsEl.appendChild(row);
    });

    drawBrentChart(chart, period, brentRange, cls);
    foot.textContent = '1 天：和上一交易日收盘价比，走势为当前交易时段的 5 分钟行情；7 天：和 7 天前的报价比，走势为每小时价格；30 天：和 30 天前的收盘价比，走势为每日收盘价。虚线为对比基准，红涨绿跌，单位美元 / 桶。';
  }

  // 本地服务还是旧版本时行情里没有布伦特原油，提示重启服务
  function brentSection(data) {
    return data.brent || { ok: false, error: '本地服务还是旧版本，没有这一栏的数据。关掉黑窗口、重新双击 start.bat 后刷新页面即可。' };
  }

  function renderMarketDashboard(data) {
    if (!data) return;
    if (els.marketOfflineBanner) els.marketOfflineBanner.hidden = true;
    if (els.marketUpdatedText) {
      els.marketUpdatedText.textContent = data.updatedAtText
        ? data.updatedAtText.split(' ').pop()
        : formatTimeWithSeconds(data.updatedAt || Date.now());
    }
    updateMarketCountdownUI();
    renderMarketFx(data.fx);
    renderMarketUs10y(data.us10y);
    renderMarketFedFunds(data.fedFunds);
    renderMarketGold(data.gold);
    renderMarketBrent(brentSection(data));
    renderMarketNasdaq(nasdaqSection(data));
  }

  // 本地服务还是旧版本时行情里没有七姐妹，提示重启服务
  function nasdaqSection(data) {
    return data.nasdaq || { ok: false, error: '本地服务还是旧版本，没有这一栏的数据。关掉黑窗口、重新双击 start.bat 后刷新页面即可。' };
  }

  async function loadMarketDashboard(force) {
    if (marketFetching) return;
    marketFetching = true;
    if (els.marketRefreshBtn) {
      els.marketRefreshBtn.disabled = true;
      els.marketRefreshBtn.textContent = '刷新中…';
    }
    if (els.marketUpdatedText && !S.marketDataCache) {
      els.marketUpdatedText.textContent = '拉取中…';
    }

    try {
      const resp = await fetch(resolveMarketApiUrl(Boolean(force)), { method: 'GET' });
      const data = await resp.json().catch(function () { return null; });
      if (!resp.ok || !data || !data.ok) {
        const msg = (data && data.error && (data.error.message || data.error)) || ('HTTP ' + resp.status);
        throw new Error(msg);
      }
      S.marketDataCache = data;
      renderMarketDashboard(data);
      if (force) {
        showToast('数据表盘已更新至最新行情', { undoable: false });
      }
    } catch (err) {
      if (els.marketOfflineBanner) {
        els.marketOfflineBanner.hidden = false;
        els.marketOfflineBanner.textContent =
          '获取行情失败：' + (err && err.message ? err.message : '未连接到本地服务 server.py') +
          '。请确认已通过 start.bat 启动最新版本地服务且本机可访问网络。';
      }
      if (els.marketUpdatedText && !S.marketDataCache) {
        els.marketUpdatedText.textContent = '连接失败';
      }
      if (force) {
        showToast('行情刷新失败，请检查本地服务与网络连接', { undoable: false });
      }
    } finally {
      marketFetching = false;
      if (els.marketRefreshBtn) {
        els.marketRefreshBtn.disabled = false;
        els.marketRefreshBtn.textContent = '🔄 立即刷新';
      }
    }
  }

  function bindMarketEvents() {
    document.querySelectorAll('[data-market-collapse]').forEach(function (btn) {
      btn.addEventListener('click', function () { toggleMarketBlock(btn.dataset.marketCollapse); });
    });
    applyMarketCollapse();

    const brentPicker = document.getElementById('marketBrentRangePicker');
    if (brentPicker) {
      brentPicker.addEventListener('click', function (e) {
        const btn = e.target.closest('[data-brent-range]');
        if (!btn || !BRENT_RANGES[btn.dataset.brentRange]) return;
        brentRange = btn.dataset.brentRange;
        try { global.localStorage.setItem(BRENT_RANGE_KEY, brentRange); } catch (err) {}
        renderMarketBrent(S.marketDataCache ? brentSection(S.marketDataCache) : undefined);
      });
    }

    const rangePicker = document.getElementById('marketNasdaqRangePicker');
    if (rangePicker) {
      rangePicker.addEventListener('click', function (e) {
        const btn = e.target.closest('[data-nasdaq-range]');
        if (!btn || !NASDAQ_RANGES[btn.dataset.nasdaqRange]) return;
        nasdaqRange = btn.dataset.nasdaqRange;
        try { global.localStorage.setItem(NASDAQ_RANGE_KEY, nasdaqRange); } catch (err) {}
        renderMarketNasdaq(S.marketDataCache ? nasdaqSection(S.marketDataCache) : undefined);
      });
    }

    // 数据表盘：手动刷新 & 全部汇率一键互换
    if (els.marketRefreshBtn) {
      els.marketRefreshBtn.addEventListener('click', function () {
        loadMarketDashboard(true);
      });
    }
    if (els.marketFxSwapAllBtn) {
      els.marketFxSwapAllBtn.addEventListener('click', function () {
        marketFxSwap.cny_jpy = !marketFxSwap.cny_jpy;
        marketFxSwap.cny_usd = !marketFxSwap.cny_usd;
        marketFxSwap.usd_jpy = !marketFxSwap.usd_jpy;
        saveMarketFxSwap();
        if (S.marketDataCache && S.marketDataCache.fx) {
          renderMarketFx(S.marketDataCache.fx);
        }
      });
    }
  }

  Object.assign(U, {
    bindMarketEvents: bindMarketEvents,
    ensureMarketAutoTicker: ensureMarketAutoTicker,
    loadMarketDashboard: loadMarketDashboard,
    renderMarketDashboard: renderMarketDashboard,
  });
})(window);
