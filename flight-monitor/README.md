# 机票价格监控平台（flight-monitor）

轻量的机票价格监控平台基础框架：创建监控任务（航线、出发日期、舱位、目标价、检查间隔），平台定时抓取价格并留存历史，价格达到或跌破目标价时生成站内提醒并可选通过 Webhook 推送。

## 功能范围

- 监控任务 CRUD：出发/到达机场三字码、出发日期、舱位（经济/公务/头等）、目标价、检查间隔、启停开关、可选 Webhook
- 定时价格抓取：进程内调度器按任务间隔轮询到期任务并写入价格快照
- 价格历史：每个任务保留最近 200 条快照，详情页展示最近 30 条折线图与历史表格
- 低价提醒：首次达标或由高跌破目标价时生成提醒；持续低位不重复提醒；回升后再次跌破可重新提醒
- 手动「立即检查」：随时抓取一次
- 价格数据源抽象：内置可复现的 Mock 数据源，可通过 `PRICE_PROVIDER` 切换真实数据源实现
- 简易 Web 页面：任务列表、新建/编辑表单、任务详情（折线图 + 历史 + 提醒）
- 站内提醒 + 可选 Webhook 推送（5 秒超时，失败不影响主流程）

## 技术栈

| 层次 | 选型 |
|---|---|
| 运行时 | Node.js ≥ 22.5（使用内置 `node:sqlite`，零原生编译依赖） |
| Web / API | Express 4（静态托管 + JSON API） |
| 存储 | SQLite 单文件（`node:sqlite` 同步 API） |
| 调度 | 进程内 `setInterval` 轮询到期任务 |
| 价格源 | `PriceProvider` 接口 + `MockPriceProvider` |
| 前端 | 原生 HTML + CSS + JavaScript，内联 SVG 折线图，无构建步骤 |

## 安装与启动

```bash
cd flight-monitor
npm install
npm start
# 打开 http://localhost:3000
```

要求 Node.js ≥ 22.5.0（`node:sqlite` 内置模块）。

> 与方案设计的技术选型差异：设计原计划使用 `better-sqlite3`，但部署验证环境（Node v26.13.0 / Windows，无 Visual Studio 构建工具链）无法安装其原生编译模块，因此改用 Node 内置 `node:sqlite`（`DatabaseSync`）。数据库文件、表结构、`PRAGMA foreign_keys`/`WAL`、事务与 SQL 行为保持一致，`server/db.js` 对外仍暴露 `createDb` / `initSchema` / `closeDb`。

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3000` | HTTP 监听端口 |
| `DB_PATH` | `flight-monitor/data/flights.db` | SQLite 文件路径（相对 `flight-monitor/` 解析，不依赖 cwd；`:memory:` 用于内存库） |
| `PRICE_PROVIDER` | `mock` | 价格数据源实现，当前支持 `mock`，未知名启动时报错 |
| `SCHEDULER_POLL_MS` | `10000` | 调度器轮询间隔（毫秒） |
| `WEBHOOK_TIMEOUT_MS` | `5000` | Webhook 推送超时（毫秒） |

## REST API

统一成功响应 `{ "data": ... }`；错误响应 `{ "error": { "code": "...", "message": "..." } }`，错误码：`invalid_input`(400)、`not_found`(404)、`provider_error`(502)、`internal_error`(500)。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查，返回 `{ status: "ok" }` |
| POST | `/api/monitors` | 创建任务（201）；`check_now` 默认 `true`，创建后立即检查一次 |
| GET | `/api/monitors` | 任务列表（按 `created_at DESC, id DESC`） |
| GET | `/api/monitors/:id` | 任务详情，附最近 30 条 `snapshots` 与最近 50 条 `alerts` |
| PATCH | `/api/monitors/:id` | 局部更新（目标价、间隔、Webhook、启停等） |
| DELETE | `/api/monitors/:id` | 删除任务及其快照、提醒 |
| POST | `/api/monitors/:id/check` | 立即抓取一次，返回 `{ monitor, snapshot, alert }` |
| GET | `/api/monitors/:id/history?limit=30` | 价格历史（`limit` 1–200） |
| GET | `/api/alerts?monitor_id=&limit=50` | 提醒列表（`limit` 1–200） |

### 示例

```bash
# 健康检查
curl http://localhost:3000/api/health

# 创建监控任务（默认创建后立即检查一次）
curl -X POST http://localhost:3000/api/monitors \
  -H 'Content-Type: application/json' \
  -d '{"origin":"PEK","destination":"SHA","depart_date":"2027-06-15","target_price":800,"interval_minutes":30}'

# 任务列表 / 详情 / 历史
curl http://localhost:3000/api/monitors
curl http://localhost:3000/api/monitors/1
curl "http://localhost:3000/api/monitors/1/history?limit=10"

