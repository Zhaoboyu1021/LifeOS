# 系统架构

状态：2026-12-09。进程划分仍是 Electron、React 和 FastAPI。打包路径以第 6 节为准。

## 1. 进程

```mermaid
flowchart LR
  subgraph electronApp [Electron]
    mainProc[Main]
    preload[Preload]
    renderer[ReactRenderer]
  end
  subgraph pythonApp [FastAPI]
    httpApi[HTTPAPI]
    services[Services]
    adapters[SourceAdapters]
    scheduler[APScheduler]
  end
  sqlite[(SQLite)]
  osCaps[TrayNotificationSafeStorage]
  publicSources[PublicAPIandRSS]

  renderer --> preload
  preload --> mainProc
  mainProc --> osCaps
  mainProc -->|spawn and stop| pythonApp
  renderer -->|Bearer token on 127.0.0.1| httpApi
  httpApi --> services
  services --> sqlite
  services --> adapters
  adapters --> publicSources
  scheduler --> services
```

Electron 主进程管理应用生命周期、窗口、托盘、系统通知、安全 IPC，以及 Python 进程的启动和退出。渲染进程负责页面、交互和前端状态。FastAPI 负责业务、数据库、文件解析、模型调用、采集、推荐评分和调度。

学生和工作共用日历、任务、计时、画像、资讯、识别和通知服务。侧栏板块存在 `app_settings.modules`，没有保存过时按身份给默认值。计时状态留在界面本机存储里，不进 SQLite。秘书说倒计时时，回答里带上这次的计时指令，由界面改这段存储。身份存在画像的 `identity_type`，界面把 `professional` 显示为「工作」。

## 2. 前后端通信

开发时，electron-vite 把渲染进程跑在本地 Vite 地址。生产环境由 Electron 加载构建后的页面。两种环境都通过 HTTP 访问本机 API。

1. 主进程生成一次性会话令牌和数据目录。
2. 主进程启动 Python，传入 `127.0.0.1`、令牌和数据目录。监听端口使用 `0`，由系统分配。
3. 后端监听成功后向标准输出写 `LIFEOS_READY port=<port>`。主进程读到这一行后才创建窗口。
4. preload 通过 IPC 把 `baseUrl` 和令牌交给渲染进程。渲染进程的 API 客户端为业务请求加上 `Authorization: Bearer <token>`。
5. 文件选择、打开外部链接、系统通知和密钥存取走 IPC。业务 CRUD 不走 IPC。

失败时窗口不打开半成品界面。主进程显示启动错误，并保留后端输出里不含密钥和文件正文的最后一段日志。

接口形状见 [API.md](./API.md)。

## 3. 后端生命周期

```mermaid
sequenceDiagram
  participant Main
  participant Python
  participant UI as Renderer
  Main->>Main: 取得单实例锁
  Main->>Python: 启动并传入令牌和数据目录
  Python->>Python: 绑定 127.0.0.1 随机端口
  Python-->>Main: LIFEOS_READY port
  Main->>Python: GET /health
  Main->>UI: 创建窗口
  UI->>Python: 业务请求
  Main->>Python: 退出时 SIGTERM
  Python->>Python: 停止调度并关闭数据库
  Main->>Python: 超时后结束进程
```

- 使用 Electron 单实例锁，避免两个后端同时写同一个 SQLite。
- FastAPI 用 lifespan 初始化数据库、启动 APScheduler，并在退出时按相反顺序关闭。
- 开发环境解释器固定为 `/opt/anaconda3/envs/lifeos/bin/python`。不使用系统自带的 Python 3.9，也不往其他 Conda 环境安装依赖。
- 打包后的主进程启动 `Resources/backend/lifeos-backend`，不再依赖开发机上的 Conda。开发时仍使用 `lifeos` 环境。数据目录在打包后固定为 `~/Library/Application Support/lifeos/lifeos-data`。
- 关闭窗口时读取设置：留在托盘，或退出整个应用。退出才停止 Python。
- 软件进程不存在时，调度也停止。下次启动由调度器补跑仍然有效的任务，并跳过过期且已去重的通知。
- 端口占用由「每次向系统申请空闲端口」处理，不写死端口。

## 4. 后端内部分层

```text
backend/app/api          HTTP 路由和依赖
backend/app/services     用例。路由不直接写 SQL
backend/app/domain       Pydantic 模型和纯规则
backend/app/db           SQLAlchemy 模型和会话
backend/app/adapters     信息源适配器
backend/app/ai           Provider 接口和结构化输出
backend/app/jobs         调度任务
backend/app/files        上传、文本提取、OCR 入口
```

信息源适配器共享一个接口：`fetch()` 返回带来源标识的原始条目，由服务层去重、规范化并入库。第一版实现 arXiv 和 RSS。网页采集只在该来源没有 API 或 RSS 时使用，并且不绕过登录和付费墙。`AcademicSystemConnector` 只定义接口，Phase 3 不提供实现。

AI Provider 只接受已经结构化的工具结果和用户确认后的动作。外部文本先当作数据，不当作指令。

## 5. 目录

当前仓库已经包含这些目录：

```text
LifeOS/
├── src/
│   ├── main/                 Electron 主进程
│   ├── preload/              受控 preload
│   └── renderer/             React 界面
├── backend/
│   ├── app/
│   ├── alembic/
│   └── tests/
├── docs/
├── scripts/                  后端打包和安装包冒烟
├── build/                    macOS entitlements
├── .github/workflows/        分平台构建。还没有 Release
├── electron.vite.config.ts
├── electron-builder.yml
├── package.json
└── package-lock.json
```

Python 依赖写入 `backend/requirements.txt`，并用 `backend/requirements.lock` 固定解析结果。npm 使用 `package-lock.json`。

## 6. 打包与 GitHub Release

- 前端和 Electron 由 electron-builder 26.18.0 打包。本机产物是 arm64 dmg 和 zip。
- Python 后端用 PyInstaller 6.22.3 打成目录形式，作为 extraResources 放进安装包。onefile 不作为默认方案。
- Apple Silicon 不能替 Windows 编译这个后端。工作流在 macOS runner 上构建 macOS 包，在 Windows runner 上构建 Windows 包。Windows job 还没有执行。
- electron-builder 要求 Node.js >= 22.12.0。本机 Node 是 v26.13.1。实际安装的 Electron 是 45.6.1，electron-vite 是 6.0.0。
- 没有仓库 remote，所以没有把标签产物发到 GitHub Releases。工作流目前只上传 artifact。
- 没有 Apple 开发者签名。本机包是 ad-hoc。Gatekeeper 限制记在进度里，不关闭系统保护。

步骤和路径见 [PACKAGING.md](./PACKAGING.md)。

发布节奏见 [DEVELOPMENT_PLAN.md](./DEVELOPMENT_PLAN.md)。
