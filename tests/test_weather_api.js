/* Zero-dependency Node.js tests for js/weather-api.js, DOM contracts, and repo hygiene. */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function loadWeatherApi(fetch = () => Promise.reject(new Error('offline-in-unit-test'))) {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'weather-api.js'), 'utf8');
  const sandbox = {
    window: { location: { protocol: 'http:' } },
    fetch,
    AbortController: global.AbortController,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    Number,
    String,
    Array,
    Promise,
    console
  };
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(src, sandbox, { filename: 'js/weather-api.js' });
  return sandbox.window.WEATHER_API;
}

async function testSources() {
  const times = Array.from({ length: 24 }, (_, i) => '2026-12-20T' + String(i).padStart(2, '0') + ':00');
  const series = (n) => Array(24).fill(n);
  const weather = {
    current: {
      time: times[0], temperature_2m: 0, apparent_temperature: -1, relative_humidity_2m: 48,
      precipitation: 0, weather_code: 0, wind_speed_10m: 0, wind_direction_10m: 0, surface_pressure: 1013
    },
    hourly: {
      time: times, temperature_2m: series(0), precipitation: series(0), precipitation_probability: series(0),
      relative_humidity_2m: series(48), wind_speed_10m: series(0), weather_code: series(0), is_day: series(0)
    }
  };
  const air = {
    current: {
      time: times[0], pm2_5: 17, pm10: 23, ozone: 31, nitrogen_dioxide: 8,
      sulphur_dioxide: 3, carbon_monoxide: 410, uv_index: 0
    },
    hourly: { time: times, pm2_5: times.map((_, i) => 100 + i) }
  };
  let forecast = weather;
  let quality = air;
  const api = loadWeatherApi(async (url) => {
    const payload = url.includes('air-quality-api') ? quality : forecast;
    if (!payload) throw new Error('offline');
    return { ok: true, json: async () => payload };
  });
  const st = api.CHINA_STATIONS[0];
  const detail = (prior = null) => api.fetchCityDetail(st, prior, true);
  const snapshot = () => api.fetchStationsSnapshot('test', [st], true);

  const fresh = await detail();
  assert.strictEqual(fresh.current.source, 'live');
  assert.strictEqual(fresh.current.co, 0.41);
  assert.strictEqual(fresh.detail.source, 'live');
  assert.strictEqual(api.forecastSourceLabel(fresh.detail), 'Open-Meteo 预报');
  assert.strictEqual(fresh.detail.temps[0], 0);
  assert.strictEqual(fresh.detail.pm25s[23], 123);
  assert.strictEqual((await snapshot()).source, 'live');

  quality = null;
  const weatherOnly = await detail();
  assert.strictEqual(weatherOnly.current.source, 'partial');
  assert.strictEqual(weatherOnly.detail.source, 'partial');
  assert.strictEqual(api.forecastSourceLabel(weatherOnly.detail), 'PM2.5 含模拟值');
  assert.deepStrictEqual(Array.from(weatherOnly.detail.simulatedFields), ['pm25s']);
  assert.strictEqual(weatherOnly.detail.temps[0], 0);
  assert.strictEqual((await snapshot()).source, 'partial');
  const withBatch = await detail(fresh.current);
  assert.strictEqual(withBatch.current.pm25, 17);
  assert.strictEqual(withBatch.current.source, 'live');
  assert.strictEqual(withBatch.detail.source, 'partial');

  quality = air;
  forecast = null;
  const airOnly = await detail();
  assert.strictEqual(airOnly.detail.source, 'partial');
  assert.strictEqual(api.forecastSourceLabel(airOnly.detail), '部分模拟');
  assert.strictEqual(airOnly.detail.pm25s[12], 112);
  assert.strictEqual(airOnly.current.source, 'partial');
  assert.strictEqual((await detail(weatherOnly.current)).current.source, 'live');

  // A successful HTTP response can omit a pollutant or skip one hourly slot.
  forecast = weather;
  quality = {
    current: { ...air.current, pm2_5: null, us_aqi: 25 },
    hourly: { time: times.filter((_, i) => i !== 6), pm2_5: air.hourly.pm2_5.filter((_, i) => i !== 6) }
  };
  const missing = await detail();
  assert.strictEqual(missing.current.source, 'partial');
  assert.strictEqual(missing.detail.source, 'partial');
  assert.strictEqual(missing.detail.hourSources[6], 'partial');
  assert.strictEqual(missing.detail.hourSources[7], 'live');
  assert.strictEqual(missing.detail.pm25s[7], 107);
  assert.strictEqual(missing.detail.pm25s.length, 24);
  assert.strictEqual((await snapshot()).source, 'partial');

  forecast = [weather, weather];
  quality = [air];
  const batch = await api.fetchStationsSnapshot('two', api.CHINA_STATIONS.slice(0, 2), true);
  assert.strictEqual(batch.list[0].source, 'live');
  assert.strictEqual(batch.list[1].source, 'partial');
  assert.strictEqual(batch.source, 'partial');

  forecast = { current: {}, hourly: {} };
  quality = { current: {}, hourly: {} };
  const empty = await detail();
  assert.strictEqual(empty.current.source, 'fallback');
  assert.strictEqual(empty.detail.source, 'fallback');
  assert.strictEqual(api.forecastSourceLabel(empty.detail), '模拟预报');
  assert.strictEqual((await snapshot()).source, 'fallback');
}

