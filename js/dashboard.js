/* ==========================================================
 * 电梯运行状态监测平台大屏
 * 业务文字/指标参照甲方提供的截图（仅作业务参考）；
 * 全部数据为前端模拟生成，不连接任何真实电梯设备或接口。
 * 设计稿尺寸 2000 x 994，transform 缩放适配窗口
 * ========================================================== */
(function () {
  'use strict';

  /* ---------------- 大屏缩放 ---------------- */
  var screenEl = document.getElementById('screen');
  function fitScreen() {
    var w = document.documentElement.clientWidth;
    var scale = w / 2000;
    screenEl.style.transform = 'scale(' + scale + ')';
    document.body.style.height = (994 * scale) + 'px';
  }
  window.addEventListener('resize', fitScreen);
  fitScreen();

  /* ---------------- 公共配置 ---------------- */
  var AXIS_TXT = '#9db8cf';

  var charts = {};
  function mk(id, option) {
    var el = document.getElementById(id);
    if (!el) return null;
    var c = echarts.init(el);
    c.setOption(option);
    charts[id] = c;
    return c;
  }

  /* ================= 1. 基础信息：本机状态占比（每日分钟数） =================
     容器仅 262px 宽，外部标签放不下，改为环内百分比 + 底部图例 */
  function initRegionPie() {
    mk('chartRegionPie', {
      color: ['#2ea84f', '#f5c542', '#5b7186'],
      legend: {
        bottom: 0,
        left: 'center',
        itemWidth: 10,
        itemHeight: 10,
        icon: 'circle',
        textStyle: { color: '#cfe0f2', fontSize: 12 },
        data: ['运行中', '待机', '检修']
      },
      series: [{
        type: 'pie',
        radius: ['30%', '46%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: '#0c2242', borderWidth: 1 },
        label: { color: '#dfeaf5', fontSize: 12, formatter: '{d}%' },
        labelLine: { length: 6, length2: 4, lineStyle: { color: '#4a6d94' } },
        data: [
          { name: '运行中', value: 838 },
          { name: '待机', value: 492 },
          { name: '检修', value: 110 }
        ]
      }],
      /* 中心文字：主文字 12px + 口径注释 9px（本机每日分钟），两者均不压内环；
         水平与环心同为画布 50% 居中。百分比布局随窗口等比缩放 */
      graphic: [
        {
          type: 'text',
          left: 'center',
          top: '44%',
          style: { text: '状态占比', fill: '#fff', fontSize: 12, fontWeight: 'bold' }
        },
        {
          type: 'text',
          left: 'center',
          top: '53%',
          style: { text: '本机每日分钟', fill: '#9db8cf', fontSize: 9 }
        }
      ]
    });
  }

  /* ================= 2. 运行统计：电梯运行次数 TOP10 =================
     教学楼1号 = 本机，765 次 / 29 天 ≈ 日均 27 次，与左侧基础信息一致 */
  function initProjectBars() {
    var rows = [
      ['教学楼1号', 765],
      ['实验楼2号', 1963],
      ['图书馆1号', 2088],
      ['食堂1号', 2205],
      ['体育馆1号', 2340],
      ['宿舍楼3号', 2487],
      ['行政楼1号', 2612],
      ['教学楼2号', 2768],
      ['实验楼1号', 2874],
      ['图书馆2号', 2931]
    ];
    mk('chartProjectBars', {
      grid: { left: 4, right: 44, top: 6, bottom: 4, containLabel: true },
      xAxis: { type: 'value', show: false },
      yAxis: {
        type: 'category',
        data: rows.map(function (r) { return r[0]; }),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: '#cfe0f2', fontSize: 12 }
      },
      series: [{
        type: 'bar',
        data: rows.map(function (r) { return r[1]; }),
        barWidth: 12,
        itemStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 1, 0, [
            { offset: 0, color: '#1f6fae' },
            { offset: 1, color: '#37c6e8' }
          ])
        },
        label: { show: true, position: 'right', color: '#dfeaf5', fontSize: 12 }
      }]
    });
  }

  /* ================= 3. 电梯在线分布图（山东省地图） =================
     地图数据：阿里云 DataV.GeoAtlas 山东省 370000（vendor/shandong.js，离线挂载 window.SHANDONG_GEO）。
     地图与设备点读取同一份 GeoJSON，坐标系一致；散点逐市按边界随机生成，全部落在山东省内。
     所有设备位置均为前端模拟数据，非真实设备位置。 */

  /* 各市模拟电梯设备数量（黄色普通设备点），总计 210 台 */
  var CITY_DEVICE_COUNTS = {
    '济南市': 24, '青岛市': 26, '临沂市': 20, '烟台市': 16, '潍坊市': 16,
    '淄博市': 14, '济宁市': 14, '泰安市': 12, '威海市': 10, '日照市': 8,
    '德州市': 10, '聊城市': 8, '滨州市': 8, '东营市': 8, '菏泽市': 10, '枣庄市': 6
  };

  /* 重点监测电梯（蓝色光圈）的城市标签方向：错开布置，避免相邻标签重叠 */
  var CITY_LABEL_POS = {
    '济南市': 'right', '青岛市': 'bottom', '临沂市': 'right', '烟台市': 'top',
    '潍坊市': 'right', '淄博市': 'right', '济宁市': 'bottom', '泰安市': 'bottom',
    '威海市': 'right', '日照市': 'right', '德州市': 'top', '聊城市': 'left',
    '滨州市': 'left', '东营市': 'right', '菏泽市': 'left', '枣庄市': 'bottom'
  };

  function gauss() {
    var u = 0, v = 0;
    while (!u) u = Math.random();
    while (!v) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /* 射线法：点是否在多边形环内 */
  function inRing(x, y, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  /* 逐市生成模拟设备点：优先围绕市区高斯散布，越界即重采样，确保全部落在该市域内 */
  function randomShandongPoints() {
    var pts = [];
    var feats = (window.SHANDONG_GEO && window.SHANDONG_GEO.features) || [];
    feats.forEach(function (f) {
      var props = f.properties || {};
      var count = CITY_DEVICE_COUNTS[props.name] || 6;
      var center = props.center;
      var g = f.geometry;
      var polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      /* 只在主陆地多边形（包围盒面积最大的外环）内采样：
         避免点位落到 GeoJSON 中面积很小、视觉上几乎不可见的小岛多边形里，
         否则这些点看起来像落在海面上 */
      var mainRing = null, area = 0, minX = 999, minY = 999, maxX = -999, maxY = -999;
      polys.forEach(function (poly) {
        var ring = poly[0];
        var rMinX = 999, rMinY = 999, rMaxX = -999, rMaxY = -999;
        for (var i = 0; i < ring.length; i++) {
          if (ring[i][0] < rMinX) rMinX = ring[i][0];
          if (ring[i][0] > rMaxX) rMaxX = ring[i][0];
          if (ring[i][1] < rMinY) rMinY = ring[i][1];
          if (ring[i][1] > rMaxY) rMaxY = ring[i][1];
        }
        var a = (rMaxX - rMinX) * (rMaxY - rMinY);
        if (a > area) {
          area = a;
          mainRing = ring;
          minX = rMinX; minY = rMinY; maxX = rMaxX; maxY = rMaxY;
        }
      });
      var rings = mainRing ? [mainRing] : [];
      var got = 0, tries = 0;
      while (got < count && tries < count * 400) {
        tries++;
        var lng, lat;
        if (center && Math.random() < 0.72) {
          /* 围绕市区聚集 */
          lng = center[0] + 0.28 * gauss();
          lat = center[1] + 0.22 * gauss();
        } else {
          /* 市域包围盒内均匀补充 */
          lng = minX + (maxX - minX) * Math.random();
          lat = minY + (maxY - minY) * Math.random();
        }
        if (lng < minX || lng > maxX || lat < minY || lat > maxY) continue;
        var hit = false;
        for (var k = 0; k < rings.length; k++) {
          if (inRing(lng, lat, rings[k])) { hit = true; break; }
        }
        if (hit) { pts.push([lng, lat]); got++; }
      }
    });
    return pts;
  }

  function shortName(n) {
    return n.replace(/(省|市|自治区|特别行政区|壮族|回族|维吾尔|自治)/g, '');
  }

  /* ---- 蓝色城市标记贴边优化（仅展示层，原始数据不动） ----
     威海/菏泽/枣庄/聊城等市 center 紧邻海岸或省界，标记视觉上贴边。
     距省界比例小于 EDGE_INSET 的标记按缺口比例向省内回拉 EDGE_PULL；
     回拉点若越出本市域，则向原始 center 折半回收（最多 4 次），
     保证标记仍落在本市陆地内。GeoJSON 原始坐标与统计数据均不改动 */
  var EDGE_INSET = 0.18;
  var EDGE_PULL = 0.45;

  function pointInCity(pt, f) {
    var polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (var a = 0; a < polys.length; a++) {
      if (inRing(pt[0], pt[1], polys[a][0])) return true;
    }
    return false;
  }

  function edgePull(pt, bbox) {
    var spanLng = bbox.maxX - bbox.minX;
    var spanLat = bbox.maxY - bbox.minY;
    var x = pt[0], y = pt[1], d;
    d = (x - bbox.minX) / spanLng;
    if (d < EDGE_INSET) x += (EDGE_INSET - d) * spanLng * EDGE_PULL;
    d = (bbox.maxX - x) / spanLng;
    if (d < EDGE_INSET) x -= (EDGE_INSET - d) * spanLng * EDGE_PULL;
    d = (y - bbox.minY) / spanLat;
    if (d < EDGE_INSET) y += (EDGE_INSET - d) * spanLat * EDGE_PULL;
    d = (bbox.maxY - y) / spanLat;
    if (d < EDGE_INSET) y -= (EDGE_INSET - d) * spanLat * EDGE_PULL;
    return [x, y];
  }

  function initMap() {
    echarts.registerMap('shandong', window.SHANDONG_GEO);
    var pts = randomShandongPoints();

    /* 省域包围盒（由 GeoJSON 实时计算，不硬编码） */
    var provBbox = { minX: 999, minY: 999, maxX: -999, maxY: -999 };
    (window.SHANDONG_GEO && window.SHANDONG_GEO.features || []).forEach(function (f) {
      var polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      polys.forEach(function (poly) {
        poly[0].forEach(function (pt) {
          if (pt[0] < provBbox.minX) provBbox.minX = pt[0];
          if (pt[0] > provBbox.maxX) provBbox.maxX = pt[0];
          if (pt[1] < provBbox.minY) provBbox.minY = pt[1];
          if (pt[1] > provBbox.maxY) provBbox.maxY = pt[1];
        });
      });
    });

    /* 重点监测电梯：坐标取自 GeoJSON 各市 center（贴边市做展示层回拉，见上方说明） */
    var cityMarks = [];
    ((window.SHANDONG_GEO && window.SHANDONG_GEO.features) || []).forEach(function (f) {
      var p = f.properties || {};
      if (!p.center) return;
      var pos = edgePull(p.center, provBbox);
      var k = 0;
      while (k < 4 && !pointInCity(pos, f)) {
        pos = [(p.center[0] + pos[0]) / 2, (p.center[1] + pos[1]) / 2];
        k++;
      }
      if (!pointInCity(pos, f)) pos = p.center; /* 兜底：保持原位 */
      cityMarks.push({
        name: p.name,
        value: pos,
        label: { position: CITY_LABEL_POS[p.name] || 'right' }
      });
    });

    mk('chartMap', {
      animation: false,
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(8,24,39,.94)',
        borderColor: '#3f6d99',
        borderWidth: 1,
        textStyle: { color: '#dfeaf5', fontSize: 12 },
        formatter: function (p) {
          if (p.seriesType === 'effectScatter') return p.name + '<br/>重点监测电梯';
          if (p.seriesType === 'scatter') return '电梯设备';
          return p.name || '';
        }
      },
      geo: {
        map: 'shandong',
        /* 放大居中：宽约占容器 95%、高约占 78%，下方留出有效运行时间，上方避开标题 */
        layoutCenter: ['50%', '51.5%'],
        layoutSize: 780,
        roam: false,
        itemStyle: {
          areaColor: '#3b4046',
          borderColor: '#14181d',
          borderWidth: 1,
          shadowColor: 'rgba(0,0,0,.45)',
          shadowBlur: 10,
          shadowOffsetY: 8
        },
        emphasis: {
          itemStyle: { areaColor: '#389BB7', borderColor: '#7fd9ee' },
          label: {
            show: true,
            color: '#fff',
            fontSize: 14,
            fontWeight: 'bold',
            formatter: function (p) { return shortName(p.name); }
          }
        },
        select: { disabled: true }
        /* 正常态不显示市名标注：城市名由蓝色监测点标签承担，避免重叠 */
      },
      legend: {
        top: 8,
        left: 12,
        itemWidth: 12,
        itemHeight: 12,
        icon: 'circle',
        textStyle: { color: '#dfeaf5', fontSize: 13 },
        data: ['电梯设备', '重点监测电梯']
      },
      series: [
        {
          name: '电梯设备',
          type: 'scatter',
          coordinateSystem: 'geo',
          symbolSize: 6.5,
          itemStyle: { color: '#f7c948', opacity: 0.85 },
          emphasis: { scale: 1.8, itemStyle: { opacity: 1, borderColor: '#fff', borderWidth: 1 } },
          data: pts.map(function (p) { return { value: p }; })
        },
        {
          name: '重点监测电梯',
          type: 'effectScatter',
          coordinateSystem: 'geo',
          symbolSize: 9,
          rippleEffect: { brushType: 'stroke', scale: 4.2, period: 3.5 },
          itemStyle: { color: '#35e0f2', shadowColor: '#35e0f2', shadowBlur: 6 },
          emphasis: { scale: 1.5, itemStyle: { shadowBlur: 14 } },
          label: {
            show: true,
            color: '#eaf6ff',
            fontSize: 11.5,
            formatter: '{b}'
          },
          labelLayout: { hideOverlap: true },
          data: cityMarks
        }
      ]
    });
  }

  /* ================= 4. 右侧：电梯状态分布柱状图 =================
     四种状态台数合计 = 电梯总数 1,286 台 */
  function initGateway() {
    mk('chartGateway', {
      grid: { left: 6, right: 10, top: 14, bottom: 2, containLabel: true },
      xAxis: {
        type: 'category',
        // 主题改造后分类为电梯状态，需要可读，恢复显示分类文字
        data: ['运行中', '停止', '故障', '检修'],
        axisLine: { lineStyle: { color: '#2a4a70' } },
        axisTick: { show: false },
        axisLabel: { show: true, color: '#cfe0f2', fontSize: 12, interval: 0 }
      },
      yAxis: {
        type: 'value',
        max: 1200,
        interval: 200,
        // 柱顶已有数值，y 轴刻度对展示无信息量：隐藏以突出四种状态台数
        axisLabel: { show: false },
        splitLine: { lineStyle: { color: 'rgba(42,74,112,.3)' } }
      },
      series: [{
        type: 'bar',
        barWidth: 26,
        data: [
          { value: 1082, itemStyle: { color: '#2ea84f' } },
          { value: 143, itemStyle: { color: '#5b7186' } },
          { value: 21, itemStyle: { color: '#e2493b' } },
          { value: 40, itemStyle: { color: '#f5c542' } }
        ],
        label: { show: true, position: 'top', color: '#dfeaf5', fontSize: 11 }
      }]
    });
  }

  /* ================= 5. 右侧：电梯分布 / 电梯类型 ================= */
  function donutOption(centerText, data) {
    return {
      series: [{
        type: 'pie',
        // 半径收至 48%：右侧 12px 标签（如"省会经济圈"）在 299px 容器内不再出界
        radius: ['30%', '48%'],
        center: ['50%', '50%'],
        itemStyle: { borderColor: '#0c2242', borderWidth: 1 },
        // overflow none：ECharts 默认对贴边外标签截断加省略号（省会经济圈→省会经…），
        // 半径 48% 后文本可完整放入 299px 容器，关闭截断
        label: { color: '#dfeaf5', fontSize: 12, overflow: 'none' },
        labelLine: { length: 6, length2: 6, lineStyle: { color: '#4a6d94' } },
        data: data
      }],
      graphic: [{
        type: 'text',
        left: 'center',
        top: 'middle',
        style: { text: centerText, fill: '#fff', fontSize: 15, fontWeight: 'bold', textAlign: 'center' }
      }]
    };
  }

  function initDonuts() {
    /* 省内口径：三大经济圈台数，合计 = 电梯总数 1,286 台，与中央山东地图一致 */
    mk('chartDistDonut', donutOption('省内分布', [
      { name: '省会经济圈', value: 562, itemStyle: { color: '#e05545' } },
      { name: '胶东经济圈', value: 452, itemStyle: { color: '#f0a35c' } },
      { name: '鲁南经济圈', value: 272, itemStyle: { color: '#5c8fc7' } }
    ]));
    /* 电梯类型台数合计 = 电梯总数 1,286 台 */
    mk('chartActiveDonut', donutOption('电梯类型', [
      { name: '客梯', value: 682, itemStyle: { color: '#e05545' } },
      { name: '扶梯', value: 286, itemStyle: { color: '#f0a35c' } },
      { name: '货梯', value: 214, itemStyle: { color: '#f2bfa0' } },
      { name: '医用梯', value: 64, itemStyle: { color: '#5c7d94' } },
      { name: '别墅梯', value: 40, itemStyle: { color: '#8fa3b5' } }
    ]));
  }

  /* ================= 6. 运行监测：运行曲线（本机） =================
     x/y/z 轴加速度与 x/y/z 轴振动，单位 m/s²，曲线具有连续性 */
  function pad3(n) {
    n = String(n);
    while (n.length < 3) n = '0' + n;
    return n;
  }
  var curveLabels = [];
  for (var ci = 0; ci < 15; ci++) curveLabels.push('20:44.' + pad3(ci * 12));

  /* 单次运行包络：起步上升 → 平稳 → 到站下降，叠加小幅噪声 */
  function rideCurve(base, peak, noise, lo, hi) {
    var arr = [];
    for (var i = 0; i < 15; i++) {
      var k = i / 14;
      var env = k < 0.28 ? k / 0.28 : (k > 0.82 ? Math.max(0, 1 - (k - 0.82) / 0.18) : 1);
      var v = base + (peak - base) * env + (Math.random() - 0.5) * noise;
      arr.push(+Math.min(hi, Math.max(lo, v)).toFixed(3));
    }
    return arr;
  }

  var curveData = [
    rideCurve(0.25, 1.32, 0.16, 0.15, 1.50),   /* x轴加速度 */
    rideCurve(0.18, 0.92, 0.14, 0.10, 1.20),   /* y轴加速度 */
    rideCurve(0.22, 1.10, 0.15, 0.12, 1.40),   /* z轴加速度 */
    rideCurve(0.08, 0.21, 0.05, 0.02, 0.28),   /* x轴振动 */
    rideCurve(0.06, 0.17, 0.04, 0.02, 0.22),   /* y轴振动 */
    rideCurve(0.10, 0.26, 0.06, 0.03, 0.30)    /* z轴振动 */
  ];

  var CURVE_COLORS = ['#e2493b', '#f5a623', '#ffd166', '#35e0f2', '#5fbf8a', '#7f9fe8'];

  function initSensorLine() {
    /* 前 3 条为加速度（左轴 0-1.6），后 3 条为振动（右轴 0-0.35）：
       量程分离后振动曲线铺满全高，不再贴底缠绕，肉眼可分辨 */
    var series = ['x轴加速度', 'y轴加速度', 'z轴加速度', 'x轴振动', 'y轴振动', 'z轴振动'].map(function (name, i) {
      return {
        name: name,
        type: 'line',
        smooth: 0.3,
        symbol: 'circle',
        symbolSize: 4,
        yAxisIndex: i < 3 ? 0 : 1,
        data: curveData[i],
        lineStyle: { color: CURVE_COLORS[i], width: 1.5 },
        itemStyle: { color: CURVE_COLORS[i] }
      };
    });
    mk('chartSensorLine', {
      grid: { left: 4, right: 12, top: 26, bottom: 2, containLabel: true },
      legend: {
        top: 0,
        left: 'center',
        itemWidth: 12,
        itemHeight: 8,
        textStyle: { color: '#cfe0f2', fontSize: 12 },
        data: ['x轴加速度', 'y轴加速度', 'z轴加速度', 'x轴振动', 'y轴振动', 'z轴振动']
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: curveLabels,
        axisLine: { lineStyle: { color: '#2a4a70' } },
        axisTick: { show: false },
        axisLabel: { color: '#cfe0f2', fontSize: 11, interval: 1 }
      },
      yAxis: [
        {
          type: 'value',
          max: 1.6,
          interval: 0.4,
          name: '加速度 m/s²',
          nameTextStyle: { color: AXIS_TXT, fontSize: 10 },
          axisLabel: {
            color: AXIS_TXT, fontSize: 11,
            formatter: function (v) { return v.toFixed(1); }
          },
          splitLine: { lineStyle: { color: 'rgba(42,74,112,.45)' } }
        },
        {
          type: 'value',
          min: 0,
          max: 0.35,
          interval: 0.1,
          name: '振动 m/s²',
          nameTextStyle: { color: AXIS_TXT, fontSize: 10 },
          axisLabel: {
            color: AXIS_TXT, fontSize: 11,
            formatter: function (v) { return v.toFixed(1); }
          },
          splitLine: { show: false }
        }
      ],
      series: series
    });
  }

  /* ================= 7. 运行监测：报警处理状态 =================
     已处理 + 待处理 = 报警总数，与右侧报警统计一致（simulator 报警事件时同步刷新）。
     标签带数量与占比；startAngle 把占比极小的"待处理"转到左下方，
     远离面板标题分隔线，半径收至 50% 给上下标签留出空间 */
  function initSensorPie() {
    mk('chartSensorPie', {
      series: [{
        type: 'pie',
        radius: '50%',
        center: ['50%', '50%'],
        startAngle: 220,
        avoidLabelOverlap: true,
        itemStyle: { borderColor: '#0c2242', borderWidth: 1 },
        label: {
          color: '#dfeaf5',
          fontSize: 11,
          formatter: function (p) {
            return p.name + ': ' + p.value.toLocaleString('en-US') + '（' + p.percent.toFixed(1) + '%）';
          }
        },
        labelLine: { length: 8, length2: 8, lineStyle: { color: '#4a6d94' } },
        data: [
          { name: '已处理', value: 1183, itemStyle: { color: '#2ea84f' } },
          { name: '待处理', value: 64, itemStyle: { color: '#e2493b' } }
        ]
      }]
    });
  }

  /* ================= 8. 实时监测：速度仪表盘（本机） =================
     量程 0-6 m/s，超标区（>5m/s）标红，与甲方可视习惯一致。
     表盘上移收窄（radius 84% / center 45%）：刻度圈整体退到面板上部，
     底部条带留给 HTML 说明文字（当前速度/运行轨迹/故障状态），不再压到刻度。
     面板经 transform 等比缩放，百分比布局在不同窗口尺寸下重叠关系不变 */
  function initGauge() {
    mk('chartGauge', {
      series: [{
        type: 'gauge',
        startAngle: 210,
        endAngle: -30,
        min: 0,
        max: 6,
        radius: '84%',
        center: ['50%', '45%'],
        splitNumber: 6,
        axisLine: {
          lineStyle: {
            width: 15,
            color: [
              [0.83, '#2eb04a'],
              [1, '#e2493b']
            ]
          }
        },
        pointer: {
          icon: 'triangle',
          width: 10,
          length: '62%',
          offsetCenter: [0, '-8%'],
          itemStyle: { color: '#ff8a3c' }
        },
        anchor: { show: true, size: 12, itemStyle: { color: '#ff8a3c' } },
        axisTick: { distance: -20, length: 5, lineStyle: { color: '#cfe0f2', width: 1 } },
        splitLine: { distance: -24, length: 9, lineStyle: { color: '#cfe0f2', width: 2 } },
        axisLabel: {
          distance: -32,
          color: '#9db8cf',
          fontSize: 9,
          formatter: function (v) { return v % 1 === 0 ? v : ''; }
        },
        detail: { show: false },
        title: { show: false },
        data: [{ value: 1.476 }]
      }]
    });
  }

  /* ================= 启动 ================= */
  var started = false;
  function initAll() {
    if (started) return;
    started = true;
    initRegionPie();
    initProjectBars();
    initMap();
    initGateway();
    initDonuts();
    initSensorLine();
    initSensorPie();
    initGauge();
  }
  /* 等数码管字体加载完成再绘图（canvas 内也用该字体） */
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(initAll);
    setTimeout(initAll, 2000); /* 兜底 */
  } else {
    window.addEventListener('load', initAll);
  }
  window.NLE_DASH = { charts: charts, curveData: curveData };
})();
