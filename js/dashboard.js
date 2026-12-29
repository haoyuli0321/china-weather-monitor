/* ==========================================================
 * 中国实时气象与空气质量监测大屏控制器（三段式层级 + 全国 34 省全量下钻）
 * 第一眼：1352×676 实况热力与省级下钻地图
 * 第二眼：520×676  聚焦单城深度实况卡（大号温度 + AQI 色谱 + 风向罗盘 + 污染物 + 速切榜）
 * 第三眼：1352×296 宽幅 24 小时逐时预报曲线 + 520×296 宏观概览
 * ========================================================== */
(function () {
  'use strict';

  var API = window.WEATHER_API;
  if (!API) return;

  /* ---------------- 1. 1920×1080 自适应缩放 + 全屏 + 防息屏 ---------------- */
  var DESIGN_W = 1920, DESIGN_H = 1080, MAX_STRETCH = 1.15;
  var screenEl = document.getElementById('screen');
  function fitScreen() {
    var w = document.documentElement.clientWidth;
    var h = document.documentElement.clientHeight;
    var sx = w / DESIGN_W, sy = h / DESIGN_H, left = 0, top = 0;
    if (Math.max(sx, sy) / Math.min(sx, sy) > MAX_STRETCH) {
      sx = sy = Math.min(sx, sy);
      left = (w - DESIGN_W * sx) / 2;
      top = (h - DESIGN_H * sy) / 2;
    }
    screenEl.style.transform = 'translate(' + left + 'px,' + top + 'px) scale(' + sx + ',' + sy + ')';
  }
  window.addEventListener('resize', fitScreen);
  fitScreen();

  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }
  function updateFullBtn() {
    var btn = document.getElementById('btnFull');
    if (btn) btn.textContent = isFullscreen() ? '退出全屏' : '全屏';
  }
  function toggleFullscreen() {
    try {
      if (!isFullscreen()) {
        var el = document.documentElement;
        var req = el.requestFullscreen || el.webkitRequestFullscreen;
        if (req) Promise.resolve(req.call(el)).catch(function () {});
      } else {
        var exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) Promise.resolve(exit.call(document)).catch(function () {});
      }
    } catch (e) { /* 忽略受限环境异常 */ }
  }
  document.addEventListener('fullscreenchange', function () { updateFullBtn(); fitScreen(); });
  document.addEventListener('webkitfullscreenchange', function () { updateFullBtn(); fitScreen(); });
  if (screenEl) {
    screenEl.addEventListener('dblclick', function (e) {
      if (e.target && e.target.closest && e.target.closest('button,select,input,a,#chartMap,#aiDrawer')) return;
      toggleFullscreen();
    });
  }
  var wakeLock = null;
  function requestWakeLock() {
    if (!navigator.wakeLock || !navigator.wakeLock.request) return;
    navigator.wakeLock.request('screen').then(function (lock) {
      wakeLock = lock;
      lock.addEventListener('release', function () { wakeLock = null; });
    }).catch(function () {});
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && !wakeLock) requestWakeLock();
  });
  document.addEventListener('pointerdown', function onceWake() {
    if (!wakeLock) requestWakeLock();
    document.removeEventListener('pointerdown', onceWake);
  });
  requestWakeLock();

  /* ---------------- 2. 状态与图表实例 ---------------- */
  function $(id) { return document.getElementById(id); }
  var DPR = Math.max(2, window.devicePixelRatio || 1);
  var charts = {};
  var registeredMaps = {};

  function getChart(id) {
    if (charts[id]) return charts[id];
    var el = $(id);
    if (!el) return null;
    charts[id] = echarts.init(el, null, { devicePixelRatio: DPR });
    return charts[id];
  }

  /* 清理中国 GeoJSON 中重复拉高包围盒的低纬碎岛与辅助十段线（ECharts 注册 'china' 时会自动渲染规范的南海诸岛小窗） */
  function prepareChinaGeo(raw) {
    if (!raw || !Array.isArray(raw.features)) return raw;
    function polyMaxLat(poly) {
      var m = -999;
      var ring = poly && poly[0];
      if (!ring) return m;
      for (var i = 0; i < ring.length; i++) {
        if (ring[i][1] > m) m = ring[i][1];
      }
      return m;
    }
    var feats = [];
    raw.features.forEach(function (f) {
      var p = f.properties || {};
      if (!p.name || p.adchar === 'JD') return;
      if (p.name === '海南省' && f.geometry && f.geometry.type === 'MultiPolygon') {
        var kept = f.geometry.coordinates.filter(function (poly) { return polyMaxLat(poly) >= 18.0; });
        if (kept.length) {
          feats.push({
            type: f.type,
            properties: f.properties,
            geometry: { type: 'MultiPolygon', coordinates: kept }
          });
          return;
        }
      }
      feats.push(f);
    });
    return { type: 'FeatureCollection', features: feats };
  }

  function ensureMapRegistered(mapName, geoJson) {
    if (registeredMaps[mapName]) return;
    echarts.registerMap(mapName, mapName === 'china' ? prepareChinaGeo(geoJson) : geoJson);
    registeredMaps[mapName] = true;
  }

  var state = {
    view: 'china',            /* 'china' | 'province' */
    activeProv: null,         /* 当前下钻的省份元信息（CHINA_STATIONS 中某项） */
    activeMapName: 'china',   /* 当前 ECharts map 名称 */
    activeGeoSize: 615,       /* 动态适配当前地图宽高比的 layoutSize */
    activeGeoBounds: null,    /* 当前省级地图包围盒，供 2D 标签防重叠排布使用 */
    stations: API.CHINA_STATIONS,
    layer: 'temp',            /* 'temp' | 'pm25' | 'wind' */
    listMode: 'watch',        /* 'watch' | 'temp' | 'pm25' | 'wind' */
    waveMode: 'tempRain',     /* 'tempRain' | 'aqiHum' | 'wind' */
    selectedGeo: '山东省',
    snapshot: null,
    detail: null,
    userLocation: null,
    lastSync: '',
    viewSeq: 0,
    selectSeq: 0
  };

  /* 根据任意省级 GeoJSON 真实宽高比计算包围盒与最佳 layoutSize */
  function calcGeoMetrics(geoJson, aspectScale) {
    var minX = 999, minY = 999, maxX = -999, maxY = -999;
    function walk(arr) {
      if (!Array.isArray(arr) || !arr.length) return;
      if (typeof arr[0] === 'number' && typeof arr[1] === 'number') {
        if (arr[0] < minX) minX = arr[0];
        if (arr[0] > maxX) maxX = arr[0];
        if (arr[1] < minY) minY = arr[1];
        if (arr[1] > maxY) maxY = arr[1];
      } else {
        for (var i = 0; i < arr.length; i++) walk(arr[i]);
      }
    }
    ((geoJson && geoJson.features) || []).forEach(function (f) {
      if (f && f.geometry && f.geometry.coordinates) walk(f.geometry.coordinates);
    });
    if (minX >= maxX || minY >= maxY) return { size: 540, bounds: null };
    var projW = (maxX - minX) * (aspectScale || 0.82);
    var projH = maxY - minY;
    var size = projW >= projH ? Math.min(780, Math.round(510 * (projW / projH))) : 510;
    return { size: size, bounds: { minX: minX, maxX: maxX, minY: minY, maxY: maxY } };
  }

  /* 通用 2D 省级标签防重叠排布器：大面积区县原位居中，极密主城区自动向四周匀开并附细指引线 */
  function resolveProvinceLabels(list, sel, bounds, layoutSize, aspectScale) {
    if (!bounds || !list || list.length <= 1) return null;
    var minX = bounds.minX, maxX = bounds.maxX;
    var minY = bounds.minY, maxY = bounds.maxY;
    var spanX = Math.max(0.05, (maxX - minX) * aspectScale);
    var spanY = Math.max(0.05, maxY - minY);
    var pxPerUnit = layoutSize / Math.max(spanX, spanY);
    var pxPerLng = pxPerUnit * aspectScale;
    var pxPerLat = pxPerUnit;

    var nodes = list.map(function (rec, idx) {
      var isSel = sel && rec.geoName === sel.geoName;
      var ax = (rec.geoPos[0] - minX) * pxPerLng;
      var ay = (maxY - rec.geoPos[1]) * pxPerLat;
      var chars = Math.max(2, (rec.name || '').length);
      var w = isSel ? Math.max(54, chars * 13 + 18) : Math.max(30, chars * 12 + 8);
      var h = isSel ? 34 : 26;
      return { geoName: rec.geoName, ax: ax, ay: ay, x: ax, y: ay, w: w, h: h, isSel: isSel, idx: idx };
    });

    var ITERS = 52;
    for (var it = 0; it < ITERS; it++) {
      var moved = false;
      for (var i = 0; i < nodes.length; i++) {
        for (var j = i + 1; j < nodes.length; j++) {
          var a = nodes[i], b = nodes[j];
          var dx = b.x - a.x;
          var dy = b.y - a.y;
          var minDx = (a.w + b.w) * 0.5 + 4;
          var minDy = (a.h + b.h) * 0.5 + 3;
          var ox = minDx - Math.abs(dx);
          var oy = minDy - Math.abs(dy);
          if (ox > 0 && oy > 0) {
            moved = true;
            var sx, sy;
            if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
              var ang = (i * 2.39996 + j * 1.1) % (Math.PI * 2);
              sx = Math.cos(ang) * minDx * 0.5;
              sy = Math.sin(ang) * minDy * 0.5;
            } else if (ox < oy) {
              sx = (dx >= 0 ? 1 : -1) * ox * 0.56;
              sy = (dy >= 0 ? 1 : -1) * Math.min(2.5, oy * 0.14);
            } else {
              sx = (dx >= 0 ? 1 : -1) * Math.min(2.5, ox * 0.14);
              sy = (dy >= 0 ? 1 : -1) * oy * 0.56;
            }
            var wa = a.isSel ? 0.18 : (b.isSel ? 0.82 : 0.5);
            var wb = 1 - wa;
            a.x -= sx * wa * 2;
            a.y -= sy * wa * 2;
            b.x += sx * wb * 2;
            b.y += sy * wb * 2;
          }
        }
      }
      if (it < ITERS - 10) {
        for (var k = 0; k < nodes.length; k++) {
          var n = nodes[k];
          n.x += (n.ax - n.x) * 0.08;
          n.y += (n.ay - n.y) * 0.08;
        }
      }
      if (!moved) break;
    }

    var map = {};
    nodes.forEach(function (n) {
      var dist = Math.hypot(n.x - n.ax, n.y - n.ay);
      map[n.geoName] = {
        pos: [minX + n.x / pxPerLng, maxY - n.y / pxPerLat],
        anchor: [minX + n.ax / pxPerLng, maxY - n.ay / pxPerLat],
        displaced: dist > 12
      };
    });
    return map;
  }

  /* 全国 34 省经校准的标签坐标：34 省全部常驻显示、零缺字、零碰撞、零孤立散点 */
  var CHINA_LABEL_POS = {
    '新疆维吾尔自治区': [85.5, 41.2],
    '西藏自治区': [88.8, 31.6],
    '青海省': [96.0, 35.6],
    '甘肃省': [103.5, 35.4],
    '宁夏回族自治区': [106.1, 37.5],
    '内蒙古自治区': [113.2, 43.2],
    '黑龙江省': [127.8, 47.6],
    '吉林省': [126.2, 43.6],
    '辽宁省': [123.3, 41.2],
    '北京市': [116.2, 40.5],
    '天津市': [118.9, 39.2],
    '河北省': [115.2, 38.2],
    '山西省': [112.1, 37.6],
    '山东省': [118.3, 36.3],
    '陕西省': [108.9, 34.8],
    '河南省': [113.6, 33.9],
    '江苏省': [119.5, 33.2],
    '安徽省': [117.0, 31.8],
    '上海市': [122.4, 31.3],
    '湖北省': [112.3, 31.0],
    '四川省': [102.6, 30.6],
    '重庆市': [107.6, 29.8],
    '浙江省': [120.1, 29.0],
    '湖南省': [111.7, 27.5],
    '江西省': [115.6, 27.5],
    '贵州省': [106.7, 26.7],
    '福建省': [118.2, 25.9],
    '云南省': [101.4, 24.9],
    '广西壮族自治区': [108.6, 23.7],
    '广东省': [113.5, 23.7],
    '台湾省': [121.3, 23.6],
    '香港特别行政区': [115.6, 21.6],
    '澳门特别行政区': [112.1, 21.4],
    '海南省': [109.7, 19.1]
  };

  function setStatus(mode, text) {
    var box = $('sourceStatus');
    if (box) {
      box.classList.toggle('is-loading', mode === 'loading');
      box.classList.toggle('is-sim', mode === 'fallback' || mode === 'partial');
    }
    if ($('sourceText')) $('sourceText').textContent = text;
  }

  function simulationLabel(source) {
    if (source === 'live') return '';
    return source === 'partial' ? ' · 部分模拟' : ' · 模拟数据';
  }

  function updateClock() {
    var el = $('dgClock');
    if (!el) return;
    var d = new Date();
    var ts = API.pad2(d.getHours()) + ':' + API.pad2(d.getMinutes()) + ':' + API.pad2(d.getSeconds());
    el.textContent = d.getFullYear() + '-' + API.pad2(d.getMonth() + 1) + '-' + API.pad2(d.getDate())
      + ' ' + ts + (state.lastSync ? ' · ' + state.lastSync + ' 同步' : '');
  }

  function populateProvinceDropdown() {
    var sel = $('provSelect');
    if (!sel) return;
    API.CHINA_STATIONS.forEach(function (st) {
      var opt = document.createElement('option');
      opt.value = st.adcode;
      opt.textContent = st.prov + '（' + st.name + '）';
      sel.appendChild(opt);
    });
  }

  /* ---------------- 3. 第一眼：超大实况热力与 34 省全量下钻地图 ---------------- */
  var mapBound = false;

  /* 鲜明且克制的气象热力色阶：一眼看懂全国冷暖与空气污染带 */
  function choroplethFill(rec, layer) {
    if (layer === 'temp') {
      if (rec.temp <= -15) return '#1e3a8a';
      if (rec.temp <= -5)  return '#1d4ed8';
      if (rec.temp <= 2)   return '#0369a1';
      if (rec.temp <= 10)  return '#0f766e';
      if (rec.temp <= 18)  return '#3f6212';
      if (rec.temp <= 25)  return '#a16207';
      return '#b91c1c';
    }
    if (layer === 'pm25') {
      if (rec.aqi <= 50)  return '#065f46';
      if (rec.aqi <= 100) return '#1e5f74';
      if (rec.aqi <= 150) return '#92400e';
      if (rec.aqi <= 200) return '#991b1b';
      return '#6b21a8';
    }
    if (rec.wind < 2.5)  return '#0f2f52';
    if (rec.wind < 5.5)  return '#0c547a';
    if (rec.wind < 9.0)  return '#0f766e';
    if (rec.wind < 13.8) return '#92400e';
    return '#991b1b';
  }

  function dotColor(rec, layer) {
    if (layer === 'temp') return API.tempColor(rec.temp);
    if (layer === 'pm25') return rec.aqiColor;
    return API.windColor(rec.wind);
  }

  function shortMetric(rec, layer) {
    if (layer === 'temp') return (Math.round(rec.temp) || 0) + '°';
    if (layer === 'pm25') return String(rec.pm25);
    return rec.wind.toFixed(1);
  }

  function focusMetric(rec, layer) {
    if (layer === 'temp') return rec.temp.toFixed(1) + '°C';
    if (layer === 'pm25') return 'PM2.5 ' + rec.pm25;
    return rec.wind.toFixed(1) + ' m/s';
  }

  function renderMap() {
    if (!state.snapshot) return;
    var isChina = state.view === 'china';
    var layer = state.layer;
    var list = state.snapshot.list;
    var sel = state.snapshot.map[state.selectedGeo] || list[0];
    if (!sel) return;

    /* 同步顶栏标题、面包屑、下拉框和下钻按钮 */
    if ($('mainTitle')) {
      var region = isChina ? '中国' : state.activeProv.prov;
      var mode = state.snapshot.source === 'live' ? '实时' : '';
      $('mainTitle').textContent = region + mode + '气象与空气质量监测';
    }
    if ($('crumbChina')) $('crumbChina').classList.toggle('active', isChina);
    if ($('crumbSep')) $('crumbSep').hidden = isChina;
    if ($('crumbProv')) {
      $('crumbProv').hidden = isChina;
      if (!isChina) $('crumbProv').textContent = state.activeProv.prov + ' · ' + list.length + ' 站';
    }
    if ($('provSelect')) {
      $('provSelect').value = isChina ? 'china' : state.activeProv.adcode;
    }
    if ($('mapHint')) {
      $('mapHint').textContent = isChina
        ? '单击选省 · 再次点击下钻省内地图'
        : '点击任意地市查 24h 预报 · Esc 返回全国';
    }
    var drillBtn = $('mapDrillBtn');
    if (drillBtn) {
      drillBtn.textContent = isChina
        ? ('进入' + sel.prov + '详细地图 →')
        : '← 返回全国地图';
    }
    var heroDrill = $('heroDrillBtn');
    if (heroDrill) {
      heroDrill.hidden = !isChina;
      heroDrill.textContent = '查看' + sel.prov + '地图 →';
    }

    /* 各区域实况热力着色 + 选中区域亮白描边高亮 */
    var regions = list.map(function (rec) {
      var isSel = rec.geoName === sel.geoName;
      return {
        name: rec.geoName,
        itemStyle: {
          areaColor: choroplethFill(rec, layer),
          borderColor: isSel ? '#f8fafc' : 'rgba(203,225,248,.38)',
          borderWidth: isSel ? 2.4 : (isChina ? 0.9 : 1.1),
          shadowColor: isSel ? 'rgba(56,189,248,.75)' : 'transparent',
          shadowBlur: isSel ? 18 : 0
        }
      };
    });

    var geoConf = isChina
      ? { aspectScale: 0.82, size: 760, baseCenter: ['50%', '50.2%'], topCenter: ['50%', '49.2%'] }
      : { aspectScale: 0.82, size: state.activeGeoSize || 540, baseCenter: ['50%', '51.0%'], topCenter: ['50%', '50.0%'] };

    /* 统一标签层：全国 34 省用校准坐标，省内地图用 2D 防重叠排布器，密区自动引出细指引线 */
    var provLayout = isChina
      ? null
      : resolveProvinceLabels(list, sel, state.activeGeoBounds, geoConf.size, geoConf.aspectScale);
    var labelPos = function (rec) {
      if (isChina) return CHINA_LABEL_POS[rec.geoName] || rec.geoPos;
      return (provLayout && provLayout[rec.geoName]) ? provLayout[rec.geoName].pos : rec.geoPos;
    };
    var pts = [];
    var leaderLines = [];
    var anchorDots = [];
    list.forEach(function (rec) {
      var layoutInfo = provLayout && provLayout[rec.geoName];
      if (layoutInfo && layoutInfo.displaced) {
        leaderLines.push({ coords: [layoutInfo.anchor, layoutInfo.pos] });
        anchorDots.push({ value: layoutInfo.anchor });
      }
      if (rec.geoName === sel.geoName) return;
      var title = isChina ? rec.prov : rec.name;
      var isDisplaced = !!(layoutInfo && layoutInfo.displaced);
      pts.push({
        name: title,
        geoName: rec.geoName,
        value: labelPos(rec),
        symbolSize: 1,
        itemStyle: { color: 'transparent' },
        label: {
          show: true,
          position: 'inside',
          align: 'center',
          verticalAlign: 'middle',
          backgroundColor: isDisplaced ? 'rgba(6,18,36,.82)' : 'transparent',
          borderColor: isDisplaced ? 'rgba(148,184,224,.32)' : 'transparent',
          borderWidth: isDisplaced ? 1 : 0,
          borderRadius: isDisplaced ? 4 : 0,
          padding: isDisplaced ? [2, 4] : 0,
          formatter: '{n|' + title + '}\n{v|' + shortMetric(rec, layer) + '}',
          rich: {
            n: {
              color: '#f1f5f9',
              fontSize: (isChina || list.length >= 16) ? 11 : 12,
              fontWeight: 600,
              lineHeight: (isChina || list.length >= 16) ? 13 : 15,
              align: 'center',
              textBorderColor: 'rgba(5,13,26,.94)',
              textBorderWidth: 2.5
            },
            v: {
              color: '#bae6fd',
              fontSize: (isChina || list.length >= 16) ? 10 : 11,
              fontWeight: 700,
              lineHeight: (isChina || list.length >= 16) ? 12 : 14,
              align: 'center',
              textBorderColor: 'rgba(5,13,26,.96)',
              textBorderWidth: 2.5
            }
          }
        }
      });
    });

    /* 当前聚焦区域原地高亮胶囊（紧凑不遮挡周边省市标签） */
    var selTitle = isChina ? sel.prov : sel.name;
    var focusPin = [{
      name: selTitle,
      geoName: sel.geoName,
      value: labelPos(sel),
      symbolSize: 1,
      itemStyle: { color: 'transparent' },
      label: {
        show: true,
        position: 'inside',
        align: 'center',
        verticalAlign: 'middle',
        backgroundColor: 'rgba(6,20,40,.96)',
        borderColor: '#38bdf8',
        borderWidth: 1.5,
        borderRadius: 6,
        padding: [3, 7],
        shadowColor: 'rgba(56,189,248,.45)',
        shadowBlur: 12,
        formatter: '{ns|' + selTitle + '}\n{vs|' + focusMetric(sel, layer) + '}',
        rich: {
          ns: {
            color: '#ffffff',
            fontSize: 12,
            fontWeight: 700,
            lineHeight: 15,
            align: 'center'
          },
          vs: {
            color: '#38bdf8',
            fontSize: 11,
            fontWeight: 700,
            lineHeight: 14,
            align: 'center'
          }
        }
      }
    }];

    /* 地图色阶图例（右下角） */
    var legendItems = layer === 'temp'
      ? [
          ['<-15°', '#1e3a8a'], ['-15~-5°', '#1d4ed8'], ['-5~2°', '#0369a1'],
          ['2~10°', '#0f766e'], ['10~18°', '#3f6212'], ['18~25°', '#a16207'], ['>25°', '#b91c1c']
        ]
      : (layer === 'pm25'
        ? [['优 ≤50', '#065f46'], ['良 ≤100', '#1e5f74'], ['轻度 ≤150', '#92400e'], ['中度 ≤200', '#991b1b'], ['重度 >200', '#6b21a8']]
        : [['微风 <2.5', '#0f2f52'], ['轻风 <5.5', '#0c547a'], ['和风 <9', '#0f766e'], ['强风 <13.8', '#92400e'], ['大风 ≥13.8', '#991b1b']]);

    renderMapFlanks(list, sel, legendItems);

    var c = getChart('chartMap');
    if (!c) return;
    c.setOption({
      animation: false,
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(8,20,38,.96)',
        borderColor: 'rgba(56,189,248,.45)',
        borderWidth: 1,
        padding: [10, 12],
        textStyle: { color: '#e2eefb', fontSize: 13, lineHeight: 22 },
        formatter: function (p) {
          var gName = (p.data && p.data.geoName) || p.name;
          var r = gName && state.snapshot && state.snapshot.map[gName];
          if (!r) return '';
          var actionTip = isChina
            ? '<div style="margin-top:4px;color:#7dd3fc;font-size:12px">点击查看详情 · 再次点击下钻' + r.prov + '省内地图</div>'
            : '<div style="margin-top:4px;color:#7dd3fc;font-size:12px">点击加载该城 24 小时逐时预报</div>';
          return '<div style="font-size:15px;font-weight:700;color:#fff;margin-bottom:2px">' + r.name
            + ' <span style="font-weight:400;font-size:13px;color:#94a3b8">' + r.weatherText + simulationLabel(r.source) + '</span></div>'
            + '气温：<b style="color:' + API.tempColor(r.temp) + '">' + r.temp.toFixed(1) + '°C</b>（体感 ' + r.feels.toFixed(1) + '°C）<br/>'
            + '空气：<b style="color:' + r.aqiColor + '">AQI ' + r.aqi + ' · ' + r.aqiLabel + '</b>（PM2.5 ' + r.pm25 + '）<br/>'
            + '风速：' + r.windDirText + ' ' + r.wind.toFixed(1) + ' m/s · 湿度 ' + r.humidity + '%'
            + actionTip;
        }
      },
      geo: [
        {
          map: state.activeMapName,
          aspectScale: geoConf.aspectScale,
          layoutCenter: geoConf.baseCenter,
          layoutSize: geoConf.size,
          roam: false,
          silent: true,
          z: 1,
          itemStyle: {
            areaColor: '#050e1c',
            borderColor: 'rgba(56,189,248,.42)',
            borderWidth: 1.8,
            shadowColor: 'rgba(14,116,196,.42)',
            shadowBlur: 20,
            shadowOffsetY: 5
          }
        },
        {
          map: state.activeMapName,
          aspectScale: geoConf.aspectScale,
          layoutCenter: geoConf.topCenter,
          layoutSize: geoConf.size,
          roam: false,
          z: 2,
          itemStyle: {
            areaColor: '#102848',
            borderColor: 'rgba(203,225,248,.35)',
            borderWidth: isChina ? 0.9 : 1.1
          },
          emphasis: {
            itemStyle: {
              areaColor: '#1d64a8',
              borderColor: '#f8fafc',
              borderWidth: 1.8
            },
            label: { show: false }
          },
          select: { disabled: true },
          regions: regions
        }
      ],
      series: [
        {
          name: '指引线',
          type: 'lines',
          coordinateSystem: 'geo',
          geoIndex: 1,
          silent: true,
          z: 3,
          lineStyle: { color: 'rgba(186,230,253,.52)', width: 1, curveness: 0.08 },
          data: leaderLines
        },
        {
          name: '锚点',
          type: 'scatter',
          coordinateSystem: 'geo',
          geoIndex: 1,
          silent: true,
          z: 3,
          symbolSize: 4,
          itemStyle: { color: '#7dd3fc', borderColor: '#07111f', borderWidth: 1 },
          data: anchorDots
        },
        {
          name: '监测站点',
          type: 'scatter',
          coordinateSystem: 'geo',
          geoIndex: 1,
          z: 4,
          emphasis: { scale: false },
          data: pts
        },
        {
          name: '聚焦站点',
          type: 'scatter',
          coordinateSystem: 'geo',
          geoIndex: 1,
          z: 6,
          emphasis: { scale: false },
          data: focusPin
        }
      ]
    }, true);

    if (!mapBound) {
      mapBound = true;
      c.on('click', function (p) {
        var gName = (p && p.data && p.data.geoName) || (p && p.name) || '';
        if (!gName || !state.snapshot || !state.snapshot.map[gName]) return;
        /* 全国视图：点未选中省 → 查实况；再点已选中省 → 直接下钻该省地市地图！ */
        if (state.view === 'china' && gName === state.selectedGeo) {
          var prov = API.findProvinceByGeo(gName);
          if (prov) enterProvince(prov);
          return;
        }
        selectCity(gName);
      });
      c.on('dblclick', function (p) {
        if (state.view !== 'china') return;
        var gName = (p && p.data && p.data.geoName) || (p && p.name) || '';
        var prov = API.findProvinceByGeo(gName);
        if (prov) enterProvince(prov);
      });
    }
  }

  /* 地图左右轻磨砂联动浮卡：左侧随图层展示实况极值 TOP，右侧展示热门省份直达与色阶图例 */
  var HOT_PROVS = ['370000', '110000', '310000', '440000', '320000', '330000', '510000', '230000', '650000'];
  function renderMapFlanks(list, sel, legendItems) {
    var layer = state.layer;
    var leftBody = $('mfLeftBody');
    if (leftBody) {
      var titleMap = { temp: '冷暖极值', pm25: '空气质量极值', wind: '大风站点排行' };
      if ($('mfLeftTitle')) $('mfLeftTitle').textContent = titleMap[layer] || '区域极值';
      leftBody.textContent = '';

      function addGroup(label, items, fmtFn, colFn) {
        var h = document.createElement('div');
        h.className = 'mf-group-lbl';
        h.textContent = label;
        leftBody.appendChild(h);
        var ul = document.createElement('ul');
        ul.className = 'mf-rank-list';
        items.forEach(function (r) {
          var li = document.createElement('li');
          li.setAttribute('data-geo', r.geoName);
          if (sel && r.geoName === sel.geoName) li.className = 'active';
          var dot = document.createElement('i');
          dot.className = 'mf-dot';
          dot.style.background = colFn(r);
          var nm = document.createElement('span');
          nm.className = 'mf-city';
          nm.textContent = r.name;
          var vl = document.createElement('b');
          vl.className = 'mf-val';
          vl.style.color = colFn(r);
          vl.textContent = fmtFn(r);
          li.appendChild(dot); li.appendChild(nm); li.appendChild(vl);
          ul.appendChild(li);
        });
        leftBody.appendChild(ul);
      }

      if (layer === 'temp') {
        var byDesc = list.slice().sort(function (a, b) { return b.temp - a.temp; });
        var byAsc = list.slice().sort(function (a, b) { return a.temp - b.temp; });
        addGroup('最暖 TOP 3', byDesc.slice(0, 3), function (r) { return r.temp.toFixed(1) + '°'; }, function (r) { return API.tempColor(r.temp); });
        addGroup('最冷 TOP 3', byAsc.slice(0, 3), function (r) { return r.temp.toFixed(1) + '°'; }, function (r) { return API.tempColor(r.temp); });
      } else if (layer === 'pm25') {
        var byPmDesc = list.slice().sort(function (a, b) { return b.pm25 - a.pm25; });
        var byPmAsc = list.slice().sort(function (a, b) { return a.pm25 - b.pm25; });
        addGroup('污染偏重 TOP 3', byPmDesc.slice(0, 3), function (r) { return r.pm25 + ' μg'; }, function (r) { return r.aqiColor; });
        addGroup('空气最优 TOP 3', byPmAsc.slice(0, 3), function (r) { return r.pm25 + ' μg'; }, function (r) { return r.aqiColor; });
      } else {
        var byWind = list.slice().sort(function (a, b) { return b.wind - a.wind; });
        addGroup('风速 TOP 6', byWind.slice(0, 6), function (r) { return r.wind.toFixed(1) + ' m/s'; }, function (r) { return API.windColor(r.wind); });
      }
    }

    var qGrid = $('mfQuickGrid');
    if (qGrid) {
      qGrid.textContent = '';
      var curCode = state.view === 'province' && state.activeProv ? state.activeProv.adcode : '';
      HOT_PROVS.forEach(function (code) {
        var p = API.findProvinceByGeo(code);
        if (!p) return;
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mf-qbtn' + (curCode === code ? ' active' : '');
        btn.setAttribute('data-adcode', code);
        btn.textContent = p.prov;
        qGrid.appendChild(btn);
      });
    }

    var legList = $('mfLegList');
    if (legList && legendItems) {
      var legTitles = { temp: '气温色阶 (°C)', pm25: '国标 AQI 等级', wind: '风速色阶 (m/s)' };
      if ($('mfLegTitle')) $('mfLegTitle').textContent = legTitles[layer] || '图例';
      legList.textContent = '';
      legendItems.forEach(function (it) {
        var item = document.createElement('div');
        item.className = 'mf-leg-item';
        var sw = document.createElement('i');
        sw.style.background = it[1];
        item.appendChild(sw);
        item.appendChild(document.createTextNode(it[0]));
        legList.appendChild(item);
      });
    }
  }

  /* ---------------- 4. 第二眼：右侧聚焦城市深度实况面板 ---------------- */
  function renderInspector(rec) {
    if (!rec) return;
    if ($('curCityName')) $('curCityName').textContent = rec.name;
    if ($('curCityMeta')) {
      $('curCityMeta').textContent = rec.prov + ' · ' + rec.lng.toFixed(1) + '°E ' + rec.lat.toFixed(1) + '°N' + simulationLabel(rec.source);
    }
    if ($('curWeatherIcon')) $('curWeatherIcon').innerHTML = API.weatherSvg(rec.weatherIcon);
    if ($('curTemp')) $('curTemp').textContent = rec.temp.toFixed(1);
    if ($('curWeatherDesc')) $('curWeatherDesc').textContent = rec.weatherText;
    if ($('curFeels')) $('curFeels').textContent = rec.feels.toFixed(1) + '°C';
    if ($('valHum')) $('valHum').textContent = rec.humidity + '%';
    if ($('valPress')) $('valPress').textContent = rec.pressure + ' hPa';

    /* AQI & PM2.5 色谱条 */
    if ($('valAqi')) {
      $('valAqi').textContent = String(rec.aqi);
      $('valAqi').style.color = rec.aqiColor;
    }
    if ($('tagAqi')) {
      $('tagAqi').textContent = rec.aqiLabel;
      $('tagAqi').style.color = rec.aqiColor;
      $('tagAqi').style.background = 'rgba(255,255,255,.08)';
    }
    if ($('valPm25')) $('valPm25').textContent = String(rec.pm25);
    if ($('valPrimary')) $('valPrimary').textContent = rec.primaryPollutant;
    if ($('aqiMarker')) {
      var posPct = Math.min(97, Math.max(3, rec.aqi / 300 * 100));
      $('aqiMarker').style.left = posPct.toFixed(1) + '%';
    }

    /* 迷你风向罗盘 + 风速 + 当前降水 */
    if ($('compassNeedle')) $('compassNeedle').style.transform = 'rotate(' + rec.windDir + 'deg)';
    if ($('valWind')) $('valWind').textContent = rec.wind.toFixed(1) + ' m/s';
    if ($('compassDir')) $('compassDir').textContent = rec.windDirText;
    if ($('windLevelText')) $('windLevelText').textContent = rec.windLevelText;
    if ($('tagRain')) $('tagRain').textContent = rec.precip.toFixed(1) + ' mm';

    /* 8 格污染物与气象补充栅格（4×2 严格对齐） */
    var grid = $('pollutantGrid');
    if (grid) {
      var cells = [
        { k: 'PM2.5', v: rec.pm25 + ' μg', pct: Math.min(100, rec.pm25 / 150 * 100), col: rec.aqiColor },
        { k: 'PM10',  v: rec.pm10 + ' μg', pct: Math.min(100, rec.pm10 / 200 * 100), col: '#38bdf8' },
        { k: 'O₃',    v: rec.o3 + ' μg',   pct: Math.min(100, rec.o3 / 200 * 100),   col: '#2dd4bf' },
        { k: 'NO₂',   v: rec.no2 + ' μg',  pct: Math.min(100, rec.no2 / 120 * 100),  col: '#60a5fa' },
        { k: 'SO₂',   v: rec.so2 + ' μg',  pct: Math.min(100, rec.so2 / 80 * 100),   col: '#818cf8' },
        { k: 'CO',    v: rec.co.toFixed(2) + ' mg', pct: Math.min(100, rec.co / 2.2 * 100), col: '#a78bfa' },
        { k: '紫外线', v: 'UV ' + rec.uv.toFixed(1), pct: Math.min(100, rec.uv / 10 * 100), col: '#fbbf24' },
        { k: '风向角', v: rec.windDir + '°', pct: Math.min(100, rec.wind / 15 * 100), col: API.windColor(rec.wind) }
      ];
      grid.textContent = '';
      cells.forEach(function (it) {
        var box = document.createElement('div');
        box.className = 'pol-cell';
        var top = document.createElement('div');
        top.className = 'pol-top';
        var sp = document.createElement('span');
        sp.textContent = it.k;
        var b = document.createElement('b');
        b.textContent = it.v;
        top.appendChild(sp);
        top.appendChild(b);
        var tr = document.createElement('div');
        tr.className = 'pol-track';
        var bar = document.createElement('i');
        bar.style.width = Math.max(8, Math.round(it.pct)) + '%';
        bar.style.background = it.col;
        tr.appendChild(bar);
        box.appendChild(top);
        box.appendChild(tr);
        grid.appendChild(box);
      });
    }
  }

  /* 右侧底部速切列表（极值 / 气温 TOP5 / PM2.5 TOP5 / 风速 TOP5） */
  function renderCityList() {
    if (!state.snapshot) return;
    var list = state.snapshot.list;
    var ul = $('cityList');
    if (!ul) return;
    if ($('listScopeTitle')) {
      $('listScopeTitle').textContent = state.view === 'china'
        ? '全国焦点速切'
        : (state.activeProv.prov + '焦点速切');
    }
    ul.textContent = '';

    if (state.listMode === 'watch') {
      var maxT = list[0], minT = list[0], maxPm = list[0], maxW = list[0], wet = null;
      list.forEach(function (r) {
        if (r.temp > maxT.temp) maxT = r;
        if (r.temp < minT.temp) minT = r;
        if (r.pm25 > maxPm.pm25) maxPm = r;
        if (r.wind > maxW.wind) maxW = r;
        if ((r.precip > 0 || r.weatherCat === '雨雪') && (!wet || r.precip > wet.precip)) wet = r;
      });
      var rows = [
        {
          cls: maxPm.aqi > 150 ? 'err' : (maxPm.aqi > 100 ? 'warn' : 'ok'),
          tag: maxPm.aqi > 100 ? '污染峰值' : '空气监测',
          rec: maxPm,
          note: 'AQI ' + maxPm.aqi + ' · ' + maxPm.aqiLabel,
          val: maxPm.pm25 + ' μg/m³'
        },
        {
          cls: maxW.wind >= 10.8 ? 'err' : (maxW.wind >= 6.5 ? 'warn' : 'info'),
          tag: '最大风速',
          rec: maxW,
          note: maxW.windDirText + ' · ' + maxW.windShort,
          val: maxW.wind.toFixed(1) + ' m/s'
        },
        {
          cls: 'info',
          tag: '最低气温',
          rec: minT,
          note: minT.weatherText + ' · 体感 ' + minT.feels.toFixed(0) + '°',
          val: minT.temp.toFixed(1) + '°C'
        },
        {
          cls: maxT.temp >= 30 ? 'err' : 'ok',
          tag: '最高气温',
          rec: maxT,
          note: maxT.weatherText + ' · 湿度 ' + maxT.humidity + '%',
          val: maxT.temp.toFixed(1) + '°C'
        }
      ];
      if (wet) {
        rows.push({
          cls: 'warn',
          tag: '降水量',
          rec: wet,
          note: wet.weatherText + ' · 湿度 ' + wet.humidity + '%',
          val: wet.precip.toFixed(1) + ' mm'
        });
      }
      rows.forEach(function (rw) {
        var li = document.createElement('li');
        li.setAttribute('data-geo', rw.rec.geoName);
        if (rw.rec.geoName === state.selectedGeo) li.className = 'selected';
        var t = document.createElement('span'); t.className = 'cl-tag ' + rw.cls; t.textContent = rw.tag;
        var n = document.createElement('span'); n.className = 'cl-name'; n.textContent = rw.rec.name;
        var d = document.createElement('span'); d.className = 'cl-note'; d.textContent = rw.note;
        var v = document.createElement('span'); v.className = 'cl-val'; v.textContent = rw.val;
        li.appendChild(t); li.appendChild(n); li.appendChild(d); li.appendChild(v);
        ul.appendChild(li);
      });
      return;
    }

    var m = state.listMode;
    var sorted = list.slice().sort(function (a, b) { return b[m] - a[m]; }).slice(0, 5);
    var minV = Math.min.apply(null, sorted.map(function (r) { return r[m]; }));
    var maxV = Math.max.apply(null, sorted.map(function (r) { return r[m]; }));
    var span = Math.max(1, maxV - minV);

    sorted.forEach(function (r, idx) {
      var li = document.createElement('li');
      li.setAttribute('data-geo', r.geoName);
      if (r.geoName === state.selectedGeo) li.className = 'selected';
      var t = document.createElement('span');
      t.className = 'cl-tag ' + (idx === 0 ? 'warn' : 'info');
      t.textContent = 'TOP ' + (idx + 1);
      var n = document.createElement('span'); n.className = 'cl-name'; n.textContent = r.name;
      var bw = document.createElement('div'); bw.className = 'cl-bar';
      var bi = document.createElement('i');
      var pct = Math.round(28 + (r[m] - minV) / span * 72);
      bi.style.width = pct + '%';
      bi.style.background = dotColor(r, m);
      bw.appendChild(bi);
      var v = document.createElement('span'); v.className = 'cl-val';
      v.textContent = m === 'temp' ? (r.temp.toFixed(1) + '°C') : (m === 'pm25' ? (r.pm25 + ' μg/m³') : (r.wind.toFixed(1) + ' m/s'));
      li.appendChild(t); li.appendChild(n); li.appendChild(bw); li.appendChild(v);
      ul.appendChild(li);
    });
  }

  /* ---------------- 5. 第三眼：底部宽幅 24 小时逐时预报曲线（含逐时天气图标条） ---------------- */
  var WX_ICON_KEYS = ['sun', 'moon', 'partly', 'partlyNight', 'cloud', 'fog', 'rain', 'snow', 'storm'];
  var wxRichCache = null;

  function getWeatherRich() {
    if (wxRichCache) return wxRichCache;
    var r = {
      tm: { color: '#9fb6d0', fontSize: 12, lineHeight: 16, align: 'center' },
      tx: { color: '#cbd5e1', fontSize: 11, lineHeight: 19, padding: [0, 0, 0, 3], verticalAlign: 'middle' }
    };
    WX_ICON_KEYS.forEach(function (k) {
      var uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(API.weatherSvg(k));
      r['ic_' + k] = {
        width: 18,
        height: 18,
        lineHeight: 19,
        fontSize: 1,
        color: 'transparent',
        verticalAlign: 'middle',
        backgroundColor: { image: uri }
      };
    });
    wxRichCache = r;
    return r;
  }

  function hourlyWxInfo(det, idx) {
    var wmo = det.wmos && det.wmos[idx] != null ? det.wmos[idx] : 0;
    var isDay = det.isDays && det.isDays[idx] != null ? det.isDays[idx] : 1;
    return API.decodeHourlyWmo(wmo, isDay);
  }

  function hourlyTooltipHead(det, rec, idx) {
    var info = hourlyWxInfo(det, idx);
    return '<div style="display:flex;align-items:center;gap:6px;margin-bottom:3px">'
      + '<b>' + det.hours[idx] + '</b>（' + rec.name + '）'
      + '<span class="wx-tip-ico">' + API.weatherSvg(info.icon) + '</span>'
      + '<span style="color:#bae6fd">' + info.text + simulationLabel(det.hourSources[idx]) + '</span>'
      + '</div>';
  }

  function buildHourlyXAxis(det) {
    return {
      type: 'category',
      boundaryGap: true,
      data: det.hours,
      axisLine: { lineStyle: { color: 'rgba(148,184,224,.22)' } },
      axisTick: { show: false },
      axisLabel: {
        interval: 1,
        margin: 7,
        formatter: function (val, idx) {
          var realIdx = det.hours.indexOf(val);
          var info = hourlyWxInfo(det, realIdx >= 0 ? realIdx : idx);
          return '{tm|' + val + '}\n{ic_' + info.icon + '| }{tx|' + info.short + '}';
        },
        rich: getWeatherRich()
      }
    };
  }

  function updateForecastSource(det) {
    var tag = $('fcSourceTag');
    if (!tag) return;
    tag.classList.toggle('is-sim', !!det && det.source !== 'live');
    tag.textContent = API.forecastSourceLabel(det);
  }

  function renderForecast24h() {
    var rec = state.snapshot && state.snapshot.map[state.selectedGeo];
    var det = state.detail;
    if (!rec || !det) return;

    if ($('fcCityName')) $('fcCityName').textContent = rec.name;
    updateForecastSource(det);

    var minT = Math.min.apply(null, det.temps);
    var maxT = Math.max.apply(null, det.temps);
    var rainSum = det.precips.reduce(function (s, v) { return s + (v || 0); }, 0);
    var maxProb = Math.max.apply(null, det.precipProbs);
    var pmPeak = Math.max.apply(null, det.pm25s);
    var comfort = API.calcComfort(rec, det);

    if ($('rvTempRange')) $('rvTempRange').textContent = minT.toFixed(1) + ' ~ ' + maxT.toFixed(1) + '°C';
    if ($('rvRainSum')) $('rvRainSum').textContent = rainSum.toFixed(1) + ' mm';
    if ($('rvRainProb')) $('rvRainProb').textContent = maxProb + '%';
    if ($('rvPmPeak')) $('rvPmPeak').textContent = String(pmPeak);

    var sc = $('rvScore');
    if (sc) {
      sc.textContent = comfort.score + '分 · ' + comfort.grade;
      sc.className = 'adv-score' + (comfort.cls === 'ok' ? '' : ' ' + comfort.cls);
    }
    if ($('rvText')) {
      $('rvText').textContent = rec.source === 'live' && det.source === 'live'
        ? comfort.tip : '数据含模拟值，舒适度评分仅供演示';
    }

    var c = getChart('chartForecast24h');
    if (!c) return;

    if (state.waveMode === 'tempRain') {
      var yMin = Math.floor(minT - 2);
      var yMax = Math.ceil(maxT + 2);
      var rainMax = Math.max(4, Math.ceil(Math.max.apply(null, det.precips) * 1.5));
      var crossZero = yMin < 0 && yMax > 0;
      c.setOption({
        animationDuration: 320,
        grid: { left: 48, right: 48, top: 36, bottom: 54 },
        tooltip: {
          trigger: 'axis',
          backgroundColor: 'rgba(8,20,38,.96)',
          borderColor: 'rgba(56,189,248,.45)',
          borderWidth: 1,
          textStyle: { color: '#e2eefb', fontSize: 13 },
          formatter: function (ps) {
            var i = ps[0].dataIndex;
            return hourlyTooltipHead(det, rec, i)
              + '气温：<b style="color:#38bdf8">' + det.temps[i].toFixed(1) + ' °C</b><br/>'
              + '降水：<b style="color:#60a5fa">' + det.precips[i].toFixed(1) + ' mm</b>（概率 ' + det.precipProbs[i] + '%）<br/>'
              + '湿度：' + det.hums[i] + '% · 风速 ' + det.winds[i].toFixed(1) + ' m/s';
          }
        },
        legend: {
          top: 2, left: 'center', itemWidth: 14, itemHeight: 8, itemGap: 20,
          textStyle: { color: '#9fb6d0', fontSize: 12 },
          data: ['气温 (°C)', '降水量 (mm)']
        },
        xAxis: buildHourlyXAxis(det),
        yAxis: [
          {
            type: 'value', name: '°C', min: yMin, max: yMax, splitNumber: 4,
            nameTextStyle: { color: '#7dd3fc', fontSize: 12 },
            splitLine: { lineStyle: { color: 'rgba(148,184,224,.12)', type: 'dashed' } },
            axisLabel: { color: '#9fb6d0', fontSize: 12, formatter: '{value}°' }
          },
          {
            type: 'value', name: 'mm', min: 0, max: rainMax, splitNumber: 4,
            nameTextStyle: { color: '#60a5fa', fontSize: 12 },
            splitLine: { show: false },
            axisLabel: { color: '#6d86a4', fontSize: 12 }
          }
        ],
        series: [
          {
            name: '降水量 (mm)',
            type: 'bar',
            yAxisIndex: 1,
            barWidth: 16,
            itemStyle: {
              borderRadius: [4, 4, 0, 0],
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: 'rgba(96,165,250,.85)' },
                { offset: 1, color: 'rgba(30,64,175,.2)' }
              ])
            },
            data: det.precips
          },
          {
            name: '气温 (°C)',
            type: 'line',
            yAxisIndex: 0,
            smooth: 0.35,
            showSymbol: false,
            lineStyle: { width: 3, color: '#38bdf8' },
            itemStyle: { color: '#38bdf8' },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: 'rgba(56,189,248,.28)' },
                { offset: 1, color: 'rgba(56,189,248,.01)' }
              ])
            },
            markPoint: {
              symbolSize: 36,
              label: { color: '#07111f', fontSize: 11, fontWeight: 'bold', formatter: function (p) { return (Math.round(p.value) || 0) + '°'; } },
              data: [
                { type: 'max', name: '最高', itemStyle: { color: '#fbbf24' } },
                { type: 'min', name: '最低', itemStyle: { color: '#7dd3fc' } }
              ]
            },
            markLine: crossZero ? {
              silent: true, symbol: 'none',
              lineStyle: { color: 'rgba(125,211,252,.42)', type: 'dashed', width: 1 },
              label: { show: true, position: 'insideEndTop', formatter: '0°C', color: '#7dd3fc', fontSize: 11 },
              data: [{ yAxis: 0 }]
            } : undefined,
            data: det.temps
          }
        ]
      }, true);
    } else if (state.waveMode === 'aqiHum') {
      var pmMax = Math.max(120, Math.ceil(pmPeak / 25) * 25 + 25);
      c.setOption({
        animationDuration: 320,
        grid: { left: 48, right: 48, top: 36, bottom: 54 },
        tooltip: {
          trigger: 'axis',
          backgroundColor: 'rgba(8,20,38,.96)',
          borderColor: 'rgba(56,189,248,.45)',
          borderWidth: 1,
          textStyle: { color: '#e2eefb', fontSize: 13 },
          formatter: function (ps) {
            var i = ps[0].dataIndex;
            return hourlyTooltipHead(det, rec, i)
              + 'PM2.5：<b style="color:#c084fc">' + det.pm25s[i] + ' μg/m³</b><br/>'
              + '相对湿度：<b style="color:#34d399">' + det.hums[i] + '%</b>';
          }
        },
        legend: {
          top: 2, left: 'center', itemWidth: 14, itemHeight: 8, itemGap: 20,
          textStyle: { color: '#9fb6d0', fontSize: 12 },
          data: ['PM2.5 (μg/m³)', '相对湿度 (%)']
        },
        xAxis: buildHourlyXAxis(det),
        yAxis: [
          {
            type: 'value', name: 'μg/m³', min: 0, max: pmMax, splitNumber: 4,
            nameTextStyle: { color: '#c084fc', fontSize: 12 },
            splitLine: { lineStyle: { color: 'rgba(148,184,224,.12)', type: 'dashed' } },
            axisLabel: { color: '#9fb6d0', fontSize: 12 }
          },
          {
            type: 'value', name: '%', min: 0, max: 100, splitNumber: 4,
            nameTextStyle: { color: '#34d399', fontSize: 12 },
            splitLine: { show: false },
            axisLabel: { color: '#6d86a4', fontSize: 12, formatter: '{value}%' }
          }
        ],
        series: [
          {
            name: 'PM2.5 (μg/m³)', type: 'line', yAxisIndex: 0, smooth: 0.35, showSymbol: false,
            lineStyle: { width: 2.8, color: '#c084fc' }, itemStyle: { color: '#c084fc' },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: 'rgba(192,132,252,.28)' },
                { offset: 1, color: 'rgba(192,132,252,.02)' }
              ])
            },
            markLine: {
              silent: true, symbol: 'none',
              lineStyle: { color: 'rgba(239,68,68,.7)', type: 'dashed', width: 1.2 },
              label: { show: true, position: 'insideEndTop', formatter: '良限值 75 μg/m³', color: '#fca5a5', fontSize: 11 },
              data: [{ yAxis: 75 }]
            },
            data: det.pm25s
          },
          {
            name: '相对湿度 (%)', type: 'line', yAxisIndex: 1, smooth: 0.35, showSymbol: false,
            lineStyle: { width: 2.2, color: '#34d399' }, itemStyle: { color: '#34d399' },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: 'rgba(52,211,153,.18)' },
                { offset: 1, color: 'rgba(52,211,153,.01)' }
              ])
            },
            data: det.hums
          }
        ]
      }, true);
    } else {
      var wMax = Math.max(12, Math.ceil(Math.max.apply(null, det.winds) + 3));
      c.setOption({
        animationDuration: 320,
        grid: { left: 48, right: 24, top: 36, bottom: 54 },
        tooltip: {
          trigger: 'axis',
          backgroundColor: 'rgba(8,20,38,.96)',
          borderColor: 'rgba(56,189,248,.45)',
          borderWidth: 1,
          textStyle: { color: '#e2eefb', fontSize: 13 },
          formatter: function (ps) {
            var i = ps[0].dataIndex;
            var bf = API.beaufort(det.winds[i]);
            return hourlyTooltipHead(det, rec, i)
              + '风速：<b style="color:#2dd4bf">' + det.winds[i].toFixed(1) + ' m/s</b>（' + bf.text + '）';
          }
        },
        xAxis: buildHourlyXAxis(det),
        yAxis: {
          type: 'value', name: 'm/s', min: 0, max: wMax, splitNumber: 4,
          nameTextStyle: { color: '#2dd4bf', fontSize: 12 },
          splitLine: { lineStyle: { color: 'rgba(148,184,224,.12)', type: 'dashed' } },
          axisLabel: { color: '#9fb6d0', fontSize: 12 }
        },
        series: [{
          name: '24h 风速 (m/s)', type: 'line', smooth: 0.35, showSymbol: false,
          lineStyle: { width: 2.8, color: '#2dd4bf' }, itemStyle: { color: '#2dd4bf' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(45,212,191,.28)' },
              { offset: 1, color: 'rgba(45,212,191,.02)' }
            ])
          },
          markPoint: {
            symbolSize: 36,
            label: { color: '#07111f', fontSize: 11, fontWeight: 'bold', formatter: function (p) { return p.value.toFixed(1); } },
            data: [{ type: 'max', name: '最大风速', itemStyle: { color: '#fbbf24' } }]
          },
          data: det.winds
        }]
      }, true);
    }
  }

  /* ---------------- 6. 地图左下宏观条 + 右下无重复概览 ---------------- */
  function renderMacroAndOverview() {
    if (!state.snapshot) return;
    var list = state.snapshot.list;
    var n = list.length || 1;
    var sumT = 0;
    var maxT = list[0], minT = list[0], maxW = list[0];
    var cGood = 0, cMod = 0, cLight = 0, cHeavy = 0;
    var skyMap = { '晴朗': 0, '多云阴': 0, '雨雪': 0, '雾霾': 0 };

    list.forEach(function (r) {
      sumT += r.temp;
      if (r.temp > maxT.temp) maxT = r;
      if (r.temp < minT.temp) minT = r;
      if (r.wind > maxW.wind) maxW = r;
      if (r.aqi <= 50) cGood++;
      else if (r.aqi <= 100) cMod++;
      else if (r.aqi <= 200) cLight++;
      else cHeavy++;
      skyMap[r.weatherCat] = (skyMap[r.weatherCat] || 0) + 1;
    });

    var avgT = sumT / n;
    var goodTotal = cGood + cMod;
    var goodPct = Math.round(goodTotal / n * 100);

    /* 地图左下角一行宏观条 */
    if ($('msScopeLbl')) $('msScopeLbl').textContent = state.view === 'china' ? '全国均温' : (state.activeProv.prov + '均温');
    if ($('kpiAvgTemp')) $('kpiAvgTemp').textContent = avgT.toFixed(1) + '°C';
    if ($('kpiMaxTemp')) $('kpiMaxTemp').textContent = maxT.name + ' ' + maxT.temp.toFixed(1) + '°';
    if ($('kpiMinTemp')) $('kpiMinTemp').textContent = minT.name + ' ' + minT.temp.toFixed(1) + '°';
    if ($('kpiGoodSummary')) $('kpiGoodSummary').textContent = goodTotal + '/' + n + ' 城 (' + goodPct + '%)';
    if ($('kpiMaxWind')) $('kpiMaxWind').textContent = maxW.name + ' ' + maxW.wind.toFixed(1) + ' m/s';

    /* 右下角宏观空气与片区均温概览 */
    if ($('ovTitle')) {
      $('ovTitle').textContent = state.view === 'china'
        ? '全国空气构成与片区均温'
        : (state.activeProv.prov + '空气构成与片区均温');
    }
    if ($('ovSub')) $('ovSub').textContent = n + ' 个监测站点';

    /* AQI 分段构成条 */
    var segs = [
      { label: '优', count: cGood, color: '#34d399' },
      { label: '良', count: cMod, color: '#eab308' },
      { label: '轻中度', count: cLight, color: '#f97316' },
      { label: '重度+', count: cHeavy, color: '#a855f7' }
    ];
    var barEl = $('ovAqiBar'), legEl = $('ovAqiLegend');
    if (barEl && legEl) {
      barEl.textContent = '';
      legEl.textContent = '';
      segs.forEach(function (s) {
        if (s.count > 0) {
          var iEl = document.createElement('i');
          iEl.style.width = (s.count / n * 100).toFixed(1) + '%';
          iEl.style.background = s.color;
          barEl.appendChild(iEl);
        }
        var sp = document.createElement('span');
        var dot = document.createElement('i');
        dot.style.background = s.color;
        var b = document.createElement('b');
        b.textContent = String(s.count);
        sp.appendChild(dot);
        sp.appendChild(document.createTextNode(s.label + ' '));
        sp.appendChild(b);
        legEl.appendChild(sp);
      });
    }

    /* 实况天气 4 胶囊 */
    var skyRow = $('ovSkyRow');
    if (skyRow) {
      skyRow.textContent = '';
      ['晴朗', '多云阴', '雨雪', '雾霾'].forEach(function (k) {
        var chip = document.createElement('div');
        chip.className = 'sky-chip';
        var sp = document.createElement('span'); sp.textContent = k;
        var b = document.createElement('b'); b.textContent = String(skyMap[k] || 0);
        chip.appendChild(sp); chip.appendChild(b);
        skyRow.appendChild(chip);
      });
    }

    /* 片区均温对比条 */
    var sums = {}, cnts = {}, regOrder = [];
    if (state.view === 'china') {
      regOrder = ['华南地区', '华东地区', '华中地区', '西部地区', '华北东北'];
    } else {
      list.forEach(function (r) { if (regOrder.indexOf(r.region) < 0) regOrder.push(r.region); });
    }
    list.forEach(function (r) {
      sums[r.region] = (sums[r.region] || 0) + r.temp;
      cnts[r.region] = (cnts[r.region] || 0) + 1;
    });
    var rows = regOrder.filter(function (k) { return cnts[k] > 0; }).map(function (k) {
      return { name: k, avg: sums[k] / cnts[k] };
    });
    if (state.view !== 'china') rows.sort(function (a, b) { return b.avg - a.avg; });
    var minA = Math.min.apply(null, rows.map(function (r) { return r.avg; }));
    var maxA = Math.max.apply(null, rows.map(function (r) { return r.avg; }));
    var span = Math.max(4, maxA - minA);

    var rUl = $('regionBars');
    if (rUl) {
      rUl.textContent = '';
      rows.slice(0, 5).forEach(function (r) {
        var li = document.createElement('li');
        var sp = document.createElement('span'); sp.textContent = r.name;
        var tr = document.createElement('div'); tr.className = 'track';
        var bar = document.createElement('i');
        bar.style.width = Math.round(20 + (r.avg - minA) / span * 80) + '%';
        bar.style.background = API.tempColor(r.avg);
        tr.appendChild(bar);
        var b = document.createElement('b'); b.textContent = r.avg.toFixed(1) + '°C';
        li.appendChild(sp); li.appendChild(tr); li.appendChild(b);
        rUl.appendChild(li);
      });
    }
  }

  /* ---------------- 7. 视图流转：全国 / 任意省下钻 / 选城 ---------------- */
  function selectCity(geoName, forceRefresh) {
    if (!state.snapshot || !state.snapshot.map[geoName]) return;
    state.selectedGeo = geoName;
    var rec = state.snapshot.map[geoName];
    var seq = ++state.selectSeq;
    var view = state.viewSeq;
    state.detail = null;
    if ($('fcCityName')) $('fcCityName').textContent = rec.name;
    updateForecastSource(null);
    if (charts.chartForecast24h) charts.chartForecast24h.clear();
    ['rvTempRange', 'rvRainSum', 'rvRainProb', 'rvPmPeak', 'rvScore'].forEach(function (id) {
      if ($(id)) $(id).textContent = '--';
    });

    renderInspector(rec);
    renderCityList();
    renderMap();
    syncAiContextUi();
    if ($('rvText')) $('rvText').textContent = '正在获取 ' + rec.name + ' 24 小时预报...';

    API.fetchCityDetail(rec, rec, forceRefresh).then(function (res) {
      if (seq !== state.selectSeq || view !== state.viewSeq) return;
      state.snapshot.map[geoName] = res.current;
      for (var i = 0; i < state.snapshot.list.length; i++) {
        if (state.snapshot.list[i].geoName === geoName) {
          state.snapshot.list[i] = res.current;
          break;
        }
      }
      state.detail = res.detail;
      updateSnapshotStatus(state.snapshot);
      renderInspector(res.current);
      renderForecast24h();
      renderCityList();
      renderMap();
      renderMacroAndOverview();
      syncAiContextUi();
    });
  }

  function updateSnapshotStatus(snap) {
    snap.source = API.snapshotSource(snap.list);
    var label = state.view === 'china' ? '全国 34 省' : (state.activeProv.prov + ' ' + snap.list.length + ' 站');
    if (snap.source === 'live') setStatus('live', 'Open-Meteo 实时 · ' + label);
    else if (snap.source === 'partial') setStatus('partial', '部分指标为模拟值 · ' + label);
    else setStatus('fallback', '离线气候模拟 · 点刷新重连');
  }

  function applySnapshot(snap, preferredGeo, forceRefresh) {
    state.snapshot = snap;
    state.lastSync = snap.updatedAt;
    var btnRef = $('btnRefresh');
    if (btnRef) btnRef.classList.remove('is-busy');

    updateSnapshotStatus(snap);
    updateClock();

    renderMacroAndOverview();
    var target = (preferredGeo && snap.map[preferredGeo]) ? preferredGeo : snap.list[0].geoName;
    selectCity(target, forceRefresh);
  }

  function enterChina(preferredGeo, forceRefresh) {
    var vSeq = ++state.viewSeq;
    state.view = 'china';
    state.activeProv = null;
    state.activeMapName = 'china';
    state.activeGeoSize = 615;
    state.activeGeoBounds = null;
    state.stations = API.CHINA_STATIONS;
    if (window.CHINA_GEO) ensureMapRegistered('china', window.CHINA_GEO);

    var btnRef = $('btnRefresh');
    if (btnRef) btnRef.classList.add('is-busy');
    setStatus('loading', '正在同步全国 34 省 Open-Meteo 实况...');

    API.fetchStationsSnapshot('china', API.CHINA_STATIONS, forceRefresh).then(function (snap) {
      if (vSeq !== state.viewSeq) return;
      applySnapshot(snap, preferredGeo || '山东省', forceRefresh);
    });
  }

  function enterProvince(provSt, forceRefresh, preferredLoc) {
    if (!provSt) return;
    var vSeq = ++state.viewSeq;
    state.view = 'province';
    state.activeProv = provSt;
    var btnRef = $('btnRefresh');
    if (btnRef) btnRef.classList.add('is-busy');
    setStatus('loading', '正在加载' + provSt.prov + '地市边界与实时气象...');

    API.loadProvinceGeo(provSt).then(function (geoPkg) {
      if (vSeq !== state.viewSeq) return;
      ensureMapRegistered(geoPkg.mapName, geoPkg.geoJson);
      state.activeMapName = geoPkg.mapName;
      var gm = calcGeoMetrics(geoPkg.geoJson, 0.82);
      state.activeGeoSize = gm.size;
      state.activeGeoBounds = gm.bounds;
      state.stations = geoPkg.stations;
      return API.fetchStationsSnapshot('prov_' + provSt.adcode, geoPkg.stations, forceRefresh);
    }).then(function (snap) {
      if (!snap || vSeq !== state.viewSeq) return;
      /* 优先匹配自动定位到的具体市/区，其次默认省会/首府城市 */
      var pref = snap.list[0].geoName;
      var loc = preferredLoc || (state.userLocation && state.userLocation.provStation && state.userLocation.provStation.adcode === provSt.adcode ? state.userLocation : null);
      var locMatch = loc ? API.findStationByLocation(snap.list, loc) : null;
      if (locMatch) {
        pref = locMatch.geoName;
      } else {
        for (var i = 0; i < snap.list.length; i++) {
          if (snap.list[i].name === provSt.name) { pref = snap.list[i].geoName; break; }
        }
      }
      applySnapshot(snap, pref, forceRefresh);
    });
  }

  function updateLocateButton(mode, text) {
    var btn = $('btnLocate');
    var lbl = $('locateText');
    if (btn) {
      btn.classList.toggle('is-busy', mode === 'loading');
      btn.classList.toggle('is-located', mode === 'ok');
    }
    if (lbl) lbl.textContent = text;
  }

  function autoLocateAndFocus(preferBrowser) {
    var startSeq = state.viewSeq;
    updateLocateButton('loading', '定位中...');
    setStatus('loading', '正在自动定位你所在的地区...');

    return API.detectUserLocation({ preferBrowser: !!preferBrowser, force: !!preferBrowser }).then(function (loc) {
      /* 若定位期间用户已手动切换地图，不打断用户操作 */
      if (!preferBrowser && state.viewSeq !== startSeq) {
        if (loc && loc.provStation) {
          state.userLocation = loc;
          var shortTag = loc.city ? API.shortenAreaName(loc.city) : loc.provStation.name;
          updateLocateButton('ok', loc.provStation.prov + (shortTag && shortTag !== loc.provStation.prov ? '·' + shortTag : ''));
        } else {
          updateLocateButton('idle', '定位本地');
        }
        return;
      }

      if (loc && loc.provStation) {
        state.userLocation = loc;
        var areaRaw = loc.district || loc.city || loc.provStation.name;
        var areaShort = API.shortenAreaName(areaRaw) || loc.provStation.name;
        var badge = loc.provStation.prov + (areaShort && areaShort !== loc.provStation.prov ? ' · ' + areaShort : '');
        updateLocateButton('ok', badge);
        enterProvince(loc.provStation, false, loc);
      } else {
        updateLocateButton('idle', '定位本地');
        if (!state.snapshot) enterChina('山东省', false);
        else if (preferBrowser) setStatus('partial', '未能识别所在国内地区，已保持当前视图');
      }
    });
  }

  /* ---------------- 8. AI 气象语言助手（仅调同源 /api/assistant + 语音提问/播报） ---------------- */
  var ai = {
    open: false,
    busy: false,
    ttsOn: true,
    listening: false,
    recognition: null,
    history: [],
    welcomed: false
  };

  function stopSpeaking() {
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (e) { /* 忽略浏览器语音接口异常 */ }
  }

  function speakText(text) {
    if (!text || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      u.rate = 1.04;
      window.speechSynthesis.speak(u);
    } catch (e) { /* 忽略 */ }
  }

  function buildAiContext() {
    if (!state.snapshot) return {};
    var rec = state.snapshot.map[state.selectedGeo] || state.snapshot.list[0];
    var list = state.snapshot.list;
    var n = list.length || 1;
    var sumT = 0, good = 0;
    var maxT = list[0], minT = list[0], maxPm = list[0], maxW = list[0];
    list.forEach(function (r) {
      sumT += r.temp;
      if (r.aqi <= 100) good++;
      if (r.temp > maxT.temp) maxT = r;
      if (r.temp < minT.temp) minT = r;
      if (r.pm25 > maxPm.pm25) maxPm = r;
      if (r.wind > maxW.wind) maxW = r;
    });
    var det = state.detail;
    var fc = det ? {
      source: det.source,
      minTemp: Math.min.apply(null, det.temps).toFixed(1),
      maxTemp: Math.max.apply(null, det.temps).toFixed(1),
      rainSum: +det.precips.reduce(function (s, v) { return s + (v || 0); }, 0).toFixed(1),
      maxRainProb: Math.max.apply(null, det.precipProbs),
      pmPeak: Math.max.apply(null, det.pm25s),
      windPeak: Math.max.apply(null, det.winds).toFixed(1)
    } : null;
    return {
      city: rec ? {
        source: rec.source,
        name: rec.name, prov: rec.prov, weatherText: rec.weatherText,
        temp: rec.temp, feels: rec.feels, humidity: rec.humidity,
        windDirText: rec.windDirText, wind: rec.wind, windLevelText: rec.windLevelText,
        windShort: rec.windShort, pressure: rec.pressure, precip: rec.precip,
        aqi: rec.aqi, aqiLabel: rec.aqiLabel, primaryPollutant: rec.primaryPollutant,
        pm25: rec.pm25, pm10: rec.pm10, uv: rec.uv
      } : null,
      forecast: fc,
      macro: {
        source: state.snapshot.source,
        scopeLabel: state.view === 'china' ? '全国 34 省' : (state.activeProv.prov + '省内'),
        count: n,
        avgTemp: (sumT / n).toFixed(1),
        maxTemp: maxT.name + ' ' + maxT.temp.toFixed(1) + '°C',
        minTemp: minT.name + ' ' + minT.temp.toFixed(1) + '°C',
        goodSummary: good + '/' + n + ' 城（' + Math.round(good / n * 100) + '%）',
        maxPm: maxPm.name + ' PM2.5 ' + maxPm.pm25 + '（AQI ' + maxPm.aqi + '）',
        maxWind: maxW.name + ' ' + maxW.wind.toFixed(1) + ' m/s'
      }
    };
  }

  function syncAiContextUi() {
    if (!state.snapshot) return;
    var rec = state.snapshot.map[state.selectedGeo];
    if (!rec) return;
    if ($('aiCtxBadge')) {
      var simulated = rec.source !== 'live' || (state.detail && state.detail.source !== 'live');
      $('aiCtxBadge').textContent = (simulated ? '含模拟值 · ' : '已同步 · ') + rec.name + ' ' + rec.temp.toFixed(1) + '°C · ' + rec.weatherText + ' · AQI ' + rec.aqi;
    }
    var chips = $('aiChips');
    if (chips) {
      var scopeWord = state.view === 'china' ? '全国' : state.activeProv.prov;
      var qs = [
        '今天' + rec.name + '穿什么合适？',
        rec.name + '未来24小时会下雨吗？',
        rec.name + '现在适合户外跑步吗？',
        scopeWord + '目前哪座城市最冷、污染最高？'
      ];
      chips.textContent = '';
      qs.forEach(function (q) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'ai-chip';
        b.textContent = q;
        b.setAttribute('data-q', q);
        chips.appendChild(b);
      });
    }
  }

  function appendAiMessage(role, text, opts) {
    var box = $('aiMessages');
    if (!box) return null;
    opts = opts || {};
    var wrap = document.createElement('div');
    wrap.className = 'ai-msg ' + role + (opts.blocked ? ' blocked' : '');
    var bubble = document.createElement('div');
    bubble.className = 'ai-bubble';
    bubble.textContent = text;
    wrap.appendChild(bubble);

    if (role === 'assistant' && !opts.pending) {
      var meta = document.createElement('div');
      meta.className = 'ai-msg-meta';
      var lbl = document.createElement('span');
      lbl.textContent = opts.blocked ? '已拦截 · 仅限气象问答' : '气象助手';
      meta.appendChild(lbl);
      if (window.speechSynthesis) {
        var spBtn = document.createElement('button');
        spBtn.type = 'button';
        spBtn.className = 'ai-speak-btn';
        spBtn.textContent = '朗读';
        spBtn.addEventListener('click', function () { speakText(text); });
        meta.appendChild(spBtn);
      }
      wrap.appendChild(meta);
    }
    box.appendChild(wrap);
    box.scrollTop = box.scrollHeight;
    return wrap;
  }

  function toggleAiDrawer(forceOpen) {
    ai.open = typeof forceOpen === 'boolean' ? forceOpen : !ai.open;
    var dr = $('aiDrawer'), btn = $('btnAi');
    if (dr) {
      dr.classList.toggle('open', ai.open);
      dr.setAttribute('aria-hidden', ai.open ? 'false' : 'true');
    }
    if (btn) btn.classList.toggle('active', ai.open);
    if (ai.open) {
      syncAiContextUi();
      if (!ai.welcomed) {
        ai.welcomed = true;
        appendAiMessage(
          'assistant',
          '你好，我是本平台专属 AI 气象语言助手。你可以直接打字或点左下角麦克风语音提问当前城市的天气实况、穿衣建议、24 小时降水及空气质量（非天气类问题将自动拒答）。'
        );
      }
      var inp = $('aiInput');
      if (inp) setTimeout(function () { inp.focus(); }, 180);
    } else {
      stopSpeaking();
      if (ai.listening && ai.recognition) {
        try { ai.recognition.stop(); } catch (e) {}
      }
    }
  }

  function sendAiMessage(rawText) {
    var text = String(rawText || '').trim();
    if (!text || ai.busy) return;
    ai.busy = true;
    var inp = $('aiInput'), sendBtn = $('btnAiSend');
    if (inp) inp.value = '';
    if (sendBtn) sendBtn.disabled = true;

    appendAiMessage('user', text);
    var pendingEl = appendAiMessage('assistant', '正在分析气象数据...', { pending: true });

    fetch('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: text,
        history: ai.history.slice(-8),
        context: buildAiContext()
      })
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (pendingEl && pendingEl.parentNode) pendingEl.parentNode.removeChild(pendingEl);
        var reply = (data && data.reply) || '暂时无法获取气象回复，请稍后重试。';
        var blocked = !!(data && data.blocked);
        appendAiMessage('assistant', reply, { blocked: blocked });
        if (!blocked) {
          ai.history.push({ role: 'user', content: text });
          ai.history.push({ role: 'assistant', content: reply });
          if (ai.history.length > 10) ai.history = ai.history.slice(-10);
        }
        if (ai.ttsOn) speakText(reply);
      })
      .catch(function () {
        if (pendingEl && pendingEl.parentNode) pendingEl.parentNode.removeChild(pendingEl);
        appendAiMessage('assistant', '连接后端气象助手服务失败，请确认已通过 start.bat 启动本地服务后重试。');
      })
      .finally(function () {
        ai.busy = false;
        if (sendBtn) sendBtn.disabled = false;
        if (inp && ai.open) inp.focus();
      });
  }

  function setupVoiceInput() {
    var micBtn = $('btnVoice');
    if (!micBtn) return;
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      micBtn.disabled = true;
      micBtn.title = '当前浏览器不支持语音输入，请直接输入文字';
      return;
    }
    var rec = new SR();
    rec.lang = 'zh-CN';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    ai.recognition = rec;

    rec.onstart = function () {
      ai.listening = true;
      stopSpeaking();
      micBtn.classList.add('listening');
      micBtn.title = '正在聆听中文语音，再次点击停止';
    };
    rec.onresult = function (e) {
      var transcript = '';
      var isFinal = false;
      for (var i = e.resultIndex; i < e.results.length; i++) {
        transcript += e.results[i][0].transcript;
        if (e.results[i].isFinal) isFinal = true;
      }
      var inp = $('aiInput');
      if (inp && transcript) inp.value = transcript;
      if (isFinal && transcript.trim()) sendAiMessage(transcript.trim());
    };
    rec.onerror = function () {
      ai.listening = false;
      micBtn.classList.remove('listening');
    };
    rec.onend = function () {
      ai.listening = false;
      micBtn.classList.remove('listening');
      micBtn.title = '点击开始中文语音提问';
    };

    micBtn.addEventListener('click', function () {
      if (ai.busy) return;
      try {
        if (ai.listening) rec.stop();
        else rec.start();
      } catch (e) { ai.listening = false; micBtn.classList.remove('listening'); }
    });
  }

  /* ---------------- 9. 事件绑定 ---------------- */
  function bindEvents() {
    var crumbChina = $('crumbChina');
    if (crumbChina) {
      crumbChina.addEventListener('click', function () {
        if (state.view !== 'china') enterChina(state.activeProv ? state.activeProv.geoName : '山东省');
      });
    }
    var provSelect = $('provSelect');
    if (provSelect) {
      provSelect.addEventListener('change', function () {
        var val = provSelect.value;
        if (val === 'china') enterChina(state.activeProv ? state.activeProv.geoName : '山东省');
        else {
          var p = API.findProvinceByGeo(val);
          if (p) enterProvince(p);
        }
      });
    }
    var mapDrill = $('mapDrillBtn');
    if (mapDrill) {
      mapDrill.addEventListener('click', function () {
        if (state.view === 'china') {
          var p = API.findProvinceByGeo(state.selectedGeo);
          if (p) enterProvince(p);
        } else {
          enterChina(state.activeProv ? state.activeProv.geoName : '山东省');
        }
      });
    }
    var heroDrill = $('heroDrillBtn');
    if (heroDrill) {
      heroDrill.addEventListener('click', function () {
        if (state.view === 'china') {
          var p = API.findProvinceByGeo(state.selectedGeo);
          if (p) enterProvince(p);
        }
      });
    }
    var layerTabs = $('layerTabs');
    if (layerTabs) {
      layerTabs.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest && e.target.closest('.seg-btn');
        if (!btn) return;
        var lv = btn.getAttribute('data-layer');
        if (!lv || lv === state.layer) return;
        state.layer = lv;
        var all = layerTabs.querySelectorAll('.seg-btn');
        for (var i = 0; i < all.length; i++) all[i].classList.toggle('active', all[i] === btn);
        renderMap();
      });
    }
    var rankTabs = $('rankTabs');
    if (rankTabs) {
      rankTabs.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest && e.target.closest('.mt-btn');
        if (!btn) return;
        var m = btn.getAttribute('data-rank');
        if (!m || m === state.listMode) return;
        state.listMode = m;
        var all = rankTabs.querySelectorAll('.mt-btn');
        for (var i = 0; i < all.length; i++) all[i].classList.toggle('active', all[i] === btn);
        renderCityList();
      });
    }
    var cityList = $('cityList');
    if (cityList) {
      cityList.addEventListener('click', function (e) {
        var li = e.target && e.target.closest && e.target.closest('li[data-geo]');
        if (!li) return;
        var g = li.getAttribute('data-geo');
        if (g) selectCity(g);
      });
    }
    var mfLeft = $('mfLeftBody');
    if (mfLeft) {
      mfLeft.addEventListener('click', function (e) {
        var li = e.target && e.target.closest && e.target.closest('li[data-geo]');
        if (!li) return;
        var g = li.getAttribute('data-geo');
        if (g) selectCity(g);
      });
    }
    var mfQuick = $('mfQuickGrid');
    if (mfQuick) {
      mfQuick.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest && e.target.closest('button[data-adcode]');
        if (!btn) return;
        var code = btn.getAttribute('data-adcode');
        var p = API.findProvinceByGeo(code);
        if (p) enterProvince(p);
      });
    }
    var waveTabs = $('waveTabs');
    if (waveTabs) {
      waveTabs.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest && e.target.closest('.seg-btn');
        if (!btn) return;
        var mode = btn.getAttribute('data-mode');
        if (!mode || mode === state.waveMode) return;
        state.waveMode = mode;
        var all = waveTabs.querySelectorAll('.seg-btn');
        for (var i = 0; i < all.length; i++) all[i].classList.toggle('active', all[i] === btn);
        renderForecast24h();
      });
    }
    var btnLocate = $('btnLocate');
    if (btnLocate) {
      btnLocate.addEventListener('click', function () {
        autoLocateAndFocus(true);
      });
    }
    var btnRefresh = $('btnRefresh');
    if (btnRefresh) {
      btnRefresh.addEventListener('click', function () {
        API.clearCache();
        if (state.view === 'china') enterChina(state.selectedGeo, true);
        else enterProvince(state.activeProv, true);
      });
    }
    var btnAi = $('btnAi');
    if (btnAi) btnAi.addEventListener('click', function () { toggleAiDrawer(); });
    var btnAiClose = $('btnAiClose');
    if (btnAiClose) btnAiClose.addEventListener('click', function () { toggleAiDrawer(false); });
    var btnTts = $('btnTts');
    if (btnTts) {
      btnTts.addEventListener('click', function () {
        ai.ttsOn = !ai.ttsOn;
        btnTts.classList.toggle('active', ai.ttsOn);
        btnTts.textContent = ai.ttsOn ? '播报开' : '播报关';
        if (!ai.ttsOn) stopSpeaking();
      });
    }
    var aiChips = $('aiChips');
    if (aiChips) {
      aiChips.addEventListener('click', function (e) {
        var b = e.target && e.target.closest && e.target.closest('.ai-chip');
        if (!b) return;
        var q = b.getAttribute('data-q');
        if (q) sendAiMessage(q);
      });
    }
    var aiForm = $('aiForm');
    if (aiForm) {
      aiForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var inp = $('aiInput');
        if (inp) sendAiMessage(inp.value);
      });
    }
    setupVoiceInput();
    var btnFull = $('btnFull');
    if (btnFull) btnFull.addEventListener('click', toggleFullscreen);

    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'Escape') {
        if (ai.open) { toggleAiDrawer(false); return; }
        if (state.view === 'province') { enterChina(state.activeProv ? state.activeProv.geoName : '山东省'); }
        return;
      }
      var tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFullscreen(); }
      else if (e.key === 'a' || e.key === 'A') { e.preventDefault(); toggleAiDrawer(); }
      else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); autoLocateAndFocus(true); }
      else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        API.clearCache();
        if (state.view === 'china') enterChina(state.selectedGeo, true);
        else enterProvince(state.activeProv, true);
      }
    });
  }

  /* ---------------- 10. file:// 模式自动探测并无缝跳转本地服务 ---------------- */
  var LOCAL_SERVER_ORIGIN = 'http://127.0.0.1:8020';
  var filePollTimer = null;

  function probeLocalServerAndRedirect(onDown) {
    if (window.location.protocol !== 'file:') return;
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var t = ctrl ? setTimeout(function () { ctrl.abort(); }, 1200) : null;
    fetch(LOCAL_SERVER_ORIGIN + '/api/ping', { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) {
        if (!res.ok) throw new Error('down');
        return res.json();
      })
      .then(function (data) {
        if (data && data.ok) {
          if (filePollTimer) clearInterval(filePollTimer);
          window.location.replace(LOCAL_SERVER_ORIGIN + '/');
        } else if (onDown) {
          onDown();
        }
      })
      .catch(function () {
        if (onDown) onDown();
      })
      .finally(function () { if (t) clearTimeout(t); });
  }

  function setupFileModeBridge() {
    if (window.location.protocol !== 'file:') return;
    var banner = $('fileModeBanner');
    var btnRetry = $('btnRetryLocal');
    var btnDismiss = $('btnDismissBanner');
    if (btnRetry) {
      btnRetry.addEventListener('click', function () { probeLocalServerAndRedirect(); });
    }
    if (btnDismiss) {
      btnDismiss.addEventListener('click', function () {
        if (banner) banner.hidden = true;
        if (filePollTimer) { clearInterval(filePollTimer); filePollTimer = null; }
      });
    }
    probeLocalServerAndRedirect(function () {
      if (banner) banner.hidden = false;
      if (!filePollTimer) {
        filePollTimer = setInterval(function () { probeLocalServerAndRedirect(); }, 2500);
      }
    });
  }

  /* ---------------- 11. 启动 ---------------- */
  var started = false;
  function init() {
    if (started) return;
    started = true;
    setupFileModeBridge();
    populateProvinceDropdown();
    bindEvents();
    updateClock();
    setInterval(updateClock, 1000);
    autoLocateAndFocus(false);
    setInterval(function () {
      API.clearCache();
      if (state.view === 'china') enterChina(state.selectedGeo, true);
      else enterProvince(state.activeProv, true);
    }, 10 * 60 * 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.WEATHER_DASH = {
    enterChina: enterChina,
    enterProvince: enterProvince,
    selectCity: selectCity,
    toggleFullscreen: toggleFullscreen
  };
})();
