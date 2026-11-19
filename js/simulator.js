/* ==========================================================
 * 大屏模拟数据引擎（电梯运行监测主题）
 * 全部数值由前端随机游走合成，仅用于演示动效，无外部请求。
 * 各处数据保持业务对应：已处理+待处理=报警总数、各类型报警之和=报警总数、
 * 电梯台数与状态/类型/楼宇分布一致、本机 765 次/29 天 ≈ 日均 27 次。
 * ========================================================== */
(function () {
  'use strict';

  var REDUCED = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fmt = function (n) { return Math.round(n).toLocaleString('en-US'); };
  var clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };
  var rand = function (lo, hi) { return lo + Math.random() * (hi - lo); };

  function $(id) { return document.getElementById(id); }

  var els = {
    projects: $('dgProjects'), duration: $('dgDuration'),
    devices: $('dgDevices'), active: $('dgActive'), records: $('dgRecords'),
    speed: $('dgSpeed'), track: $('dgTrack'),
    school: $('dgSchool'), company: $('dgCompany'),
    apps: $('dgApps'), pub: $('dgPublic'), pubed: $('dgPublished'),
    exec: $('dgExec'), subElev: $('dgSubElev')
  };

  var state = {
    projects: 1013468,            /* 全平台电梯运行总次数(次)，统计周期 29 天 */
    devices: 1286, sensors: 9002, /* 电梯(台)/传感器(个)，每台 7 个传感器：1286×7=9002 */
    active: 33436,                /* 今日运行(次) */
    records: 12845336,            /* 采集数据(条) */
    speed: 1.476,                 /* 本机当前速度 m/s */
    apps: 1247,                   /* 报警总数 */
    pub: 1183, pubed: 64,         /* 已处理 + 待处理 = 报警总数 */
    exec: 1183,                   /* 处理记录数 = 已处理 */
    alarmTypes: [486, 322, 196, 158, 85] /* 各类型报警，总和 = 报警总数 */
  };

  /* 本机有效运行时间基线：0天5时4分52秒，随真实秒针递增 */
  var durationBase = 5 * 3600 + 4 * 60 + 52;
  var loadAt = Date.now();

  /* 运行曲线 6 通道（与 dashboard.js 的初始曲线共用一份数据） */
  var curveData = window.NLE_DASH && window.NLE_DASH.curveData;
  var CURVE_BAND = [
    [0.15, 1.50], [0.10, 1.20], [0.12, 1.40],
    [0.02, 0.28], [0.02, 0.22], [0.03, 0.30]
  ];
  var CURVE_AMP = [0.08, 0.07, 0.08, 0.03, 0.025, 0.035];
  /* 均值回归目标：让曲线始终在"正常运行"量级附近波动，不漂移到贴边值 */
  var CURVE_TARGET = [1.05, 0.75, 0.90, 0.14, 0.10, 0.17];

  /* 本机状态占比（每日分钟数）与平台级分布的漂移基线 */
  var regionNames = ['运行中', '待机', '检修'];
  var regionVals = [838, 492, 110];
  /* 省内三大经济圈台数：与 dashboard.js 省内分布环图一致，合计 = 电梯台数 */
  var distData = [
    { name: '省会经济圈', value: 562, itemStyle: { color: '#e05545' } },
    { name: '胶东经济圈', value: 452, itemStyle: { color: '#f0a35c' } },
    { name: '鲁南经济圈', value: 272, itemStyle: { color: '#5c8fc7' } }
  ];
  var typeData = [
    { name: '客梯', value: 682, itemStyle: { color: '#e05545' } },
    { name: '扶梯', value: 286, itemStyle: { color: '#f0a35c' } },
    { name: '货梯', value: 214, itemStyle: { color: '#f2bfa0' } },
    { name: '医用梯', value: 64, itemStyle: { color: '#5c7d94' } },
    { name: '别墅梯', value: 40, itemStyle: { color: '#8fa3b5' } }
  ];

  /* 报警处理状态饼图：与报警统计面板的 已处理/待处理 数字保持一致 */
  var handleData = [
    { name: '已处理', value: state.pub, itemStyle: { color: '#2ea84f' } },
    { name: '待处理', value: state.pubed, itemStyle: { color: '#e2493b' } }
  ];

  function driftItems(items, lo, hi, step) {
    items.forEach(function (it) {
      it.value = Math.round(clamp(it.value + rand(-step, step), lo, hi));
    });
  }

  /* 报警处理状态条与类型分布条同步刷新，保证数量对应 */
  function updateAlarmUi() {
    if (els.apps) els.apps.textContent = fmt(state.apps);
    if (els.pub) els.pub.textContent = '已处理: ' + fmt(state.pub);
    if (els.pubed) els.pubed.textContent = '待处理: ' + fmt(state.pubed);
    if (els.exec) els.exec.textContent = fmt(state.exec);

    var green = document.querySelector('.pbar.green i');
    var blue = document.querySelector('.pbar.blue i');
    /* 填充最小 8%：避免极小占比时色条与文字严重不符 */
    if (green && state.apps) green.style.width = clamp(state.pub / state.apps * 100, 8, 100).toFixed(1) + '%';
    if (blue && state.apps) blue.style.width = clamp(state.pubed / state.apps * 100, 8, 100).toFixed(1) + '%';

    var maxT = Math.max.apply(null, state.alarmTypes);
    var lis = document.querySelectorAll('.apps-bars li');
    for (var i = 0; i < lis.length && i < state.alarmTypes.length; i++) {
      var b = lis[i].querySelector('b');
      var bar = lis[i].querySelector('.track i');
      if (b) b.textContent = fmt(state.alarmTypes[i]);
      if (bar) bar.style.width = clamp(state.alarmTypes[i] / maxT * 100, 2, 100).toFixed(1) + '%';
    }

    /* 处理状态饼图与面板数字同步，避免两处口径脱节 */
    handleData[0].value = state.pub;
    handleData[1].value = state.pubed;
    var charts = window.NLE_DASH && window.NLE_DASH.charts;
    if (charts && charts.chartSensorPie) {
      charts.chartSensorPie.setOption({ series: [{ data: handleData }] });
    }
  }

  /* 进度动画：render(k∈[0,1])。用定时器而非 rAF 驱动——
     后台标签页 rAF 会被冻结，定时器保证动画最终落地 */
  function animate(dur, render) {
    if (REDUCED || dur <= 0) { render(1); return; }
    var t0 = performance.now();
    var timer = setInterval(function () {
      var k = Math.min(1, (performance.now() - t0) / dur);
      render(1 - Math.pow(1 - k, 3));
      if (k >= 1) clearInterval(timer);
    }, 33);
  }

  /* ---------------- 开场：大数字从 0 滚动到基线 ---------------- */
  function boot() {
    animate(1600, function (k) { if (els.projects) els.projects.textContent = fmt(state.projects * k); });
    animate(2000, function (k) { if (els.exec) els.exec.textContent = fmt(state.exec * k); });
    animate(2400, function (k) {
      if (els.devices) els.devices.textContent = fmt(state.devices * k) + '/' + fmt(state.sensors * k);
    });
    animate(2400, function (k) { if (els.active) els.active.textContent = fmt(state.active * k); });
    animate(2800, function (k) { if (els.records) els.records.textContent = fmt(state.records * k); });
  }

  /* ---------------- 1s：有效运行时间 + 今日运行/采集数据计数 ---------------- */
  setInterval(function () {
    var total = durationBase + Math.floor((Date.now() - loadAt) / 1000);
    var d = Math.floor(total / 86400);
    var h = Math.floor(total % 86400 / 3600);
    var m = Math.floor(total % 3600 / 60);
    var s = total % 60;
    if (els.duration) els.duration.textContent = fmt(d) + '天' + h + '时' + m + '分' + s + '秒';

    state.active += Math.round(rand(0, 3));
    state.records += Math.round(rand(80, 300));
    if (els.active) els.active.textContent = fmt(state.active);
    if (els.records) els.records.textContent = fmt(state.records);
  }, 1000);

  /* ---------------- 2s：本机速度随机游走（0.9-2.2 m/s，远低于 6m/s 标准） ---------------- */
  setInterval(function () {
    state.speed = clamp(state.speed + rand(-0.12, 0.12), 0.9, 2.2);
    var v = state.speed.toFixed(3);
    if (els.speed) els.speed.textContent = v;
    var charts = window.NLE_DASH && window.NLE_DASH.charts;
    if (charts && charts.chartGauge) {
      charts.chartGauge.setOption({ series: [{ data: [{ value: +v }] }] });
    }
  }, 2000);

  /* ---------------- 3s：运行曲线滚动 + 电梯数偶增（新梯接入带 7 个传感器） ---------------- */
  setInterval(function () {
    var charts = window.NLE_DASH && window.NLE_DASH.charts;
    if (curveData && charts && charts.chartSensorLine) {
      for (var i = 0; i < curveData.length; i++) {
        var band = CURVE_BAND[i];
        var last = curveData[i][curveData[i].length - 1];
        var next = clamp(
          last + rand(-CURVE_AMP[i], CURVE_AMP[i]) + (CURVE_TARGET[i] - last) * 0.1,
          band[0], band[1]
        );
        curveData[i].push(+next.toFixed(3));
        curveData[i].shift();
      }
      charts.chartSensorLine.setOption({
        series: [
          { data: curveData[0] }, { data: curveData[1] }, { data: curveData[2] },
          { data: curveData[3] }, { data: curveData[4] }, { data: curveData[5] }
        ]
      });
    }
    if (Math.random() < 0.02) {
      state.devices += 1;
      state.sensors += 7;
    }
    if (els.devices) els.devices.textContent = fmt(state.devices) + '/' + fmt(state.sensors);
    if (els.subElev) els.subElev.textContent = fmt(state.devices); /* 副标题的接入台数同步 */
  }, 3000);

  /* ---------------- 5s：运行总次数累计 + 报警事件（数量与处理状态对应） ---------------- */
  setInterval(function () {
    state.projects += Math.round(rand(0, 2));
    if (els.projects) els.projects.textContent = fmt(state.projects);

    /* 约 12% 概率产生一条新报警：计入随机类型，并归入已处理(90%)或待处理 */
    if (Math.random() < 0.12) {
      state.apps += 1;
      state.alarmTypes[Math.floor(Math.random() * state.alarmTypes.length)] += 1;
      if (Math.random() < 0.9) { state.pub += 1; state.exec += 1; }
      else { state.pubed += 1; }
      updateAlarmUi();
    }

    var charts = window.NLE_DASH && window.NLE_DASH.charts;
    if (charts) {
      driftItems(regionVals, 60, 900, 4);
      if (charts.chartRegionPie) {
        charts.chartRegionPie.setOption({
          series: [{ data: regionNames.map(function (n, i) { return { name: n, value: regionVals[i] }; }) }]
        });
      }
      driftItems(distData, 200, 700, 3);
      driftItems(typeData, 20, 800, 3);
      if (charts.chartDistDonut) charts.chartDistDonut.setOption({ series: [{ data: distData }] });
      if (charts.chartActiveDonut) charts.chartActiveDonut.setOption({ series: [{ data: typeData }] });
    }
  }, 5000);

  /* ---------------- 6s：环形进度漂移 / 运行榜累计 / 运行轨迹切换 ---------------- */
  setInterval(function () {
    var rings = document.querySelectorAll('.ring');
    for (var i = 0; i < rings.length; i++) {
      var p = parseFloat(getComputedStyle(rings[i]).getPropertyValue('--p')) || 50;
      /* 第三环为本机报警次数(0)，弧长保持极小 */
      var lo = i === 2 ? 2 : 4;
      var hi = i === 2 ? 8 : 96;
      rings[i].style.setProperty('--p', clamp(p + rand(-0.6, 0.6), lo, hi).toFixed(1));
    }

    var charts = window.NLE_DASH && window.NLE_DASH.charts;
    if (charts && charts.chartProjectBars) {
      /* 运行次数为累计值，只增不减；首条为本机（教学楼1号），
         与左侧「本机运行统计」环同步，日均按 统计天数 29 天折算 */
      var cur = charts.chartProjectBars.getOption().series[0].data;
      var next = cur.map(function (v, i) {
        var d = Math.round(rand(0, 3));
        if (i === 0) {
          var total = v + d;
          if (els.school) els.school.textContent = fmt(total);
          if (els.company) els.company.textContent = fmt(Math.round(total / 29));
        }
        return v + d;
      });
      charts.chartProjectBars.setOption({ series: [{ data: next }] });
    }

    /* 本机运行轨迹：随机切换楼层（演示动效） */
    if (els.track && Math.random() < 0.35) {
      var f = 1 + Math.floor(Math.random() * 6);
      var t = 1 + Math.floor(Math.random() * 6);
      if (t === f) t = (t % 6) + 1;
      els.track.textContent = f + ' → ' + t;
    }
  }, 6000);

  /* ---------------- 0.5s：黄色设备点柔和呼吸（透明度低频波动，仅展示层，周期约 10s） ---------------- */
  if (!REDUCED) {
    setInterval(function () {
      var charts = window.NLE_DASH && window.NLE_DASH.charts;
      if (charts && charts.chartMap) {
        var o = 0.85 + 0.1 * Math.sin(Date.now() / 1600);
        charts.chartMap.setOption({ series: [{ itemStyle: { opacity: +o.toFixed(3) } }] });
      }
    }, 500);
  }

  boot();
})();