async function testRefreshOrder() {
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const api = loadWeatherApi(async () => {
    const old = ++calls <= 4;
    if (old) await slow;
    return { ok: true, json: async () => ({ current: { temperature_2m: old ? 3 : 19 } }) };
  });
  const st = api.CHINA_STATIONS[0];
  const batch = (force) => api.fetchStationsSnapshot('one', [st], force);
  const city = (force) => api.fetchCityDetail(st, null, force);
  const first = [batch(), city()];
  assert.strictEqual(batch(), first[0]);
  assert.strictEqual(city(), first[1]);
  assert.strictEqual(calls, 4);
  await Promise.all([batch(true), city(true)]);
  release();
  await Promise.all(first);
  assert.strictEqual((await batch()).list[0].temp, 19);
  assert.strictEqual((await city()).current.temp, 19);
  assert.strictEqual(calls, 8);
}

async function run() {
  const API = loadWeatherApi();
  assert.ok(API, 'WEATHER_API should be attached to window');
  await testSources();
  await testRefreshOrder();

  /* 1. 34 provincial stations integrity */
  assert.strictEqual(API.CHINA_STATIONS.length, 34, 'Must define all 34 provincial stations');
  const seenAdcodes = new Set();
  for (const st of API.CHINA_STATIONS) {
    assert.match(st.adcode, /^[1-9]\d{5}$/, `Invalid adcode for ${st.geoName}`);
    assert.ok(!seenAdcodes.has(st.adcode), `Duplicate adcode ${st.adcode}`);
    seenAdcodes.add(st.adcode);
    assert.ok(st.geoName && st.name && st.prov && st.region);
    assert.ok(Number.isFinite(st.lat) && Number.isFinite(st.lng));
  }

  /* 2. China HJ 633-2012 AQI calculation */
  const good = API.calcChinaAqi({ pm25: 20, pm10: 30, o3: 40, no2: 15, so2: 8, co: 0.5 });
  assert.ok(good.aqi > 0 && good.aqi <= 50, `Expected good AQI, got ${good.aqi}`);
  assert.strictEqual(good.label, '优');
  assert.strictEqual(good.primary, '无');
  assert.strictEqual(API.calcChinaAqi({ pm25: 0, pm10: 0, o3: 0, no2: 0, so2: 0, co: 0 }).aqi, 0);

  const mod = API.calcChinaAqi({ pm25: 55, pm10: 60, o3: 50, no2: 20, so2: 10, co: 0.6 });
  assert.ok(mod.aqi > 50 && mod.aqi <= 100);
  assert.strictEqual(mod.label, '良');
  assert.strictEqual(mod.primary, 'PM2.5');

  const light = API.calcChinaAqi({ pm25: 105, pm10: 109, o3: 0, no2: 53, so2: 40, co: 1.01 });
  assert.ok(light.aqi > 100 && light.aqi <= 150);
  assert.strictEqual(light.label, '轻度污染');

  const heavy = API.calcChinaAqi({ pm25: 239, pm10: 250, o3: 10, no2: 60, so2: 20, co: 1.5 });
  assert.ok(heavy.aqi > 200 && heavy.aqi <= 300);
  assert.strictEqual(heavy.label, '重度污染');

  /* 3. WMO weather decoding & wind helpers */
  assert.strictEqual(API.decodeWmo(0).text, '晴朗');
  assert.strictEqual(API.decodeWmo(45).text, '雾/霾');
  assert.strictEqual(API.decodeWmo(61).text, '小雨');
  assert.strictEqual(API.decodeWmo(71).text, '小雪');
  assert.strictEqual(API.decodeWmo(95).text, '雷阵雨');
  assert.strictEqual(API.decodeHourlyWmo(0, 1).icon, 'sun');
  assert.strictEqual(API.decodeHourlyWmo(0, 0).icon, 'moon');
  assert.strictEqual(API.decodeHourlyWmo(2, 0).icon, 'partlyNight');
  assert.ok(API.weatherSvg('moon').includes('xmlns="http://www.w3.org/2000/svg"'));

  assert.strictEqual(API.windDirName(0), '北风');
  assert.strictEqual(API.windDirName(180), '南风');
  assert.strictEqual(API.beaufort(3.0).level, 2);
  assert.strictEqual(API.beaufort(14.5).level, 7);

  /* 3b. Autonomous area name shortening & Hainan GeoJSON cleanup */
  assert.strictEqual(API.shortenAreaName('琼中黎族苗族自治县'), '琼中');
  assert.strictEqual(API.shortenAreaName('保亭黎族苗族自治县'), '保亭');
  assert.strictEqual(API.shortenAreaName('陵水黎族自治县'), '陵水');
  assert.strictEqual(API.shortenAreaName('白沙黎族自治县'), '白沙');
  assert.strictEqual(API.shortenAreaName('鄂伦春自治旗'), '鄂伦春');
  const hnClean = API.prepareProvinceGeo('460000', {
    type: 'FeatureCollection',
    features: [
      { properties: { adcode: 460100, name: '海口市', center: [110.33, 20.03] }, geometry: { type: 'Polygon', coordinates: [] } },
      { properties: { adcode: 460300, name: '三沙市', center: [112.34, 16.83] }, geometry: { type: 'Polygon', coordinates: [] } }
    ]
  });
  assert.strictEqual(hnClean.features.length, 1);
  assert.strictEqual(hnClean.features[0].properties.name, '海口市');

  /* 3c. Auto-location province & city/district matching */
  assert.strictEqual(API.findProvinceByLocation({ adcode: '370000', province: '山东省' }).geoName, '山东省');
  assert.strictEqual(API.findProvinceByLocation({ province: 'Guangdong' }).geoName, '广东省');
  assert.strictEqual(API.findProvinceByLocation({ lat: 31.23, lng: 121.47 }).geoName, '上海市');
  assert.strictEqual(API.findProvinceByLocation({ lat: 37.77, lng: -122.41 }), null);
  const matchedCity = API.findStationByLocation(
    [
      { geoName: '济南市', name: '济南', lat: 36.68, lng: 117.0 },
      { geoName: '青岛市', name: '青岛', lat: 36.08, lng: 120.35 }
    ],
    { city: '青岛市' }
  );
  assert.strictEqual(matchedCity.geoName, '青岛市');

  /* 4. Offline resilience: batch snapshot + 24h detail fallback */
  const snap = await API.fetchStationsSnapshot('china', API.CHINA_STATIONS, true);
  assert.strictEqual(snap.source, 'fallback');
  assert.strictEqual(snap.list.length, 34);
  const jinan = snap.map['山东省'];
  assert.ok(jinan && Number.isFinite(jinan.temp) && Number.isFinite(jinan.pm25));

  const detRes = await API.fetchCityDetail(jinan, jinan, true);
  assert.strictEqual(detRes.detail.source, 'fallback');
  assert.strictEqual(detRes.detail.hours.length, 24);
  assert.strictEqual(detRes.detail.temps.length, 24);
  assert.strictEqual(detRes.detail.precips.length, 24);
  assert.strictEqual(detRes.detail.pm25s.length, 24);
  assert.strictEqual(detRes.detail.wmos.length, 24);
  assert.strictEqual(detRes.detail.isDays.length, 24);

  const comfort = API.calcComfort(detRes.current, detRes.detail);
  assert.ok(comfort.score >= 26 && comfort.score <= 98);
  assert.ok(comfort.tip && comfort.tip.length > 4);

  /* 5. DOM contract check: every $('id') in dashboard.js exists in index.html */
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const dash = fs.readFileSync(path.join(ROOT, 'js', 'dashboard.js'), 'utf8');
  const idMatches = [...dash.matchAll(/\$\('([a-zA-Z0-9_-]+)'\)/g)].map((m) => m[1]);
  const uniqueIds = [...new Set(idMatches)];
  assert.ok(uniqueIds.length > 40, 'Should verify dashboard DOM bindings');
  for (const id of uniqueIds) {
    assert.ok(
      html.includes(`id="${id}"`),
      `DOM ID "${id}" referenced in js/dashboard.js is missing from index.html`
    );
  }

  /* 6. Security & hygiene scan: no leaked keys or hardcoded local absolute paths */
  const filesToScan = [
    'index.html',
    'css/style.css',
    'js/weather-api.js',
    'js/dashboard.js',
    'server.py',
    'backend_llm.py',
    'desktop_app.py',
    'build_exe.py',
    'build_exe.bat',
    'start.bat',
    'README.md'
  ];
  const forbiddenPatterns = [
    { name: 'file:// absolute link', re: /file:\/\/\//i },
    { name: 'Windows drive path', re: /\b[A-Za-z]:\\(?:Users|Desktop|Documents)/i },
    { name: 'macOS/Linux home path', re: /\/(?:Users|home)\/[a-zA-Z0-9._-]+\// },
    { name: 'Leaked API key', re: /\b(?:sk|tp|ttp)-[a-zA-Z0-9_-]{16,}\b/ }
  ];
  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const rule of forbiddenPatterns) {
      assert.ok(!rule.re.test(content), `Hygiene violation (${rule.name}) found in ${rel}`);
    }
  }

  console.log(`PASS: weather-api unit tests, ${uniqueIds.length} DOM ID contracts, and hygiene checks passed.`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