# 立即检查
curl -X POST http://localhost:3000/api/monitors/1/check

# 调整目标价 / 停用
curl -X PATCH http://localhost:3000/api/monitors/1 \
  -H 'Content-Type: application/json' -d '{"target_price":650,"active":0}'

# 提醒列表与删除
curl "http://localhost:3000/api/alerts?monitor_id=1"
curl -X DELETE http://localhost:3000/api/monitors/1
```

### 校验规则

- `origin` / `destination`：3 位大写字母三字码（自动去空白转大写），两者不能相同
- `depart_date`：`YYYY-MM-DD` 真实日期，不早于今天（`Asia/Shanghai` 切日）
- `return_date`：可空，非空时不早于 `depart_date`（预留字段）
- `cabin`：`economy | business | first`，默认 `economy`
- `target_price`：大于 0 的有限数值
- `currency`：3 位大写字母，默认 `CNY`
- `interval_minutes`：≥ 1 的整数，默认 `30`
- `webhook_url`：可空，非空时仅允许 `http/https`，长度 ≤ 2048
- `active`：0/1 或布尔值，默认 1

## Mock 数据源说明

`MockPriceProvider` 以 `${origin}-${destination}-${departDate}-${cabin}-${todayKey}` 为种子，经确定性哈希 + `mulberry32` 伪随机生成 400–2000 元基准价；每次调用在基准价的 `[0.6, 1.5]` 倍区间内生成确定性波动的报价，并返回航司、航班号与起飞时间。相同种子、相同调用次数的两个独立实例产出完全一致，便于演示和测试复现。

接入真实数据源：新增实现 `fetchQuote({ origin, destination, departDate, cabin }) => Promise<{ price, airline, flightNo, departTime }>` 的 Provider，并在 `server/providers/index.js` 中注册，启动时通过 `PRICE_PROVIDER=<名称>` 切换，上层服务无需改动。

## Webhook 请求体

触发提醒且任务配置了 `webhook_url` 时，向该地址 `POST` JSON（超时 5 秒）：

```json
{
  "event": "price_alert",
  "monitor": {
    "id": 1,
    "origin": "PEK",
    "destination": "SHA",
    "depart_date": "2027-06-15",
    "cabin": "economy",
    "target_price": 800,
    "currency": "CNY"
  },
  "price": 680,
  "target_price": 800,
  "message": "PEK→SHA 2027-06-15 价格 CNY 680 已低于目标价 CNY 800",
  "triggered_at": "2026-12-31T10:00:00.000Z"
}
```

推送成功（HTTP 2xx）`alert.notified = 1`，失败仅记录日志并置 `notified = 0`，不影响快照写入与其他流程；未配置 Webhook 时 `notified = 1`。

## 测试

```bash
cd flight-monitor
npm test
```

使用 Node 原生 `node:test` + `node:assert/strict`，共 42 个用例，覆盖日期工具、数据库 schema/外键级联、任务校验与 CRUD、REST API、Mock 数据源、Webhook 通知、抓取比价提醒链路、调度器与并发防重、前端静态契约与语法检查。

## 目录结构

```
flight-monitor/
├── server/
│   ├── index.js                 # 入口：Express、静态资源、启动调度器
│   ├── config.js                # 端口、数据源选择、默认间隔等配置
│   ├── db.js                    # SQLite 初始化与建表
│   ├── routes/monitors.js       # 监控任务 API
│   ├── routes/alerts.js         # 提醒 API
│   ├── services/monitorService.js   # 任务 CRUD 与校验
│   ├── services/priceService.js     # 抓取 → 入库 → 比价 → 触发提醒
│   ├── services/scheduler.js        # 到期任务轮询与并发防重
│   ├── services/notifier.js         # 站内记录 + Webhook 推送
│   ├── providers/index.js           # 按配置选择数据源
│   ├── providers/mockProvider.js    # 可复现的模拟价格源
│   └── utils/date.js                # 日期口径工具
├── public/
│   ├── index.html               # 任务列表 + 新建/编辑 + 详情
│   ├── app.js
│   └── style.css
├── tests/                       # node:test 单元测试与 API 测试
├── data/                        # 运行时生成的 SQLite 文件（gitignore）
├── package.json
└── README.md
```

## 已知限制

- 单用户本地/内网演示，不做注册登录与多租户隔离
- 价格数据源为 Mock，不接入真实航司/OTA；币种为单币种（默认 CNY）
- 单进程 + SQLite，不做水平扩展；快照每个任务保留最近 200 条
- 通知渠道为站内记录 + Webhook，不含邮件/短信
- 代码仓（GitHub `test-repo-A`）本次缺少平台访问凭据无法推送，本目录代码暂存于交付仓，待凭据恢复后回补代码仓
