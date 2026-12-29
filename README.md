# 中国实时气象与空气质量监测平台

[![License: MIT](https://img.shields.io/badge/License-MIT-38bdf8.svg)](./LICENSE)
[![Zero Build](https://img.shields.io/badge/Frontend-Vanilla%20HTML%2FCSS%2FJS-34d399.svg)](#技术栈)
[![Python 3.8+](https://img.shields.io/badge/Backend-Python%203.8%2B%20Stdlib-60a5fa.svg)](#快速启动)

用 Python 启动服务，即可在浏览器查看全国 34 个省级行政区的气象与空气质量。点进省份可查看地市和区县的气温、降水、PM2.5 及未来 24 小时趋势。页面采用原生 HTML、CSS 和 JavaScript，按 1920×1080 设计，无需前端构建。Open-Meteo 数据接口免密钥，AI 气象助手可选配小米 MiMo。

---

## 界面预览

以下截图来自离线模式，图中数值均为模拟数据。可点击查看[山东省 16 个地市的下钻视图](./docs/preview-province.png)。

![离线模拟模式下的全国气象地图、济南城市详情与逐时曲线](./docs/preview.png)

### 如何判断数据来源

顶栏显示区域内各站的当前数据来源，城市名称下方显示单站状态。24 小时曲线单独检查逐时数据，悬停时可查看该小时是否包含模拟值。

| 曲线标签 | 含义 |
| --- | --- |
| Open-Meteo 预报 | 所有展示的逐时指标均由接口返回 |
| PM2.5 含模拟值 | 只有 PM2.5 序列存在缺值，其他逐时指标完整 |
| 部分模拟 | 逐时数据中有部分指标或时段由程序补全 |
| 模拟预报 | 24 小时内没有可用的逐时数据，整条曲线由程序生成 |

两个接口按北京时间逐小时对齐。缺测时保留可用数据，气象助手会说明哪些数据含模拟值。按 `R` 可强制刷新。

---

## 核心特性

- **进入自动定位 + 全国 34 省全量下钻**：
  - 首次进入自动通过后端 `/api/locate` 静默识别国内所在省/市/区并直达本地气象视图（点击顶栏定位按钮或按 `L` 支持浏览器高精度定位，断网或海外环境自动回退全国 34 省视图）；
  - 山东读取本地离线 [vendor/shandong.js](./vendor/shandong.js)，其余 33 省由 [server.py](./server.py) 同源 `/api/geo/<adcode>` 代理拉取并缓存；海南主图自动聚焦本岛 18 市县，上海/北京/天津/重庆等高密主城区启用通用 2D 防重叠排布器与细指引线；
  - 单击选省查实况、再点一次/双击省份/右上角按钮/顶栏下拉均可直达省内地图，按 `Esc` 一键返回全国。
- **三段式清晰视觉动线**：
  - **第一眼（左中 `1352×680` 大地图）**：真实气象冷暖 / 国标 AQI / 实况风速三图层热力着色，全国 34 省统一常驻省名与实况数值，左右轻磨砂侧翼联动展示冷暖/污染极值 TOP 与热门省份直达，底部收敛一行宏观实况条。
  - **第二眼（右侧 `520×680` 单城深度实况卡）**：大号实时气温领衔 + 中国 **HJ 633-2012** 国标 AQI 光谱条 + 16 方位 SVG 风向罗盘 + 一句话出行舒适度建议 + 8 格污染物/UV 指标 + 极值/排行速切榜。
  - **第三眼（底部 `1352×296` 宽幅 24h 曲线 + `520×296` 宏观概览）**：真实 24 小时逐时「气温与降水 / PM2.5 与湿度 / 24h 风速」三模式切换，时间轴与悬停提示同步展示昼夜逐时天气矢量图标（晴/晴夜/多云/阴/雾霾/雨/雪/雷雨），右侧无重复汇总空气等级构成、天气现象与片区均温对比。
- **后端私有 AI 气象语言助手**：
  - 顶栏按 `A` 或点击「AI 气象助手」滑出右侧抽屉，不遮挡地图与 24h 曲线；支持文字提问、中文语音输入与语音播报，自动同步当前聚焦城市与全屏实时气象上下文。
  - 兼容小米 MiMo OpenAI 协议接口，密钥完全保存在后端 `.env` / 环境变量中；[server.py](./server.py) 强制拦截 `.py` / `.env` / `.bat` 下载请求，前端零密钥暴露。
  - **双层天气专属硬拦截**：后端代码门卫先过滤一切非天气与越狱提问（直接拒答、零 Token 消耗），通过后再由后端锁定 System Prompt 约束模型仅回答气象与穿衣出行话题。
- 接口超时或离线时，程序根据经纬度、海拔、月份和时段生成**离线演示数据**，仅供预览。

---

## 架构与数据流

```mermaid
flowchart LR
    UI["浏览器大屏 1920x1080<br/>index.html / dashboard.js / weather-api.js"]
    SRV["本地零依赖服务<br/>server.py"]
    LLM["后端私有门卫与模型代理<br/>backend_llm.py"]
    OM["Open-Meteo 免费 API<br/>Forecast + Air Quality"]
    DV["阿里云 DataV.GeoAtlas<br/>34 省地市 GeoJSON"]
    MIMO["小米 MiMo API<br/>(服务端 .env 私有密钥)"]

    UI -- "批量实况 & 单城 24h 逐时预报" --> OM
    UI -- "GET /api/geo/{adcode}" --> SRV
    SRV -- "首次拉取 + 本地磁盘缓存" --> DV
    UI -- "POST /api/assistant (仅传问题+天气上下文)" --> SRV
    SRV --> LLM
    LLM -- "1. 非天气/越狱硬拦截直接拒答<br/>2. 通过后注入锁定 System Prompt" --> MIMO
```

---

## 目录结构

```text
.
├── index.html                    1920×1080 大屏页面结构（零构建原生 HTML）
├── css/
│   └── style.css                 沉静气象暗色视觉系统与侧滑 AI 抽屉样式
├── js/
│   ├── weather-api.js            Open-Meteo 批量/24h 请求、国标 AQI、省级 Geo 加载与降级引擎
│   └── dashboard.js              双层地图渲染、34 省下钻、全屏联动与语音/语言助手交互
├── vendor/
│   ├── echarts.min.js            本地离线 ECharts
│   ├── china.js                  全国 34 省 GeoJSON（DataV 100000）
│   ├── shandong.js               山东 16 地市 GeoJSON（DataV 370000）
│   └── shandong.json             山东代理本地副本（其余省份自动缓存至 vendor/provinces/）
├── server.py                     Python 标准库服务（静态服务 + /api/geo + /api/locate + /api/ping + /api/assistant + 防下载保护）
├── backend_llm.py                后端私有小米 MiMo 接入与双层天气专属硬拦截器
├── desktop_app.py                原生 Windows Edge WebView2 桌面软件入口（无黑框，关闭自动停服）
├── build_exe.py                  纯标准库 .ico 图标生成与 PyInstaller 独立 .exe 构建脚本
├── build_exe.bat                 Windows 一键打包独立桌面软件脚本
├── tests/
│   ├── test_backend.py           Python 后端门卫、定位接口、HTTP 安全头与打包辅助单测
│   └── test_weather_api.js       Node.js 数据来源、逐时对齐、并发刷新、AQI、定位与 DOM 测试
├── .github/workflows/ci.yml      GitHub Actions 自动检查与单元测试工作流
├── .env.example                  后端环境变量配置模板（复制为 .env 填入密钥）
├── .gitignore                    忽略缓存、本地密钥与动态下载的省级 GeoJSON
├── start.bat                     Windows 一键启动脚本
├── LICENSE                       MIT 开源协议
└── README.md
```

---

## 快速启动

### 1. 基础启动（免配置即可查看全国与省级实时气象）

需要 **Python 3.8+**（无需 `pip install` 任何第三方依赖）：

```bash
python server.py
# 默认启动在 http://127.0.0.1:8020/
# 可选指定端口：python server.py --port 8080
```

Windows 用户也可直接双击 [start.bat](./start.bat) 自动启动服务并用 Edge/Chrome 全屏打开。

### 打包为独立 Windows 桌面软件（`.exe`）

项目已内置原生桌面壳 [desktop_app.py](./desktop_app.py)（基于 Windows 自带 Edge WebView2，无黑框、约 15~20 MB，关闭窗口自动释放端口）与一键打包脚本 [build_exe.bat](./build_exe.bat)：

```powershell
# 双击 build_exe.bat 或在 PowerShell 执行：
.\build_exe.bat
# 产物输出至：dist\中国气象监测平台.exe
```

> 出于安全原则，打包脚本**不会**把 `.env` 密钥写进 `.exe` 内部；需要启用小米 MiMo AI 时，把 `.env` 放在 `.exe` 同级目录即可生效，单独分发 `.exe` 零密钥泄漏风险。

### 2. 配置小米 MiMo API（可选，启用 AI 气象大模型）

未配置密钥时，AI 气象助手默认使用内置本地气象引擎回答（非天气问题拦截同样生效）。如需接入小米 MiMo：

```bash
cp .env.example .env
```

编辑 `.env`（已被 `.gitignore` 忽略，不会进入 Git 仓库）：

```env
MIMO_API_KEY=你的小米MiMo_API_Key
# 按量付费 Key (sk- 开头) 自动走 https://api.xiaomimimo.com/v1
# Token Plan Key (tp-/ttp- 开头) 自动走 https://token-plan-cn.xiaomimimo.com/v1
```

保存后重启 `server.py` / `start.bat` 即可生效。

### 3. 快捷键

| 快捷键 | 功能 |
|---|---|
| `A` | 打开 / 关闭 AI 气象语言助手抽屉 |
| `L` | 重新自动定位到你所在的省市 / 区县 |
| `Esc` | 关闭 AI 抽屉；若在省级地图中则返回全国视图 |
| `R` | 强制刷新实时气象与空气质量数据 |
| `F` / 双击空白 | 切换全屏显示 |

---

## 本地校验与测试

项目不依赖任何第三方测试框架，直接使用 Python 与 Node.js 内置工具即可全量校验：

```bash
# Python 字节码编译与后端单测（含 HTTP 404 防泄漏、自动定位与双层天气门卫测试）
python -m py_compile server.py backend_llm.py desktop_app.py build_exe.py tests/test_backend.py
python -m unittest discover -s tests -v

# JavaScript 语法检查与前端逻辑 / DOM 契约 / 敏感信息防泄漏测试
node --check js/weather-api.js
node --check js/dashboard.js
node tests/test_weather_api.js
```

---

## 技术栈

- **前端**：原生 HTML5 + CSS3 + ES5/ES6 JavaScript + 本地离线 ECharts 5 + 浏览器 Web Speech API
- **后端**：Python 3 标准库（`http.server`、`urllib`、`json`、`re`），零外部依赖
- **数据**：[Open-Meteo](https://open-meteo.com/)（免费开放气象与空气质量数据）、阿里云 DataV.GeoAtlas 行政边界

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
