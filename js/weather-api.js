/* ==========================================================
 * 全国 / 34 省区市实时气象与空气质量数据引擎
 * - 气象实况与 24h 逐时预报：https://api.open-meteo.com/v1/forecast（免费免 Key）
 * - 空气质量与 6 项污染物：https://air-quality-api.open-meteo.com/v1/air-quality（免费免 Key）
 * - 省级地市/区县边界：优先本地缓存与同源代理 /api/geo/<adcode>（自动缓存至 vendor/provinces/）
 * - 断网/超时自动降级为按经纬度、海拔与月份合成的连贯气候模拟数据
 * ========================================================== */
(function () {
  'use strict';

  var FORECAST_API = 'https://api.open-meteo.com/v1/forecast';
  var AQI_API = 'https://air-quality-api.open-meteo.com/v1/air-quality';
  var CACHE_TTL = 10 * 60 * 1000;
  var REQ_TIMEOUT = 9000;

  /* 全国 34 省级行政区代表城市（adcode & geoName 严格对应 vendor/china.js） */
  var CHINA_STATIONS = [
    { adcode: '110000', geoName: '北京市', name: '北京', prov: '北京', region: '华北东北', lat: 39.90, lng: 116.41, alt: 43, coastal: false },
    { adcode: '120000', geoName: '天津市', name: '天津', prov: '天津', region: '华北东北', lat: 39.13, lng: 117.19, alt: 5, coastal: true },
    { adcode: '130000', geoName: '河北省', name: '石家庄', prov: '河北', region: '华北东北', lat: 38.05, lng: 114.50, alt: 81, coastal: false },
    { adcode: '140000', geoName: '山西省', name: '太原', prov: '山西', region: '华北东北', lat: 37.86, lng: 112.55, alt: 778, coastal: false },
    { adcode: '150000', geoName: '内蒙古自治区', name: '呼和浩特', prov: '内蒙古', region: '华北东北', lat: 40.82, lng: 111.67, alt: 1063, coastal: false },
    { adcode: '210000', geoName: '辽宁省', name: '沈阳', prov: '辽宁', region: '华北东北', lat: 41.80, lng: 123.43, alt: 49, coastal: false },
    { adcode: '220000', geoName: '吉林省', name: '长春', prov: '吉林', region: '华北东北', lat: 43.89, lng: 125.32, alt: 237, coastal: false },
    { adcode: '230000', geoName: '黑龙江省', name: '哈尔滨', prov: '黑龙江', region: '华北东北', lat: 45.76, lng: 126.64, alt: 142, coastal: false },
    { adcode: '310000', geoName: '上海市', name: '上海', prov: '上海', region: '华东地区', lat: 31.23, lng: 121.47, alt: 4, coastal: true },
    { adcode: '320000', geoName: '江苏省', name: '南京', prov: '江苏', region: '华东地区', lat: 32.04, lng: 118.77, alt: 20, coastal: false },
    { adcode: '330000', geoName: '浙江省', name: '杭州', prov: '浙江', region: '华东地区', lat: 30.29, lng: 120.15, alt: 19, coastal: false },
    { adcode: '340000', geoName: '安徽省', name: '合肥', prov: '安徽', region: '华东地区', lat: 31.86, lng: 117.28, alt: 37, coastal: false },
    { adcode: '350000', geoName: '福建省', name: '福州', prov: '福建', region: '华东地区', lat: 26.08, lng: 119.31, alt: 15, coastal: true },
    { adcode: '360000', geoName: '江西省', name: '南昌', prov: '江西', region: '华东地区', lat: 28.68, lng: 115.89, alt: 28, coastal: false },
    { adcode: '370000', geoName: '山东省', name: '济南', prov: '山东', region: '华东地区', lat: 36.68, lng: 117.00, alt: 58, coastal: false },
    { adcode: '710000', geoName: '台湾省', name: '台北', prov: '台湾', region: '华东地区', lat: 25.04, lng: 121.51, alt: 10, coastal: true },
    { adcode: '410000', geoName: '河南省', name: '郑州', prov: '河南', region: '华中地区', lat: 34.76, lng: 113.67, alt: 110, coastal: false },
    { adcode: '420000', geoName: '湖北省', name: '武汉', prov: '湖北', region: '华中地区', lat: 30.58, lng: 114.30, alt: 23, coastal: false },
    { adcode: '430000', geoName: '湖南省', name: '长沙', prov: '湖南', region: '华中地区', lat: 28.19, lng: 112.98, alt: 63, coastal: false },
    { adcode: '440000', geoName: '广东省', name: '广州', prov: '广东', region: '华南地区', lat: 23.13, lng: 113.28, alt: 18, coastal: true },
    { adcode: '450000', geoName: '广西壮族自治区', name: '南宁', prov: '广西', region: '华南地区', lat: 22.82, lng: 108.32, alt: 79, coastal: false },
    { adcode: '460000', geoName: '海南省', name: '海口', prov: '海南', region: '华南地区', lat: 20.03, lng: 110.33, alt: 14, coastal: true },
    { adcode: '810000', geoName: '香港特别行政区', name: '香港', prov: '香港', region: '华南地区', lat: 22.32, lng: 114.17, alt: 32, coastal: true },
    { adcode: '820000', geoName: '澳门特别行政区', name: '澳门', prov: '澳门', region: '华南地区', lat: 22.20, lng: 113.55, alt: 20, coastal: true },
    { adcode: '500000', geoName: '重庆市', name: '重庆', prov: '重庆', region: '西部地区', lat: 29.56, lng: 106.55, alt: 259, coastal: false },
    { adcode: '510000', geoName: '四川省', name: '成都', prov: '四川', region: '西部地区', lat: 30.66, lng: 104.07, alt: 506, coastal: false },
    { adcode: '520000', geoName: '贵州省', name: '贵阳', prov: '贵州', region: '西部地区', lat: 26.58, lng: 106.71, alt: 1071, coastal: false },
    { adcode: '530000', geoName: '云南省', name: '昆明', prov: '云南', region: '西部地区', lat: 25.04, lng: 102.71, alt: 1891, coastal: false },
    { adcode: '540000', geoName: '西藏自治区', name: '拉萨', prov: '西藏', region: '西部地区', lat: 29.66, lng: 91.13, alt: 3650, coastal: false },
    { adcode: '610000', geoName: '陕西省', name: '西安', prov: '陕西', region: '西部地区', lat: 34.26, lng: 108.95, alt: 405, coastal: false },
    { adcode: '620000', geoName: '甘肃省', name: '兰州', prov: '甘肃', region: '西部地区', lat: 36.06, lng: 103.82, alt: 1517, coastal: false },
    { adcode: '630000', geoName: '青海省', name: '西宁', prov: '青海', region: '西部地区', lat: 36.62, lng: 101.78, alt: 2275, coastal: false },
    { adcode: '640000', geoName: '宁夏回族自治区', name: '银川', prov: '宁夏', region: '西部地区', lat: 38.47, lng: 106.28, alt: 1111, coastal: false },
    { adcode: '650000', geoName: '新疆维吾尔自治区', name: '乌鲁木齐', prov: '新疆', region: '西部地区', lat: 43.79, lng: 87.62, alt: 918, coastal: false }
  ];

  /* 同步 vendor/china.js 的精准坐标与 adcode */
  (function hydrateChina() {
    var byName = {};
    ((window.CHINA_GEO && window.CHINA_GEO.features) || []).forEach(function (f) {
      var p = f.properties || {};
      if (p.name) byName[p.name] = p;
    });
    CHINA_STATIONS.forEach(function (st) {
      var p = byName[st.geoName];
      if (p && p.adcode) st.adcode = String(p.adcode);
      st.geoPos = (p && (p.center || p.centroid)) || [st.lng, st.lat];
    });
  })();

  function findProvinceByGeo(geoName) {
    for (var i = 0; i < CHINA_STATIONS.length; i++) {
      if (CHINA_STATIONS[i].geoName === geoName || CHINA_STATIONS[i].adcode === geoName) return CHINA_STATIONS[i];
    }
    return null;
  }

  /* 常见英文/拼音省名到 adcode 的兼容映射（防止备用 IP 源返回英文省名） */
  var PROV_EN_MAP = {
    beijing: '110000', tianjin: '120000', hebei: '130000', shanxi: '140000',
    'inner mongolia': '150000', neimenggu: '150000', liaoning: '210000', jilin: '220000',
    heilongjiang: '230000', shanghai: '310000', jiangsu: '320000', zhejiang: '330000',
    anhui: '340000', fujian: '350000', jiangxi: '360000', shandong: '370000',
    henan: '410000', hubei: '420000', hunan: '430000', guangdong: '440000',
    guangxi: '450000', hainan: '460000', chongqing: '500000', sichuan: '510000',
    guizhou: '520000', yunnan: '530000', tibet: '540000', xizang: '540000',
    shaanxi: '610000', gansu: '620000', qinghai: '630000', ningxia: '640000',
    xinjiang: '650000', taiwan: '710000', 'hong kong': '810000', macau: '820000', macao: '820000'
  };

  function findProvinceByLocation(loc) {
    if (!loc) return null;
    if (loc.adcode) {
      var byCode = findProvinceByGeo(String(loc.adcode));
      if (byCode) return byCode;
    }
    var rawProv = String(loc.province || '').trim();
    if (rawProv) {
      var low = rawProv.toLowerCase();
      if (PROV_EN_MAP[low]) return findProvinceByGeo(PROV_EN_MAP[low]);
      for (var i = 0; i < CHINA_STATIONS.length; i++) {
        var st = CHINA_STATIONS[i];
        if (rawProv === st.geoName || rawProv === st.prov
          || rawProv.indexOf(st.prov) >= 0 || st.geoName.indexOf(rawProv) >= 0) {
          return st;
        }
      }
    }
    if (typeof loc.lat === 'number' && typeof loc.lng === 'number'
      && loc.lat >= 17.5 && loc.lat <= 54.5 && loc.lng >= 73 && loc.lng <= 136) {
      var best = null, bestD = 1e9;
      for (var j = 0; j < CHINA_STATIONS.length; j++) {
        var s = CHINA_STATIONS[j];
        var d = Math.hypot((s.lat - loc.lat), (s.lng - loc.lng) * 0.82);
        if (d < bestD) { bestD = d; best = s; }
      }
      if (best && bestD <= 12) return best;
    }
    return null;
  }

  function findStationByLocation(stations, loc) {
    if (!stations || !stations.length || !loc) return null;
    var candidates = [];
    if (loc.district) candidates.push(String(loc.district).trim());
    if (loc.city) candidates.push(String(loc.city).trim());
    for (var c = 0; c < candidates.length; c++) {
      var raw = candidates[c];
      if (!raw) continue;
      var shortNm = shortenAreaName(raw);
      for (var i = 0; i < stations.length; i++) {
        var st = stations[i];
        if (st.geoName === raw || st.name === raw || (shortNm && st.name === shortNm)
          || raw.indexOf(st.name) >= 0 || st.geoName.indexOf(shortNm || raw) >= 0) {
          return st;
        }
      }
    }
    if (typeof loc.lat === 'number' && typeof loc.lng === 'number') {
      var best = null, bestD = 1e9;
      for (var j = 0; j < stations.length; j++) {
        var s = stations[j];
        var d = Math.hypot((s.lat - loc.lat), (s.lng - loc.lng) * 0.82);
        if (d < bestD) { bestD = d; best = s; }
      }
      if (best) return best;
    }
    return null;
  }

  function getBrowserCoords() {
    return new Promise(function (resolve) {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        resolve(null);
        return;
      }
      var settled = false;
      var done = function (val) {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      var timer = setTimeout(function () { done(null); }, 4500);
      try {
        navigator.geolocation.getCurrentPosition(
          function (pos) {
            clearTimeout(timer);
            var lat = pos && pos.coords && pos.coords.latitude;
            var lng = pos && pos.coords && pos.coords.longitude;
            if (typeof lat === 'number' && typeof lng === 'number') {
              done({ ok: true, lat: +lat.toFixed(4), lng: +lng.toFixed(4), source: 'gps' });
            } else {
              done(null);
            }
          },
          function () { clearTimeout(timer); done(null); },
          { enableHighAccuracy: false, timeout: 4000, maximumAge: 300000 }
        );
      } catch (e) {
        clearTimeout(timer);
        done(null);
      }
    });
  }

  function fetchIpLocation(force) {
    var isHttp = window.location && (window.location.protocol === 'http:' || window.location.protocol === 'https:');
    var url = isHttp ? ('/api/locate' + (force ? '?force=1' : '')) : 'https://ipwho.is/?lang=zh-CN';
    return fetchJson(url)
      .then(function (data) {
        if (!data) return null;
        if (isHttp) return data.ok ? data : null;
        var cc = String(data.country_code || '').toUpperCase();
        if (!data.success || ['CN', 'HK', 'MO', 'TW'].indexOf(cc) < 0) return null;
        return {
          ok: true,
          adcode: '',
          province: data.region || '',
          city: data.city || '',
          district: '',
          lat: data.latitude,
          lng: data.longitude,
          source: 'ip'
        };
      })
      .catch(function () { return null; });
  }

  function detectUserLocation(opts) {
    opts = opts || {};
    var preferBrowser = !!opts.preferBrowser;
    var force = !!opts.force;

    function mergeAndResolve(gps, ip) {
      var merged = null;
      if (gps && ip) {
        merged = {
          ok: true,
          adcode: ip.adcode || '',
          province: ip.province || '',
          city: ip.city || '',
          district: ip.district || '',
          lat: gps.lat,
          lng: gps.lng,
          source: 'gps'
        };
      } else {
        merged = gps || ip || null;
      }
      if (!merged) return null;
      var prov = findProvinceByLocation(merged);
      if (!prov) return null;
      merged.provStation = prov;
      return merged;
    }

    if (preferBrowser) {
      return Promise.all([getBrowserCoords(), fetchIpLocation(force)]).then(function (pair) {
        return mergeAndResolve(pair[0], pair[1]);
      });
    }

    /* 页面首次进入：静默 IP 定位零弹窗；若用户之前已授过定位权限则自动融合浏览器高精度坐标 */
    var permCheck = (typeof navigator !== 'undefined' && navigator.permissions && navigator.permissions.query)
      ? navigator.permissions.query({ name: 'geolocation' })
        .then(function (st) { return st && st.state === 'granted'; })
        .catch(function () { return false; })
      : Promise.resolve(false);

    return permCheck.then(function (granted) {
      var gpsP = granted ? getBrowserCoords() : Promise.resolve(null);
      return Promise.all([gpsP, fetchIpLocation(force)]).then(function (pair) {
        return mergeAndResolve(pair[0], pair[1]);
      });
    });
  }

  /* ---------------- 省级 GeoJSON 动态加载 + 自动提取省内全地市/区县站点 ---------------- */
  var geoCache = {};

  var ETHNIC_RE = /(?:(?:蒙古|维吾尔|布依|朝鲜|土家|哈尼|哈萨克|傈僳|高山|拉祜|东乡|纳西|景颇|柯尔克孜|达斡尔|仫佬|布朗|撒拉|毛南|仡佬|锡伯|阿昌|普米|塔吉克|乌孜别克|俄罗斯|鄂温克|德昂|保安|裕固|塔塔尔|独龙|鄂伦春|赫哲|门巴|珞巴|基诺)族?|(?:汉|满|回|藏|苗|彝|壮|侗|瑶|白|傣|黎|佤|畲|水|土|羌|怒|京)族)/;
  var AUTONOMOUS_RE = new RegExp('(?:' + ETHNIC_RE.source + ')+自治(?:州|县|旗)$');

  function shortenAreaName(raw) {
    if (!raw) return '';
    var s = String(raw).trim();
    var stripped = s.replace(AUTONOMOUS_RE, '');
    if (stripped.length >= 2) s = stripped;
    else s = s.replace(/自治(?:州|县|旗)$/, '');
    s = s
      .replace(/(地区|林区|特别行政区|新区|矿区)$/g, '')
      .replace(/(市|盟)$/g, '');
    if (s.length > 2 && /(区|县|旗)$/.test(s)) s = s.slice(0, -1);
    return s.length >= 2 ? s : raw.replace(/(市|省)$/, '');
  }

  function prepareProvinceGeo(adcode, geoJson) {
    if (!geoJson || !Array.isArray(geoJson.features)) return geoJson;
    var feats = geoJson.features.filter(function (f) {
      var p = (f && f.properties) || {};
      if (!p.name || p.adchar === 'JD') return false;
      /* 海南省主图聚焦海南本岛 18 市县，过滤跨度超 15° 纬度的三沙远海岛礁，避免本岛被压成一团 */
      if (String(adcode) === '460000') {
        if (String(p.adcode) === '460300' || p.name.indexOf('三沙') === 0) return false;
        var pos = p.center || p.centroid || bboxCenter(f.geometry);
        if (pos && pos[1] < 17.8) return false;
      }
      return true;
    });
    return feats.length ? { type: 'FeatureCollection', features: feats } : geoJson;
  }

  function bboxCenter(geom) {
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
    if (geom && geom.coordinates) walk(geom.coordinates);
    if (minX > maxX) return null;
    return [(minX + maxX) / 2, (minY + maxY) / 2];
  }

  function stationsFromProvinceGeo(geoJson, provSt) {
    var feats = (geoJson && geoJson.features) || [];
    var out = [];
    var sumLat = 0, sumLng = 0;
    feats.forEach(function (f) {
      var p = f.properties || {};
      if (!p.name || p.adchar === 'JD') return;
      var apiPos = p.center || p.centroid || bboxCenter(f.geometry);
      var labelAnchor = p.centroid || bboxCenter(f.geometry) || p.center;
      if (!apiPos || !labelAnchor) return;
      sumLng += apiPos[0];
      sumLat += apiPos[1];
      out.push({
        geoName: p.name,
        name: shortenAreaName(p.name),
        prov: provSt.prov,
        region: '',
        lat: +apiPos[1].toFixed(3),
        lng: +apiPos[0].toFixed(3),
        geoPos: labelAnchor,
        alt: provSt.alt || 80,
        coastal: provSt.coastal
      });
    });
    if (!out.length) {
      out.push({
        geoName: provSt.geoName, name: provSt.name, prov: provSt.prov,
        region: provSt.prov + '全域', lat: provSt.lat, lng: provSt.lng,
        geoPos: provSt.geoPos, alt: provSt.alt, coastal: provSt.coastal
      });
    } else {
      var avgLat = sumLat / out.length;
      var avgLng = sumLng / out.length;
      out.forEach(function (st) {
        if (st.lat >= avgLat && st.lng >= avgLng) st.region = provSt.prov + '东北';
        else if (st.lat >= avgLat) st.region = provSt.prov + '西北';
        else if (st.lng >= avgLng) st.region = provSt.prov + '东南';
        else st.region = provSt.prov + '西南';
      });
    }
    return out;
  }

  function extractSingleProvinceFallback(provSt) {
    var feats = ((window.CHINA_GEO && window.CHINA_GEO.features) || []).filter(function (f) {
      return f.properties && f.properties.name === provSt.geoName;
    });
    return { type: 'FeatureCollection', features: feats };
  }

  function loadProvinceGeo(provSt) {
    var adcode = provSt.adcode;
    if (geoCache[adcode]) return Promise.resolve(geoCache[adcode]);
    var mapName = 'prov_' + adcode;

    /* 山东直接走本地离线 vendor/shandong.js，零延迟 */
    if (adcode === '370000' && window.SHANDONG_GEO) {
      var sdData = {
        mapName: mapName,
        geoJson: window.SHANDONG_GEO,
        stations: stationsFromProvinceGeo(window.SHANDONG_GEO, provSt),
        subLevel: true
      };
      geoCache[adcode] = sdData;
      return Promise.resolve(sdData);
    }

    /* 优先走 server.py 同源代理（自动磁盘缓存，无 CORS 问题），失败再尝试直连 DataV，最后离线兜底 */
    var proxyUrl = '/api/geo/' + adcode;
    var directUrl = 'https://geo.datav.aliyun.com/areas_v3/bound/' + adcode + (adcode === '710000' ? '.json' : '_full.json');

    var loadPromise = (window.location.protocol === 'http:' || window.location.protocol === 'https:')
      ? fetchJson(proxyUrl).catch(function () { return fetchJson(directUrl); })
      : fetchJson(directUrl);

    return loadPromise
      .then(function (gj) {
        if (!gj || !Array.isArray(gj.features) || !gj.features.length) throw new Error('empty geojson');
        var cleanGeo = prepareProvinceGeo(adcode, gj);
        var res = {
          mapName: mapName,
          geoJson: cleanGeo,
          stations: stationsFromProvinceGeo(cleanGeo, provSt),
          subLevel: cleanGeo.features.length > 1
        };
        geoCache[adcode] = res;
        return res;
      })
      .catch(function () {
        var fbGeo = extractSingleProvinceFallback(provSt);
        var res = {
          mapName: mapName + '_fb',
          geoJson: fbGeo,
          stations: stationsFromProvinceGeo(fbGeo, provSt),
          subLevel: false
        };
        geoCache[adcode] = res;
        return res;
      });
  }

  /* ---------------- 气象编码 / 风力 / 国标 AQI 换算 ---------------- */
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  var IAQI_LEVELS = [0, 50, 100, 150, 200, 300, 400, 500];
  var BP = {
    pm25: [0, 35, 75, 115, 150, 250, 350, 500],
    pm10: [0, 50, 150, 250, 350, 420, 500, 600],
    o3:   [0, 160, 200, 300, 400, 800, 1000, 1200],
    no2:  [0, 100, 200, 700, 1200, 2340, 3090, 3840],
    so2:  [0, 150, 500, 650, 800, 1600, 2100, 2620],
    co:   [0, 5, 10, 35, 60, 90, 120, 150]
  };
  function iaqi(val, bps) {
    if (val == null || isNaN(val) || val <= 0) return 0;
    for (var i = 1; i < bps.length; i++) {
      if (val <= bps[i]) {
        return Math.round(((IAQI_LEVELS[i] - IAQI_LEVELS[i - 1]) / (bps[i] - bps[i - 1])) * (val - bps[i - 1]) + IAQI_LEVELS[i - 1]);
      }
    }
    return 500;
  }

  function aqiMeta(aqi) {
    if (aqi <= 50)  return { tier: 'good',   label: '优',       short: '优',   color: '#34d399' };
    if (aqi <= 100) return { tier: 'mod',    label: '良',       short: '良',   color: '#eab308' };
    if (aqi <= 150) return { tier: 'light',  label: '轻度污染', short: '轻度', color: '#f97316' };
    if (aqi <= 200) return { tier: 'mid',    label: '中度污染', short: '中度', color: '#ef4444' };
    if (aqi <= 300) return { tier: 'heavy',  label: '重度污染', short: '重度', color: '#a855f7' };
    return { tier: 'severe', label: '严重污染', short: '严重', color: '#be123c' };
  }

  function calcChinaAqi(p) {
    var list = [
      ['PM2.5', iaqi(p.pm25, BP.pm25)],
      ['PM10',  iaqi(p.pm10, BP.pm10)],
      ['O₃',    iaqi(p.o3, BP.o3)],
      ['NO₂',   iaqi(p.no2, BP.no2)],
      ['SO₂',   iaqi(p.so2, BP.so2)],
      ['CO',    iaqi(p.co, BP.co)]
    ];
    var maxV = 0, pri = '无';
    for (var i = 0; i < list.length; i++) {
      if (list[i][1] > maxV) { maxV = list[i][1]; pri = list[i][0]; }
    }
    var aqi = maxV || Math.round(p.usAqi || 28);
    var m = aqiMeta(aqi);
    return {
      aqi: aqi, tier: m.tier, label: m.label, short: m.short, color: m.color,
      primary: aqi <= 50 ? '无' : pri
    };
  }

  function decodeWmo(code) {
    var c = Number(code);
    if (c === 0) return { text: '晴朗', cat: '晴朗', icon: 'sun' };
    if (c === 1) return { text: '大部晴朗', cat: '晴朗', icon: 'sun' };
    if (c === 2) return { text: '多云', cat: '多云阴', icon: 'partly' };
    if (c === 3) return { text: '阴天', cat: '多云阴', icon: 'cloud' };
    if (c === 45 || c === 48) return { text: '雾/霾', cat: '雾霾', icon: 'fog' };
    if (c >= 51 && c <= 57) return { text: '毛毛雨', cat: '雨雪', icon: 'rain' };
    if (c >= 61 && c <= 67) return { text: c >= 65 ? '大雨' : (c >= 63 ? '中雨' : '小雨'), cat: '雨雪', icon: 'rain' };
    if (c >= 71 && c <= 77) return { text: c >= 75 ? '大雪' : (c >= 73 ? '中雪' : '小雪'), cat: '雨雪', icon: 'snow' };
    if (c >= 80 && c <= 82) return { text: '阵雨', cat: '雨雪', icon: 'rain' };
    if (c === 85 || c === 86) return { text: '阵雪', cat: '雨雪', icon: 'snow' };
    if (c >= 95) return { text: '雷阵雨', cat: '雨雪', icon: 'storm' };
    return { text: '多云', cat: '多云阴', icon: 'partly' };
  }

  function windDirName(deg) {
    if (deg == null || isNaN(deg)) return '微风';
    var dirs = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
    return dirs[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  }

  function beaufort(ms) {
    var v = Number(ms) || 0;
    var cuts = [0.3, 1.6, 3.4, 5.5, 8.0, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];
    var names = ['无风', '软风', '轻风', '微风', '和风', '清风', '强风', '疾风', '大风', '烈风', '狂风', '暴风', '飓风'];
    var lv = 0;
    while (lv < cuts.length && v >= cuts[lv]) lv++;
    return { level: lv, text: lv + '级 · ' + names[lv], short: lv + '级' };
  }

  function decodeHourlyWmo(code, isDay) {
    var c = Number(code);
    var night = isDay === 0 || isDay === false;
    var base = decodeWmo(c);
    var icon = base.icon;
    var text = base.text;
    var shortTxt = base.text;
    if (c === 0 || c === 1) {
      if (night) { icon = 'moon'; text = '晴夜'; shortTxt = '晴夜'; }
      else { shortTxt = '晴'; }
    } else if (c === 2) {
      if (night) icon = 'partlyNight';
      shortTxt = '多云';
    } else if (c === 3) {
      shortTxt = '阴';
    } else if (c === 45 || c === 48) {
      shortTxt = '雾霾';
    } else if (c >= 95) {
      shortTxt = '雷雨';
    }
    return { text: text, short: shortTxt, cat: base.cat, icon: icon };
  }

  function weatherSvg(icon) {
    var svgs = {
      sun: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="9.5" fill="rgba(251,191,36,.28)" stroke="#fbbf24" stroke-width="2.4"/><path d="M24 6v5M24 37v5M6 24h5M37 24h5M11.3 11.3l3.6 3.6M33.1 33.1l3.6 3.6M36.7 11.3l-3.6 3.6M14.9 33.1l-3.6 3.6" stroke="#fbbf24" stroke-width="2.4" stroke-linecap="round"/></svg>',
      moon: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><path d="M31.5 29.8A13.5 13.5 0 0 1 18.2 11a13.5 13.5 0 1 0 18.8 18.2 13.4 13.4 0 0 1-5.5.6Z" fill="rgba(253,230,138,.26)" stroke="#fde68a" stroke-width="2.3" stroke-linejoin="round"/><circle cx="34" cy="13" r="1.8" fill="#fde68a"/><circle cx="38" cy="20" r="1.3" fill="#bae6fd"/></svg>',
      partly: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><circle cx="19" cy="18" r="7" fill="rgba(251,191,36,.26)" stroke="#fbbf24" stroke-width="2.2"/><path d="M19 7v3M8 18h3M11.2 10.2l2.2 2.2M26.8 10.2l-2.2 2.2" stroke="#fbbf24" stroke-width="2.1" stroke-linecap="round"/><path d="M16 35h18a7 7 0 0 0 1.2-13.9A9 9 0 0 0 18 20a6.5 6.5 0 0 0-2 15z" fill="rgba(56,189,248,.2)" stroke="#7dd3fc" stroke-width="2.3" stroke-linejoin="round"/></svg>',
      partlyNight: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><path d="M22.5 19.5A8 8 0 0 1 15 10a8 8 0 1 0 10.6 9.8 7.8 7.8 0 0 1-3.1-.3Z" fill="rgba(253,230,138,.24)" stroke="#fde68a" stroke-width="2" stroke-linejoin="round"/><path d="M16 36h18a7 7 0 0 0 1.2-13.9A9 9 0 0 0 18 21a6.5 6.5 0 0 0-2 15z" fill="rgba(148,163,184,.24)" stroke="#cbd5e1" stroke-width="2.2" stroke-linejoin="round"/></svg>',
      cloud: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><path d="M13 35h22a8 8 0 0 0 1.4-15.9A10.5 10.5 0 0 0 16 17.5a7.5 7.5 0 0 0-3 17.5z" fill="rgba(148,163,184,.24)" stroke="#cbd5e1" stroke-width="2.4" stroke-linejoin="round"/></svg>',
      fog: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><path d="M13 24h22a6.5 6.5 0 0 0 .8-12.9A8.5 8.5 0 0 0 18 10a6 6 0 0 0-5 14z" fill="rgba(148,163,184,.22)" stroke="#cbd5e1" stroke-width="2.2"/><path d="M9 30h30M12 36h24M15 41h18" stroke="#94a3b8" stroke-width="2.4" stroke-linecap="round"/></svg>',
      rain: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><path d="M13 28h22a7 7 0 0 0 1-13.9A9 9 0 0 0 17.5 12.5a6.5 6.5 0 0 0-4.5 15.5z" fill="rgba(56,189,248,.22)" stroke="#7dd3fc" stroke-width="2.3"/><path d="M17 33l-2.5 7M24.5 33l-2.5 7M32 33l-2.5 7" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/></svg>',
      snow: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><path d="M13 27h22a7 7 0 0 0 1-13.9A9 9 0 0 0 17.5 11.5a6.5 6.5 0 0 0-4.5 15.5z" fill="rgba(224,242,254,.22)" stroke="#bae6fd" stroke-width="2.3"/><circle cx="17" cy="34" r="2.3" fill="#e0f2fe"/><circle cx="24" cy="38" r="2.3" fill="#e0f2fe"/><circle cx="31" cy="34" r="2.3" fill="#e0f2fe"/></svg>',
      storm: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none"><path d="M13 27h22a7 7 0 0 0 1-13.9A9 9 0 0 0 17.5 11.5a6.5 6.5 0 0 0-4.5 15.5z" fill="rgba(251,191,36,.18)" stroke="#93c5fd" stroke-width="2.3"/><path d="M25 28l-5 8h5l-3 7 9-10h-5l3-5z" fill="#fbbf24"/></svg>'
    };
    return svgs[icon] || svgs.partly;
  }

  /* 清晰易读的气象热力色阶（冷深蓝 → 冰青 → 翡翠绿 → 暖金 → 珊瑚橙） */
  function tempColor(t) {
    if (t <= -10) return '#3b82f6';
    if (t <= 0)   return '#38bdf8';
    if (t <= 10)  return '#2dd4bf';
    if (t <= 20)  return '#a3e635';
    if (t <= 28)  return '#f59e0b';
    return '#ef4444';
  }

  function windColor(ms) {
    if (ms < 3.4)  return '#34d399';
    if (ms < 8.0)  return '#38bdf8';
    if (ms < 13.9) return '#f59e0b';
    return '#ef4444';
  }

  function calcComfort(cur, detail) {
    var t = cur.temp, aqi = cur.aqi, wind = cur.wind, hum = cur.humidity;
    var rainSum = 0, rainMaxProb = 0;
    if (detail && detail.precips) {
      for (var i = 0; i < detail.precips.length; i++) rainSum += detail.precips[i] || 0;
    }
    if (detail && detail.precipProbs) {
      for (var j = 0; j < detail.precipProbs.length; j++) {
        if ((detail.precipProbs[j] || 0) > rainMaxProb) rainMaxProb = detail.precipProbs[j];
      }
    }
    var score = 96;
    if (t < 15) score -= Math.min(34, (15 - t) * 1.35);
    if (t > 26) score -= Math.min(34, (t - 26) * 2.4);
    if (aqi > 50) score -= Math.min(32, (aqi - 50) * 0.24);
    if (wind > 6) score -= Math.min(18, (wind - 6) * 2.1);
    if (rainSum > 0.5) score -= Math.min(18, rainSum * 2.2);
    if (hum < 25 || hum > 85) score -= 5;
    score = Math.round(clamp(score, 26, 98));

    var grade = score >= 82 ? '适宜' : (score >= 66 ? '舒适' : (score >= 50 ? '注意' : '谨慎'));
    var cls = score >= 75 ? 'ok' : (score >= 55 ? 'mid' : 'bad');
    var tip;
    if (aqi > 150) tip = '空气污染偏重，建议减少户外剧烈活动并做好呼吸防护';
    else if (rainSum >= 2.0 || rainMaxProb >= 60) tip = '未来 24h 有明显降水过程，外出请携带雨具';
    else if (wind >= 10.8) tip = '实况风力强劲，外出注意防风并远离高空坠物';
    else if (t <= 0 && aqi > 100) tip = cur.weatherText + '偏冷且空气' + cur.aqiLabel + '，注意防寒保暖与防护';
    else if (t <= 0) tip = cur.weatherText + '偏冷，气温跌破冰点，外出注意添衣防寒';
    else if (t >= 31) tip = '气温偏高，午后紫外线强，注意防暑降温补水';
    else if (aqi > 100) tip = '空气' + cur.aqiLabel + '，敏感人群减少长时间室外停留';
    else tip = '天气' + cur.weatherText + '、空气' + cur.aqiLabel + '，整体适宜户外通勤与活动';
    return { score: score, grade: grade, cls: cls, tip: tip };
  }

  /* ---------------- 断网/超时气候兜底引擎 ---------------- */
  function hashSeed(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 10000) / 10000;
  }

  function fmtTime(d) {
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function buildFallbackCurrent(st) {
    var now = new Date();
    var month = now.getMonth() + 1;
    var hour = now.getHours();
    var seed = hashSeed(st.geoName + '-' + now.getDate());
    var season = -Math.cos((month - 1) / 12 * Math.PI * 2);
    var latBase = 26 - (st.lat - 20) * (season < 0 ? 1.05 : 0.34);
    var seasonalShift = season * (6 + (st.lat - 18) * 0.42);
    var altDrop = -(st.alt || 0) * 0.0052;
    var diurnal = Math.sin((hour - 8) / 24 * Math.PI * 2) * (st.coastal ? 3.2 : 5.2);
    var temp = +(latBase + seasonalShift + altDrop + diurnal + (seed - 0.5) * 3.2).toFixed(1);
    var wind = +(clamp((st.coastal ? 4.6 : 2.5) + seed * 4.2, 0.8, 12.6)).toFixed(1);
    var windDir = Math.round((seed * 360 + hour * 11) % 360);
    var feels = +(temp - wind * 0.45).toFixed(1);
    var hum = Math.round(clamp((st.coastal ? 66 : 46) + (30 - st.lat) * 0.7 + (seed - 0.5) * 22, 18, 92));
    var press = Math.round(1013 + (season < 0 ? 11 : -5) - (st.alt || 0) * 0.012 + (seed - 0.5) * 8);

    var wmo = 0;
    if (hum > 80 && seed > 0.55) wmo = temp <= 0 ? 71 : 61;
    else if (seed > 0.72) wmo = 3;
    else if (seed > 0.38) wmo = 2;
    else if (seed < 0.08 && !st.coastal) wmo = 45;
    var precip = (wmo === 61 || wmo === 71) ? +(0.4 + seed * 1.8).toFixed(1) : 0.0;

    var pmBase = st.coastal ? 22 : (st.alt > 1500 ? 18 : (st.lat > 33 && st.lng > 110 ? 52 : 34));
    var pm25 = Math.round(clamp(pmBase + (seed - 0.35) * 46, 8, 138));
    var pm10 = Math.round(pm25 * (1.35 + seed * 0.35));
    var o3 = Math.round(clamp(42 + (season > 0 ? 48 : 14) + seed * 36, 22, 145));
    var no2 = Math.round(clamp(16 + seed * 34, 8, 72));
    var so2 = Math.round(clamp(6 + seed * 14, 3, 28));
    var co = +(clamp(0.4 + pm25 * 0.008 + seed * 0.25, 0.3, 1.9)).toFixed(2);
    var uv = hour >= 8 && hour <= 17 ? +clamp((1 - Math.abs(hour - 13) / 6) * (season > 0 ? 8.5 : 4.2), 0.5, 9.5).toFixed(1) : 0;

    return assembleRecord(st, {
      temp: temp, feels: feels, humidity: hum, precip: precip,
      wmo: wmo, wind: wind, windDir: windDir, pressure: press,
      pm25: pm25, pm10: pm10, o3: o3, no2: no2, so2: so2, co: co, uv: uv, usAqi: 0,
      source: 'fallback', updatedAt: fmtTime(now)
    });
  }

  function buildFallbackDetail(st, cur) {
    var now = new Date();
    var baseHour = now.getHours();
    var seed = hashSeed(st.geoName + '-24h');
    var hours = [], temps = [], precips = [], precipProbs = [], hums = [], winds = [], pm25s = [], wmos = [], isDays = [];
    var amp = st.coastal ? 3.5 : 5.6;
    var nowPhase = Math.sin((baseHour - 8) / 24 * Math.PI * 2);
    var meanTemp = cur.temp - nowPhase * amp;
    var wetCity = cur.wmo >= 51 || cur.humidity > 72;

    for (var i = 0; i < 24; i++) {
      var h = (baseHour + i) % 24;
      hours.push(pad2(h) + ':00');
      var t = meanTemp + Math.sin((h - 8) / 24 * Math.PI * 2) * amp + Math.sin(i * 0.7 + seed * 6) * 0.6;
      if (i === 0) t = cur.temp;
      temps.push(+t.toFixed(1));

      var rainWindow = wetCity && i >= 4 && i <= 11;
      var prob = rainWindow ? Math.round(45 + Math.sin((i - 4) / 7 * Math.PI) * 40) : Math.round(clamp(8 + seed * 16 + Math.sin(i * 0.5) * 6, 0, 35));
      var mm = rainWindow ? +(Math.sin((i - 4) / 7 * Math.PI) * (1.2 + seed * 2.4)).toFixed(1) : (i === 0 ? cur.precip : 0);
      precipProbs.push(prob);
      precips.push(mm);

      var hm = Math.round(clamp(cur.humidity - Math.sin((h - 8) / 24 * Math.PI * 2) * 14 + (rainWindow ? 12 : 0), 15, 96));
      hums.push(hm);

      var w = +(clamp(cur.wind + Math.sin(i * 0.5 + seed * 5) * 1.4, 0.5, 16)).toFixed(1);
      winds.push(w);

      var pm = Math.round(clamp(cur.pm25 + Math.cos((h - 21) / 24 * Math.PI * 2) * 12 + Math.sin(i * 0.8) * 5, 6, 220));
      pm25s.push(pm);

      var wmoH = i === 0 ? cur.wmo
        : (mm >= 0.2 ? (t <= 0 ? 71 : (mm >= 1.8 ? 63 : 61))
          : (hm > 84 ? 45 : (hm > 68 ? 3 : (hm > 52 ? 2 : 0))));
      wmos.push(wmoH);
      isDays.push(h >= 6 && h < 19 ? 1 : 0);
    }
    return {
      hours: hours, temps: temps, precips: precips, precipProbs: precipProbs,
      hums: hums, winds: winds, pm25s: pm25s, wmos: wmos, isDays: isDays,
      source: 'fallback', updatedAt: fmtTime(now)
    };
  }

  function assembleRecord(st, raw) {
    var wmoInfo = decodeWmo(raw.wmo);
    var aqiInfo = calcChinaAqi(raw);
    var bf = beaufort(raw.wind);
    return {
      adcode: st.adcode || '',
      geoName: st.geoName,
      name: st.name,
      prov: st.prov,
      region: st.region,
      lat: st.lat,
      lng: st.lng,
      geoPos: st.geoPos,
      temp: Number(raw.temp.toFixed(1)),
      feels: Number(raw.feels.toFixed(1)),
      humidity: Math.round(raw.humidity),
      precip: Number((raw.precip || 0).toFixed(1)),
      wmo: raw.wmo,
      weatherText: wmoInfo.text,
      weatherCat: wmoInfo.cat,
      weatherIcon: wmoInfo.icon,
      wind: Number(raw.wind.toFixed(1)),
      windDir: Math.round(raw.windDir || 0),
      windDirText: windDirName(raw.windDir),
      windLevel: bf.level,
      windLevelText: bf.text,
      windShort: bf.short,
      pressure: Math.round(raw.pressure || 1013),
      pm25: Math.round(raw.pm25 || 0),
      pm10: Math.round(raw.pm10 || 0),
      o3: Math.round(raw.o3 || 0),
      no2: Math.round(raw.no2 || 0),
      so2: Math.round(raw.so2 || 0),
      co: Number((raw.co || 0).toFixed(2)),
      uv: Number((raw.uv || 0).toFixed(1)),
      aqi: aqiInfo.aqi,
      aqiTier: aqiInfo.tier,
      aqiLabel: aqiInfo.label,
      aqiShort: aqiInfo.short,
      aqiColor: aqiInfo.color,
      primaryPollutant: aqiInfo.primary,
      source: raw.source,
      updatedAt: raw.updatedAt
    };
  }

  /* ---------------- Open-Meteo 实时批量 & 单城 24h 请求 ---------------- */
  var snapCache = {};
  var detailCache = {};

  function fetchJson(url) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, REQ_TIMEOUT) : null;
    return fetch(url, ctrl ? { signal: ctrl.signal } : undefined)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .finally(function () { if (timer) clearTimeout(timer); });
  }

  function normalizeBatch(json) {
    return Array.isArray(json) ? json : [json];
  }

  function mergeCurrentFromApi(st, fItem, aItem, fallbackRec, nowStr) {
    var fc = fItem && fItem.current;
    var ac = aItem && aItem.current;
    var hasWeather = fc && typeof fc.temperature_2m === 'number';
    var hasAqi = ac && (typeof ac.pm2_5 === 'number' || typeof ac.us_aqi === 'number');
    var src = hasWeather && hasAqi ? 'live' : (hasWeather || hasAqi ? 'partial' : 'fallback');
    return assembleRecord(st, {
      temp: hasWeather ? fc.temperature_2m : fallbackRec.temp,
      feels: hasWeather && typeof fc.apparent_temperature === 'number' ? fc.apparent_temperature : fallbackRec.feels,
      humidity: hasWeather && typeof fc.relative_humidity_2m === 'number' ? fc.relative_humidity_2m : fallbackRec.humidity,
      precip: hasWeather && typeof fc.precipitation === 'number' ? fc.precipitation : fallbackRec.precip,
      wmo: hasWeather && typeof fc.weather_code === 'number' ? fc.weather_code : fallbackRec.wmo,
      wind: hasWeather && typeof fc.wind_speed_10m === 'number' ? fc.wind_speed_10m : fallbackRec.wind,
      windDir: hasWeather && typeof fc.wind_direction_10m === 'number' ? fc.wind_direction_10m : fallbackRec.windDir,
      pressure: hasWeather && typeof fc.surface_pressure === 'number' ? fc.surface_pressure : fallbackRec.pressure,
      pm25: hasAqi && typeof ac.pm2_5 === 'number' ? ac.pm2_5 : fallbackRec.pm25,
      pm10: hasAqi && typeof ac.pm10 === 'number' ? ac.pm10 : fallbackRec.pm10,
      o3: hasAqi && typeof ac.ozone === 'number' ? ac.ozone : fallbackRec.o3,
      no2: hasAqi && typeof ac.nitrogen_dioxide === 'number' ? ac.nitrogen_dioxide : fallbackRec.no2,
      so2: hasAqi && typeof ac.sulphur_dioxide === 'number' ? ac.sulphur_dioxide : fallbackRec.so2,
      co: hasAqi && typeof ac.carbon_monoxide === 'number' ? ac.carbon_monoxide / 1000 : fallbackRec.co,
      uv: hasAqi && typeof ac.uv_index === 'number' ? ac.uv_index : fallbackRec.uv,
      usAqi: hasAqi && typeof ac.us_aqi === 'number' ? ac.us_aqi : 0,
      source: src,
      updatedAt: nowStr
    });
  }

  function fetchChunkPair(chunk) {
    var lats = chunk.map(function (s) { return s.lat.toFixed(2); }).join(',');
    var lngs = chunk.map(function (s) { return s.lng.toFixed(2); }).join(',');
    var fUrl = FORECAST_API + '?latitude=' + lats + '&longitude=' + lngs
      + '&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,surface_pressure'
      + '&wind_speed_unit=ms&timezone=Asia%2FShanghai';
    var aUrl = AQI_API + '?latitude=' + lats + '&longitude=' + lngs
      + '&current=pm2_5,pm10,us_aqi,nitrogen_dioxide,sulphur_dioxide,ozone,carbon_monoxide,uv_index'
      + '&timezone=Asia%2FShanghai';
    return Promise.all([
      fetchJson(fUrl).then(normalizeBatch).catch(function () { return null; }),
      fetchJson(aUrl).then(normalizeBatch).catch(function () { return null; })
    ]);
  }

  /* 通用批量拉取：同时支持全国 34 城和任意省内 N 个地市/区县 */
  function fetchStationsSnapshot(cacheKey, stations, forceRefresh) {
    var cached = snapCache[cacheKey];
    if (!forceRefresh && cached && (Date.now() - cached.ts < CACHE_TTL)) {
      return Promise.resolve(cached.data);
    }
    /* 按每批 40 站分块并发（兼容重庆 38 区县等大省） */
    var chunks = [];
    for (var idx = 0; idx < stations.length; idx += 40) {
      chunks.push(stations.slice(idx, idx + 40));
    }
    return Promise.all(chunks.map(fetchChunkPair)).then(function (results) {
      var nowStr = fmtTime(new Date());
      var map = {}, list = [];
      var wOk = true, aOk = true, liveCount = 0;
      for (var c = 0; c < chunks.length; c++) {
        var ch = chunks[c];
        var wList = results[c][0];
        var aList = results[c][1];
        if (!wList) wOk = false;
        if (!aList) aOk = false;
        for (var i = 0; i < ch.length; i++) {
          var st = ch[i];
          var fb = buildFallbackCurrent(st);
          var rec = mergeCurrentFromApi(st, wList ? wList[i] : null, aList ? aList[i] : null, fb, nowStr);
          if (rec.source === 'live' || rec.source === 'partial') liveCount++;
          map[st.geoName] = rec;
          list.push(rec);
        }
      }
      var overallSource = wOk && aOk ? 'live' : (liveCount > 0 ? 'partial' : 'fallback');
      var payload = { key: cacheKey, list: list, map: map, source: overallSource, updatedAt: nowStr };
      snapCache[cacheKey] = { ts: Date.now(), data: payload };
      return payload;
    });
  }

  function findStartHourIdx(times, currentTime) {
    if (!times || !times.length) return 0;
    var prefix = currentTime ? String(currentTime).slice(0, 13) : '';
    if (prefix) {
      for (var i = 0; i < times.length; i++) {
        if (String(times[i]).slice(0, 13) === prefix) return i;
      }
    }
    var h = new Date().getHours();
    return Math.min(h, Math.max(0, times.length - 24));
  }

  function fetchCityDetail(st, currentFallback, forceRefresh) {
    var key = st.prov + ':' + st.geoName;
    var cached = detailCache[key];
    if (!forceRefresh && cached && (Date.now() - cached.ts < CACHE_TTL)) {
      return Promise.resolve(cached.data);
    }
    var lat = st.lat.toFixed(3), lng = st.lng.toFixed(3);
    var fUrl = FORECAST_API + '?latitude=' + lat + '&longitude=' + lng
      + '&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,surface_pressure'
      + '&hourly=temperature_2m,precipitation,precipitation_probability,relative_humidity_2m,wind_speed_10m,weather_code,is_day'
      + '&wind_speed_unit=ms&forecast_days=2&timezone=Asia%2FShanghai';
    var aUrl = AQI_API + '?latitude=' + lat + '&longitude=' + lng
      + '&current=pm2_5,pm10,us_aqi,nitrogen_dioxide,sulphur_dioxide,ozone,carbon_monoxide,uv_index'
      + '&hourly=pm2_5,us_aqi&forecast_days=2&timezone=Asia%2FShanghai';

    return Promise.all([
      fetchJson(fUrl).catch(function () { return null; }),
      fetchJson(aUrl).catch(function () { return null; })
    ]).then(function (pair) {
      var wJson = pair[0], aJson = pair[1];
      var nowStr = fmtTime(new Date());
      var fbCur = currentFallback || buildFallbackCurrent(st);
      var cur = mergeCurrentFromApi(st, wJson, aJson, fbCur, nowStr);
      var fbDet = buildFallbackDetail(st, cur);

      var wh = wJson && wJson.hourly;
      var ah = aJson && aJson.hourly;
      var hours = [], temps = [], precips = [], precipProbs = [], hums = [], winds = [], pm25s = [], wmos = [], isDays = [];
      if (wh && wh.time && wh.time.length >= 24) {
        var sIdx = findStartHourIdx(wh.time, wJson.current && wJson.current.time);
        var aIdx = ah && ah.time ? findStartHourIdx(ah.time, aJson.current && aJson.current.time) : 0;
        for (var i = 0; i < 24; i++) {
          var wi = Math.min(sIdx + i, wh.time.length - 1);
          var ai = ah && ah.time ? Math.min(aIdx + i, ah.time.length - 1) : 0;
          hours.push(String(wh.time[wi]).slice(11, 16) || fbDet.hours[i]);
          var tv = wh.temperature_2m && wh.temperature_2m[wi];
          temps.push(typeof tv === 'number' ? +tv.toFixed(1) : fbDet.temps[i]);
          var pv = wh.precipitation && wh.precipitation[wi];
          precips.push(typeof pv === 'number' ? +pv.toFixed(1) : fbDet.precips[i]);
          var pp = wh.precipitation_probability && wh.precipitation_probability[wi];
          precipProbs.push(typeof pp === 'number' ? Math.round(pp) : fbDet.precipProbs[i]);
          var hv = wh.relative_humidity_2m && wh.relative_humidity_2m[wi];
          hums.push(typeof hv === 'number' ? Math.round(hv) : fbDet.hums[i]);
          var wv = wh.wind_speed_10m && wh.wind_speed_10m[wi];
          winds.push(typeof wv === 'number' ? +wv.toFixed(1) : fbDet.winds[i]);
          var pm = ah && ah.pm2_5 && ah.pm2_5[ai];
          pm25s.push(typeof pm === 'number' ? Math.round(pm) : fbDet.pm25s[i]);
          var wc = wh.weather_code && wh.weather_code[wi];
          wmos.push(typeof wc === 'number' ? wc : fbDet.wmos[i]);
          var dy = wh.is_day && wh.is_day[wi];
          isDays.push(typeof dy === 'number' ? dy : fbDet.isDays[i]);
        }
      } else {
        hours = fbDet.hours; temps = fbDet.temps; precips = fbDet.precips;
        precipProbs = fbDet.precipProbs; hums = fbDet.hums; winds = fbDet.winds;
        pm25s = fbDet.pm25s; wmos = fbDet.wmos; isDays = fbDet.isDays;
      }

      var result = {
        current: cur,
        detail: {
          hours: hours, temps: temps, precips: precips, precipProbs: precipProbs,
          hums: hums, winds: winds, pm25s: pm25s, wmos: wmos, isDays: isDays,
          source: wh ? (ah ? 'live' : 'partial') : 'fallback',
          updatedAt: nowStr
        }
      };
      detailCache[key] = { ts: Date.now(), data: result };
      return result;
    });
  }

  function clearCache() {
    snapCache = {};
    detailCache = {};
  }

  window.WEATHER_API = {
    CHINA_STATIONS: CHINA_STATIONS,
    findProvinceByGeo: findProvinceByGeo,
    findProvinceByLocation: findProvinceByLocation,
    findStationByLocation: findStationByLocation,
    detectUserLocation: detectUserLocation,
    loadProvinceGeo: loadProvinceGeo,
    prepareProvinceGeo: prepareProvinceGeo,
    shortenAreaName: shortenAreaName,
    fetchStationsSnapshot: fetchStationsSnapshot,
    fetchCityDetail: fetchCityDetail,
    clearCache: clearCache,
    calcChinaAqi: calcChinaAqi,
    calcComfort: calcComfort,
    decodeWmo: decodeWmo,
    decodeHourlyWmo: decodeHourlyWmo,
    windDirName: windDirName,
    beaufort: beaufort,
    weatherSvg: weatherSvg,
    tempColor: tempColor,
    aqiMeta: aqiMeta,
    windColor: windColor,
    pad2: pad2
  };
})();
