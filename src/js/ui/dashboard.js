// 首页仪表盘：背景图上传与裁剪、时钟、天气、模型与余额、待审批 / 报错汇总。
// 由原 src/js/ui.js 拆出。各文件通过 Workbench.uiParts 共享：S 是跨文件共用的可变状态，
// els 是页面元素缓存；用到其他文件的函数时，下方的转发函数会在调用时再去查找，不受加载顺序影响。
(function (global) {
  'use strict';

  const Workbench = (global.Workbench = global.Workbench || {});
  const U = Workbench.uiParts;
  const S = U.state;
  const els = U.els;

  // 来自其他文件的函数
  function openGeminiModal() { return U.openGeminiModal.apply(this, arguments); }
  function openTaskModal() { return U.openTaskModal.apply(this, arguments); }
  function renderMemberAvatarPreview() { return U.renderMemberAvatarPreview.apply(this, arguments); }
  function showToast() { return U.showToast.apply(this, arguments); }
  function supervisorIsHandling() { return U.supervisorIsHandling.apply(this, arguments); }

  const providerBalanceCache = { gemini: null, deepseek: null, aliyun: null, agy_cli: null };

  // 图片裁剪弹窗状态（首页背景图 / 人员头像通用）
  const bgCropState = {
    mode: 'dashboardBg', // 'dashboardBg' | 'memberAvatar'
    img: null,
    aspect: 16 / 9,
    viewW: 600,
    viewH: 338,
    minScale: 1,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
  };

  function getTimeGreeting(hour) {
    if (hour < 6) return '深夜好';
    if (hour < 9) return '早上好';
    if (hour < 12) return '上午好';
    if (hour < 14) return '中午好';
    if (hour < 18) return '下午好';
    return '晚上好';
  }

  function updateDashboardClock() {
    const now = new Date();
    const pad = function (n) { return n < 10 ? '0' + n : String(n); };
    const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    els.dashClockTime.textContent =
      pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
    els.dashClockDate.textContent =
      now.getFullYear() + '年' + (now.getMonth() + 1) + '月' + now.getDate() + '日';
    els.dashClockWeekday.textContent = weekdays[now.getDay()];
    els.dashboardGreeting.textContent = getTimeGreeting(now.getHours()) + ' · 欢迎回到工作台';
  }

  function renderDashboardVisual() {
    const bgData = Workbench.store.getDashboardBg();
    if (bgData) {
      els.dashboardVisual.style.setProperty('--dash-bg-image', 'url("' + bgData.replace(/"/g, '\\"') + '")');
      els.resetDashboardBgBtn.hidden = false;
    } else {
      els.dashboardVisual.style.setProperty('--dash-bg-image', 'none');
      els.resetDashboardBgBtn.hidden = true;
    }
  }

  function clampCropOffsets() {
    if (!bgCropState.img) return;
    const scale = bgCropState.minScale * bgCropState.zoom;
    const drawW = bgCropState.img.width * scale;
    const drawH = bgCropState.img.height * scale;
    const maxOffsetX = Math.max(0, (drawW - bgCropState.viewW) / 2);
    const maxOffsetY = Math.max(0, (drawH - bgCropState.viewH) / 2);
    bgCropState.offsetX = Math.max(-maxOffsetX, Math.min(maxOffsetX, bgCropState.offsetX));
    bgCropState.offsetY = Math.max(-maxOffsetY, Math.min(maxOffsetY, bgCropState.offsetY));
  }

  function drawBgCropPreview() {
    if (!bgCropState.img) return;
    clampCropOffsets();

    const canvas = els.bgCropCanvas;
    const dpr = Math.min(global.devicePixelRatio || 1, 2);
    const targetW = Math.round(bgCropState.viewW * dpr);
    const targetH = Math.round(bgCropState.viewH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, bgCropState.viewW, bgCropState.viewH);

    const scale = bgCropState.minScale * bgCropState.zoom;
    const drawW = bgCropState.img.width * scale;
    const drawH = bgCropState.img.height * scale;
    const x = (bgCropState.viewW - drawW) / 2 + bgCropState.offsetX;
    const y = (bgCropState.viewH - drawH) / 2 + bgCropState.offsetY;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bgCropState.img, x, y, drawW, drawH);

    els.bgCropZoomRange.value = String(bgCropState.zoom);
    els.bgCropZoomValue.textContent = Math.round(bgCropState.zoom * 100) + '%';
  }

  function openBgCropModal(img, mode) {
    const cropMode = (mode === 'memberAvatar' || mode === 'accountAvatar') ? mode : 'dashboardBg';
    const isAvatar = cropMode === 'memberAvatar' || cropMode === 'accountAvatar';
    bgCropState.mode = cropMode;
    bgCropState.img = img;

    let aspect = 1;
    if (isAvatar) {
      els.bgCropModalTitle.textContent = cropMode === 'accountAvatar' ? '裁剪与缩放账号头像' : '裁剪与缩放头像';
      els.bgCropHint.textContent = cropMode === 'accountAvatar'
        ? '拖动图片调整位置，滚动鼠标滚轮或拖动滑块缩放（按 1:1 比例裁剪为账号头像）。'
        : '拖动图片调整位置，滚动鼠标滚轮或拖动滑块缩放（按 1:1 比例裁剪为头像）。';
      els.bgCropConfirmBtn.textContent = '确认使用头像';
      els.bgCropStage.classList.add('is-avatar');
      els.bgCropOverlay.classList.add('is-avatar');
    } else {
      els.bgCropModalTitle.textContent = '裁剪与缩放背景图';
      els.bgCropHint.textContent = '拖动图片调整取景位置，滚动鼠标滚轮或拖动下方滑块进行缩放（取景框比例与首页仪表盘完全一致）。';
      els.bgCropConfirmBtn.textContent = '确认应用背景';
      els.bgCropStage.classList.remove('is-avatar');
      els.bgCropOverlay.classList.remove('is-avatar');
      const stageEl = els.dashboardVisual.querySelector('.dashboard-visual-stage') || els.dashboardVisual;
      const rect = stageEl.getBoundingClientRect();
      aspect = rect.width > 60 && rect.height > 60 ? (rect.width / rect.height) : (16 / 9);
      aspect = Math.max(1.1, Math.min(3.2, aspect));
    }
    bgCropState.aspect = aspect;

    els.bgCropModalBackdrop.hidden = false;

    let exactWidth;
    let stageHeight;
    if (isAvatar) {
      const side = Math.max(240, Math.min(320, (els.bgCropStage.parentElement && els.bgCropStage.parentElement.clientWidth) || 320));
      exactWidth = side;
      stageHeight = side;
    } else {
      const stageWidth = Math.max(300, Math.min(640, (els.bgCropStage.parentElement && els.bgCropStage.parentElement.clientWidth) || 620));
      stageHeight = Math.max(180, Math.min(360, Math.round(stageWidth / aspect)));
      exactWidth = Math.round(stageHeight * aspect);
    }

    bgCropState.viewW = exactWidth;
    bgCropState.viewH = stageHeight;
    els.bgCropStage.style.width = exactWidth + 'px';
    els.bgCropStage.style.height = stageHeight + 'px';
    els.bgCropStage.style.margin = '0 auto';

    bgCropState.minScale = Math.max(exactWidth / img.width, stageHeight / img.height);
    bgCropState.zoom = 1;
    bgCropState.offsetX = 0;
    bgCropState.offsetY = 0;

    const exportW = isAvatar ? 256 : 1440;
    const exportH = isAvatar ? 256 : Math.round(exportW / aspect);
    els.bgCropDimInfo.textContent =
      '原图 ' + img.width + '×' + img.height + ' · 裁剪输出 ' + exportW + '×' + exportH;

    drawBgCropPreview();
  }

  function closeBgCropModal() {
    bgCropState.img = null;
    bgCropState.dragging = false;
    els.bgCropCanvas.classList.remove('is-dragging');
    els.bgCropModalBackdrop.hidden = true;
  }

  function applyCroppedDashboardBg() {
    if (!bgCropState.img) return;
    clampCropOffsets();

    const scale = bgCropState.minScale * bgCropState.zoom;
    const drawW = bgCropState.img.width * scale;
    const drawH = bgCropState.img.height * scale;
    const x = (bgCropState.viewW - drawW) / 2 + bgCropState.offsetX;
    const y = (bgCropState.viewH - drawH) / 2 + bgCropState.offsetY;

    const sx = Math.max(0, (0 - x) / scale);
    const sy = Math.max(0, (0 - y) / scale);
    const sw = Math.min(bgCropState.img.width - sx, bgCropState.viewW / scale);
    const sh = Math.min(bgCropState.img.height - sy, bgCropState.viewH / scale);

    const isMemberAvatar = bgCropState.mode === 'memberAvatar';
    const isAccountAvatar = bgCropState.mode === 'accountAvatar';
    const isAvatar = isMemberAvatar || isAccountAvatar;
    const exportW = isAvatar ? 256 : 1440;
    const exportH = isAvatar ? 256 : Math.max(1, Math.round(exportW / bgCropState.aspect));
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = exportW;
    exportCanvas.height = exportH;
    const ctx = exportCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bgCropState.img, sx, sy, sw, sh, 0, 0, exportW, exportH);

    if (isMemberAvatar) {
      S.memberFormAvatar = exportCanvas.toDataURL('image/jpeg', 0.86);
      renderMemberAvatarPreview();
      closeBgCropModal();
      showToast('头像裁剪完成，点击「保存档案」即可生效', { undoable: false });
      return;
    }

    if (isAccountAvatar) {
      const dataUrl = exportCanvas.toDataURL('image/jpeg', 0.86);
      const confirmBtn = els.bgCropConfirmBtn;
      const prevText = confirmBtn.textContent;
      confirmBtn.disabled = true;
      confirmBtn.textContent = '正在保存…';
      Promise.resolve()
        .then(function () { return Workbench.account.saveAvatar(dataUrl); })
        .then(function () {
          closeBgCropModal();
          showToast('已更新账号头像', { undoable: false });
        })
        .catch(function (err) {
          showToast((err && err.message) || '账号头像保存失败，请重试', { undoable: false });
        })
        .finally(function () {
          confirmBtn.disabled = false;
          confirmBtn.textContent = prevText;
        });
      return;
    }

    let compressed = exportCanvas.toDataURL('image/jpeg', 0.86);
    let saved = Workbench.store.setDashboardBg(compressed);
    if (!saved) {
      compressed = exportCanvas.toDataURL('image/jpeg', 0.7);
      saved = Workbench.store.setDashboardBg(compressed);
    }

    if (saved) {
      renderDashboardVisual();
      closeBgCropModal();
      showToast('已应用裁剪后的仪表盘背景图', { undoable: false });
    } else {
      showToast('裁剪后的图片体积仍超出本地存储上限，请换一张图片重试', { undoable: false });
    }
  }

  function handleImageFileForCrop(file, mode) {
    if (!file || !file.type || file.type.indexOf('image/') !== 0) {
      showToast('请选择图片文件', { undoable: false });
      return;
    }
    const reader = new FileReader();
    reader.onload = function () {
      const img = new Image();
      img.onload = function () {
        openBgCropModal(img, mode);
      };
      img.onerror = function () {
        showToast('图片读取失败，请重试', { undoable: false });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  // 内置主要省市及常见海外城市坐标库（用于天气下拉选择与秒级查询）
  const WEATHER_CITY_CATALOG = [
    {
      region: '直辖市',
      cities: [
        { name: '北京', lat: 39.9042, lon: 116.4074 },
        { name: '上海', lat: 31.2304, lon: 121.4737 },
        { name: '天津', lat: 39.0842, lon: 117.2009 },
        { name: '重庆', lat: 29.5630, lon: 106.5516 },
      ],
    },
    {
      region: '广东',
      cities: [
        { name: '广州', lat: 23.1291, lon: 113.2644 },
        { name: '深圳', lat: 22.5431, lon: 114.0579 },
        { name: '珠海', lat: 22.2710, lon: 113.5767 },
        { name: '佛山', lat: 23.0215, lon: 113.1214 },
        { name: '东莞', lat: 23.0207, lon: 113.7518 },
      ],
    },
    {
      region: '浙江',
      cities: [
        { name: '杭州', lat: 30.2741, lon: 120.1551 },
        { name: '宁波', lat: 29.8683, lon: 121.5440 },
        { name: '温州', lat: 27.9943, lon: 120.6994 },
        { name: '嘉兴', lat: 30.7461, lon: 120.7555 },
        { name: '绍兴', lat: 30.0303, lon: 120.5802 },
      ],
    },
    {
      region: '江苏',
      cities: [
        { name: '南京', lat: 32.0603, lon: 118.7969 },
        { name: '苏州', lat: 31.2989, lon: 120.5853 },
        { name: '无锡', lat: 31.4912, lon: 120.3119 },
        { name: '常州', lat: 31.8107, lon: 119.9741 },
        { name: '南通', lat: 31.9802, lon: 120.8943 },
      ],
    },
    {
      region: '四川',
      cities: [
        { name: '成都', lat: 30.5728, lon: 104.0668 },
        { name: '绵阳', lat: 31.4675, lon: 104.6791 },
        { name: '乐山', lat: 29.5521, lon: 103.7656 },
      ],
    },
    {
      region: '湖北',
      cities: [
        { name: '武汉', lat: 30.5928, lon: 114.3055 },
        { name: '宜昌', lat: 30.6919, lon: 111.2865 },
        { name: '襄阳', lat: 32.0090, lon: 112.1224 },
      ],
    },
    {
      region: '湖南',
      cities: [
        { name: '长沙', lat: 28.2282, lon: 112.9388 },
        { name: '株洲', lat: 27.8274, lon: 113.1338 },
        { name: '衡阳', lat: 26.8932, lon: 112.5719 },
      ],
    },
    {
      region: '福建',
      cities: [
        { name: '福州', lat: 26.0745, lon: 119.2965 },
        { name: '厦门', lat: 24.4798, lon: 118.0894 },
        { name: '泉州', lat: 24.8741, lon: 118.6757 },
      ],
    },
    {
      region: '山东',
      cities: [
        { name: '济南', lat: 36.6512, lon: 117.1201 },
        { name: '青岛', lat: 36.0671, lon: 120.3826 },
        { name: '烟台', lat: 37.4638, lon: 121.4479 },
        { name: '威海', lat: 37.5131, lon: 122.1204 },
      ],
    },
    {
      region: '河南 / 陕西',
      cities: [
        { name: '郑州', lat: 34.7466, lon: 113.6254 },
        { name: '洛阳', lat: 34.6197, lon: 112.4540 },
        { name: '西安', lat: 34.3416, lon: 108.9398 },
      ],
    },
    {
      region: '安徽 / 江西',
      cities: [
        { name: '合肥', lat: 31.8206, lon: 117.2272 },
        { name: '芜湖', lat: 31.3529, lon: 118.4331 },
        { name: '南昌', lat: 28.6820, lon: 115.8579 },
      ],
    },
    {
      region: '华北 / 东北',
      cities: [
        { name: '石家庄', lat: 38.0428, lon: 114.5149 },
        { name: '太原', lat: 37.8706, lon: 112.5489 },
        { name: '呼和浩特', lat: 40.8426, lon: 111.7492 },
        { name: '沈阳', lat: 41.8057, lon: 123.4315 },
        { name: '大连', lat: 38.9140, lon: 121.6147 },
        { name: '长春', lat: 43.8171, lon: 125.3235 },
        { name: '哈尔滨', lat: 45.8038, lon: 126.5350 },
      ],
    },
    {
      region: '西南 / 华南 / 西北',
      cities: [
        { name: '昆明', lat: 24.8801, lon: 102.8329 },
        { name: '大理', lat: 25.6065, lon: 100.2676 },
        { name: '贵阳', lat: 26.6470, lon: 106.6302 },
        { name: '南宁', lat: 22.8170, lon: 108.3665 },
        { name: '桂林', lat: 25.2736, lon: 110.2900 },
        { name: '海口', lat: 20.0440, lon: 110.1999 },
        { name: '三亚', lat: 18.2528, lon: 109.5120 },
        { name: '兰州', lat: 36.0611, lon: 103.8343 },
        { name: '乌鲁木齐', lat: 43.8256, lon: 87.6168 },
        { name: '拉萨', lat: 29.6500, lon: 91.1000 },
      ],
    },
    {
      region: '港澳台',
      cities: [
        { name: '香港', lat: 22.3193, lon: 114.1694 },
        { name: '澳门', lat: 22.1987, lon: 113.5439 },
        { name: '台北', lat: 25.0330, lon: 121.5654 },
        { name: '高雄', lat: 22.6273, lon: 120.3014 },
      ],
    },
    {
      region: '海外热门',
      cities: [
        { name: '东京', lat: 35.6762, lon: 139.6503 },
        { name: '大阪', lat: 34.6937, lon: 135.5023 },
        { name: '首尔', lat: 37.5665, lon: 126.9780 },
        { name: '新加坡', lat: 1.3521, lon: 103.8198 },
        { name: '伦敦', lat: 51.5072, lon: -0.1276 },
        { name: '纽约', lat: 40.7128, lon: -74.0060 },
        { name: '旧金山', lat: 37.7749, lon: -122.4194 },
        { name: '悉尼', lat: -33.8688, lon: 151.2093 },
      ],
    },
  ];

  const CUSTOM_CITY_REGION = '__custom_city__';

  function findBuiltinCity(cityName) {
    const clean = (cityName || '').trim();
    for (let i = 0; i < WEATHER_CITY_CATALOG.length; i += 1) {
      const group = WEATHER_CITY_CATALOG[i];
      for (let j = 0; j < group.cities.length; j += 1) {
        if (group.cities[j].name === clean) {
          return { region: group.region, city: group.cities[j] };
        }
      }
    }
    return null;
  }

  function populateWeatherRegionSelect(selectedRegion) {
    els.dashWeatherRegionSelect.innerHTML = '';
    WEATHER_CITY_CATALOG.forEach(function (g) {
      const opt = document.createElement('option');
      opt.value = g.region;
      opt.textContent = g.region;
      els.dashWeatherRegionSelect.appendChild(opt);
    });
    const customOpt = document.createElement('option');
    customOpt.value = CUSTOM_CITY_REGION;
    customOpt.textContent = '其他城市（手动输入）';
    els.dashWeatherRegionSelect.appendChild(customOpt);

    els.dashWeatherRegionSelect.value = selectedRegion || WEATHER_CITY_CATALOG[0].region;
  }

  function populateWeatherCitySelect(regionName, selectedCityName) {
    if (regionName === CUSTOM_CITY_REGION) {
      els.dashWeatherCitySelect.hidden = true;
      els.dashWeatherCityInput.hidden = false;
      els.dashWeatherCityInput.value = selectedCityName || '';
      return;
    }

    els.dashWeatherCitySelect.hidden = false;
    els.dashWeatherCityInput.hidden = true;
    els.dashWeatherCitySelect.innerHTML = '';

    const group = WEATHER_CITY_CATALOG.find(function (g) { return g.region === regionName; }) || WEATHER_CITY_CATALOG[0];
    group.cities.forEach(function (c) {
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = c.name;
      els.dashWeatherCitySelect.appendChild(opt);
    });

    if (selectedCityName && group.cities.some(function (c) { return c.name === selectedCityName; })) {
      els.dashWeatherCitySelect.value = selectedCityName;
    } else {
      els.dashWeatherCitySelect.value = group.cities[0].name;
    }
  }

  function mapWmoWeather(code) {
    if (code === 0) return { icon: '☀️', text: '晴朗' };
    if (code === 1 || code === 2) return { icon: '⛅', text: '多云' };
    if (code === 3) return { icon: '☁️', text: '阴天' };
    if (code === 45 || code === 48) return { icon: '🌫️', text: '有雾' };
    if (code >= 51 && code <= 57) return { icon: '🌦️', text: '毛毛雨' };
    if (code >= 61 && code <= 67) return { icon: '🌧️', text: '降雨' };
    if (code >= 71 && code <= 77) return { icon: '❄️', text: '降雪' };
    if (code >= 80 && code <= 82) return { icon: '🌦️', text: '阵雨' };
    if (code >= 95) return { icon: '⛈️', text: '雷阵雨' };
    return { icon: '🌤️', text: '天气平稳' };
  }

  async function fetchDashboardWeather(cityName) {
    const city = (cityName || Workbench.store.getWeatherCity() || '北京').trim();
    els.dashWeatherCity.textContent = city;
    els.dashWeatherCondition.textContent = '获取中...';
    els.dashWeatherMeta.textContent = '';

    try {
      let lat = null;
      let lon = null;
      let displayName = city;

      const builtin = findBuiltinCity(city);
      if (builtin) {
        lat = builtin.city.lat;
        lon = builtin.city.lon;
        displayName = builtin.city.name;
      } else {
        const geoResp = await fetch(
          'https://geocoding-api.open-meteo.com/v1/search?name=' +
            encodeURIComponent(city) +
            '&count=1&language=zh&format=json'
        );
        if (!geoResp.ok) throw new Error('地理定位失败');
        const geoData = await geoResp.json();
        const loc = geoData && Array.isArray(geoData.results) && geoData.results[0];
        if (!loc) {
          els.dashWeatherTemp.textContent = '--°C';
          els.dashWeatherCondition.textContent = '未找到该城市';
          els.dashWeatherMeta.textContent = '请点击「切换城市」重新选择';
          return;
        }
        lat = loc.latitude;
        lon = loc.longitude;
        displayName = loc.name || city;
      }

      const wResp = await fetch(
        'https://api.open-meteo.com/v1/forecast?latitude=' +
          encodeURIComponent(lat) +
          '&longitude=' +
          encodeURIComponent(lon) +
          '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto'
      );
      if (!wResp.ok) throw new Error('天气接口请求失败');
      const wData = await wResp.json();
      const cur = wData && wData.current;
      if (!cur) throw new Error('无实时天气数据');

      const mapped = mapWmoWeather(cur.weather_code);
      els.dashWeatherCity.textContent = displayName;
      els.dashWeatherIcon.textContent = mapped.icon;
      els.dashWeatherTemp.textContent = Math.round(cur.temperature_2m) + '°C';
      els.dashWeatherCondition.textContent = mapped.text;
      els.dashWeatherMeta.textContent =
        '湿度 ' + cur.relative_humidity_2m + '% · 风速 ' + Math.round(cur.wind_speed_10m) + ' km/h';
    } catch (err) {
      els.dashWeatherIcon.textContent = '🌤️';
      els.dashWeatherTemp.textContent = '--°C';
      els.dashWeatherCondition.textContent = '暂无法获取天气';
      els.dashWeatherMeta.textContent = '网络受限或离线状态，可点击 ↻ 重试';
    }
  }

  function renderDashboardModels() {
    const agyCfg = Workbench.store.getAgyCliConfig();
    const gCfg = Workbench.store.getGeminiConfig();
    const dsCfg = Workbench.store.getDeepSeekConfig();
    const aliCfg = Workbench.store.getAliyunConfig();
    const entries = [];
    if (Workbench.gemini.isProviderReady('agy_cli') || (agyCfg.enabledModels && agyCfg.enabledModels.length > 0)) {
      entries.push({ key: 'agy_cli', name: 'Antigravity CLI（套餐）', models: agyCfg.enabledModels || [] });
    }
    if (Workbench.gemini.isProviderReady('deepseek') || (dsCfg.enabledModels && dsCfg.enabledModels.length > 0)) {
      entries.push({ key: 'deepseek', name: 'DeepSeek', models: dsCfg.enabledModels || [] });
    }
    if (Workbench.gemini.isProviderReady('gemini') || (gCfg.enabledModels && gCfg.enabledModels.length > 0)) {
      entries.push({ key: 'gemini', name: 'Google Gemini', models: gCfg.enabledModels || [] });
    }
    if (Workbench.gemini.isProviderReady('aliyun') || (aliCfg.enabledModels && aliCfg.enabledModels.length > 0)) {
      entries.push({ key: 'aliyun', name: '阿里云百炼', models: aliCfg.enabledModels || [] });
    }

    els.dashModelsList.innerHTML = '';
    if (entries.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'dash-approval-empty';
      empty.textContent = '暂未配置可用模型，点击右上角「配置」接入 API 或本机 CLI 并拉取模型';
      els.dashModelsList.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    entries.forEach(function (entry) {
      const row = document.createElement('div');
      row.className = 'dash-model-row';

      const top = document.createElement('div');
      top.className = 'dash-model-top';

      const prov = document.createElement('span');
      prov.className = 'dash-model-provider';
      prov.textContent = entry.name;
      top.appendChild(prov);

      const bal = providerBalanceCache[entry.key];
      const pill = document.createElement('span');
      if (!bal) {
        pill.className = 'dash-balance-pill muted';
        pill.textContent = entry.key === 'agy_cli' ? '套餐额度待查询' : '余额待查询';
      } else if (bal.loading) {
        pill.className = 'dash-balance-pill muted';
        pill.textContent = entry.key === 'agy_cli' ? '查询套餐额度中...' : '查询余额中...';
      } else if (bal.supported) {
        const isQuota = bal.currency === 'QUOTA';
        pill.className = 'dash-balance-pill ok';
        pill.textContent = isQuota ? ('套餐 ' + bal.display) : ('剩余 ' + bal.display);
        if (bal.detail) pill.title = bal.detail;
      } else {
        // 不支持查询时只放一个短标签，完整原因放到鼠标悬停提示里
        const reason = bal.reason || '';
        pill.className = 'dash-balance-pill muted';
        if (!reason || reason.indexOf('不支持') !== -1) {
          pill.textContent = '暂不支持查看';
        } else if (reason.indexOf('start.bat') !== -1) {
          pill.textContent = '需启动本地服务';
        } else {
          pill.textContent = reason;
        }
        pill.title = reason;
      }
      top.appendChild(pill);
      row.appendChild(top);

      const chips = document.createElement('div');
      chips.className = 'dash-model-chips';
      if (entry.models.length === 0) {
        const none = document.createElement('span');
        none.className = 'helper-text';
        none.textContent = '尚未添加模型';
        chips.appendChild(none);
      } else {
        entry.models.forEach(function (mId) {
          const chip = document.createElement('span');
          chip.className = 'dash-model-chip';
          chip.textContent = Workbench.store.getModelDisplayMeta(mId).shortName;
          chip.title = mId;
          chips.appendChild(chip);
        });
      }
      row.appendChild(chips);

      fragment.appendChild(row);
    });

    els.dashModelsList.appendChild(fragment);
  }

  async function refreshDashboardBalances() {
    const providers = [];
    if (Workbench.gemini.isProviderReady('agy_cli')) providers.push('agy_cli');
    if (Workbench.gemini.isProviderReady('deepseek')) providers.push('deepseek');
    if (Workbench.gemini.isProviderReady('gemini')) providers.push('gemini');
    if (Workbench.gemini.isProviderReady('aliyun')) providers.push('aliyun');

    if (providers.length === 0) {
      providerBalanceCache.agy_cli = null;
      providerBalanceCache.deepseek = null;
      providerBalanceCache.gemini = null;
      providerBalanceCache.aliyun = null;
      renderDashboardModels();
      return;
    }

    providers.forEach(function (p) {
      providerBalanceCache[p] = { loading: true };
    });
    renderDashboardModels();

    await Promise.all(providers.map(async function (p) {
      try {
        providerBalanceCache[p] = await Workbench.gemini.fetchProviderBalance(p);
      } catch (err) {
        providerBalanceCache[p] = { ok: true, supported: false, reason: '余额查询失败' };
      }
    }));

    renderDashboardModels();
  }

  function renderDashboardSummaryAndApprovals() {
    const allTasks = Workbench.store.getTasks();
    const STATUS = Workbench.STATUS;
    const todoN = allTasks.filter(function (t) { return t.status === STATUS.TODO; }).length;
    const progN = allTasks.filter(function (t) { return t.status === STATUS.IN_PROGRESS; }).length;
    const reviewN = allTasks.filter(function (t) { return t.status === STATUS.REVIEW; }).length;
    const doneN = allTasks.filter(function (t) { return t.status === STATUS.DONE; }).length;
    const pendingList = allTasks.filter(function (t) {
      return t.status === STATUS.IN_PROGRESS && t.approval && t.approval.status === 'pending' &&
        !supervisorIsHandling(t, 'approval');
    });
    const errorList = allTasks.filter(function (t) {
      return t.status === STATUS.IN_PROGRESS && t.errorReport && t.errorReport.status === 'open' &&
        !supervisorIsHandling(t, 'error');
    });
    const totalAlerts = pendingList.length + errorList.length;

    els.dashboardPulseText.textContent =
      '待做 ' + todoN + ' · 进行中 ' + progN + ' · 待验收 ' + reviewN + ' · 已完成 ' + doneN +
      ' · 待审批 ' + pendingList.length +
      (errorList.length > 0 ? (' · 报错 ' + errorList.length) : '');

    els.dashApprovalCount.textContent = String(totalAlerts);
    els.dashApprovalCount.className = 'dash-approval-count ' + (totalAlerts > 0 ? 'has-pending' : 'zero');

    els.dashApprovalList.innerHTML = '';
    if (totalAlerts === 0) {
      const empty = document.createElement('p');
      empty.className = 'dash-approval-empty';
      empty.textContent = '✓ 当前暂无待审批或报错事项';
      els.dashApprovalList.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    errorList.forEach(function (task) {
      const row = document.createElement('div');
      row.className = 'dash-approval-item is-error';

      const text = document.createElement('span');
      text.className = 'dash-approval-text';
      text.textContent =
        '[报错] ' +
        task.title +
        ' · ' +
        (task.errorReport.title || task.errorReport.reporterName);
      row.appendChild(text);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'error-view-btn';
      btn.textContent = '处理';
      btn.addEventListener('click', function () {
        openTaskModal(task.id, { focusError: true });
      });
      row.appendChild(btn);

      fragment.appendChild(row);
    });

    pendingList.forEach(function (task) {
      const row = document.createElement('div');
      row.className = 'dash-approval-item';

      const text = document.createElement('span');
      text.className = 'dash-approval-text';
      text.textContent =
        (task.approval.outsideSandbox ? '[沙盒外] ' : '[审批] ') +
        task.title +
        ' · ' +
        task.approval.requesterName;
      row.appendChild(text);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'approval-view-btn';
      btn.textContent = '查看';
      btn.addEventListener('click', function () {
        openTaskModal(task.id, { focusApproval: true });
      });
      row.appendChild(btn);

      fragment.appendChild(row);
    });
    els.dashApprovalList.appendChild(fragment);
  }

  function bindDashboardEvents() {

    // ---------- 首页仪表盘事件（背景图上传 / 天气城市切换） ----------
    els.uploadDashboardBgBtn.addEventListener('click', function () {
      els.dashboardBgInput.click();
    });

    els.dashboardBgInput.addEventListener('change', function () {
      const file = els.dashboardBgInput.files && els.dashboardBgInput.files[0];
      if (file) {
        handleImageFileForCrop(file, 'dashboardBg');
      }
      els.dashboardBgInput.value = '';
    });

    els.resetDashboardBgBtn.addEventListener('click', function () {
      Workbench.store.setDashboardBg('');
      renderDashboardVisual();
      showToast('已恢复默认背景', { undoable: false });
    });

    // ---------- 背景图裁剪弹窗事件 ----------
    els.bgCropCloseBtn.addEventListener('click', closeBgCropModal);
    els.bgCropCancelBtn.addEventListener('click', closeBgCropModal);
    els.bgCropConfirmBtn.addEventListener('click', applyCroppedDashboardBg);

    els.bgCropResetBtn.addEventListener('click', function () {
      bgCropState.zoom = 1;
      bgCropState.offsetX = 0;
      bgCropState.offsetY = 0;
      drawBgCropPreview();
    });

    els.bgCropReuploadBtn.addEventListener('click', function () {
      if (bgCropState.mode === 'memberAvatar') {
        els.memberAvatarInput.click();
      } else if (bgCropState.mode === 'accountAvatar') {
        if (Workbench.account && typeof Workbench.account.pickAvatarFile === 'function') {
          Workbench.account.pickAvatarFile();
        }
      } else {
        els.dashboardBgInput.click();
      }
    });

    els.bgCropZoomRange.addEventListener('input', function () {
      const nextZoom = Math.max(1, Math.min(3, Number(els.bgCropZoomRange.value) || 1));
      const ratio = nextZoom / bgCropState.zoom;
      bgCropState.zoom = nextZoom;
      bgCropState.offsetX *= ratio;
      bgCropState.offsetY *= ratio;
      drawBgCropPreview();
    });

    els.bgCropCanvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      const nextZoom = Math.max(1, Math.min(3, Number((bgCropState.zoom + delta).toFixed(2))));
      if (nextZoom === bgCropState.zoom) return;
      const ratio = nextZoom / bgCropState.zoom;
      bgCropState.zoom = nextZoom;
      bgCropState.offsetX *= ratio;
      bgCropState.offsetY *= ratio;
      drawBgCropPreview();
    }, { passive: false });

    els.bgCropCanvas.addEventListener('pointerdown', function (e) {
      if (!bgCropState.img) return;
      bgCropState.dragging = true;
      bgCropState.lastX = e.clientX;
      bgCropState.lastY = e.clientY;
      els.bgCropCanvas.classList.add('is-dragging');
      if (els.bgCropCanvas.setPointerCapture) {
        els.bgCropCanvas.setPointerCapture(e.pointerId);
      }
    });

    els.bgCropCanvas.addEventListener('pointermove', function (e) {
      if (!bgCropState.dragging || !bgCropState.img) return;
      const dx = e.clientX - bgCropState.lastX;
      const dy = e.clientY - bgCropState.lastY;
      bgCropState.lastX = e.clientX;
      bgCropState.lastY = e.clientY;
      bgCropState.offsetX += dx;
      bgCropState.offsetY += dy;
      drawBgCropPreview();
    });

    const endCropDrag = function (e) {
      if (!bgCropState.dragging) return;
      bgCropState.dragging = false;
      els.bgCropCanvas.classList.remove('is-dragging');
      if (e && els.bgCropCanvas.releasePointerCapture) {
        try { els.bgCropCanvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
    };
    els.bgCropCanvas.addEventListener('pointerup', endCropDrag);
    els.bgCropCanvas.addEventListener('pointercancel', endCropDrag);

    els.dashWeatherEditBtn.addEventListener('click', function () {
      const currentCity = Workbench.store.getWeatherCity();
      const found = findBuiltinCity(currentCity);
      if (found) {
        populateWeatherRegionSelect(found.region);
        populateWeatherCitySelect(found.region, found.city.name);
      } else {
        populateWeatherRegionSelect(CUSTOM_CITY_REGION);
        populateWeatherCitySelect(CUSTOM_CITY_REGION, currentCity);
      }
      els.dashWeatherCityForm.hidden = false;
    });

    els.dashWeatherRegionSelect.addEventListener('change', function () {
      populateWeatherCitySelect(els.dashWeatherRegionSelect.value, '');
      if (els.dashWeatherRegionSelect.value === CUSTOM_CITY_REGION) {
        els.dashWeatherCityInput.focus();
      }
    });

    els.dashWeatherCityCancel.addEventListener('click', function () {
      els.dashWeatherCityForm.hidden = true;
    });

    els.dashWeatherCityForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const isCustom = els.dashWeatherRegionSelect.value === CUSTOM_CITY_REGION;
      const city = isCustom
        ? els.dashWeatherCityInput.value.trim()
        : els.dashWeatherCitySelect.value;
      if (!city) {
        if (isCustom) els.dashWeatherCityInput.focus();
        return;
      }
      const saved = Workbench.store.setWeatherCity(city);
      els.dashWeatherCityForm.hidden = true;
      fetchDashboardWeather(saved);
    });

    els.dashWeatherRefreshBtn.addEventListener('click', function () {
      fetchDashboardWeather(Workbench.store.getWeatherCity());
    });

    els.dashModelsRefreshBtn.addEventListener('click', function () {
      refreshDashboardBalances();
    });

    els.dashModelsConfigBtn.addEventListener('click', function () {
      openGeminiModal();
    });
  }

  Object.assign(U, {
    bindDashboardEvents: bindDashboardEvents,
    fetchDashboardWeather: fetchDashboardWeather,
    handleImageFileForCrop: handleImageFileForCrop,
    refreshDashboardBalances: refreshDashboardBalances,
    renderDashboardModels: renderDashboardModels,
    renderDashboardSummaryAndApprovals: renderDashboardSummaryAndApprovals,
    renderDashboardVisual: renderDashboardVisual,
    updateDashboardClock: updateDashboardClock,
  });
})(window);
