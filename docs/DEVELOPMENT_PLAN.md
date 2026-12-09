# 开发计划

状态：仓库 [Zhaoboyu1021/LifeOS](https://github.com/Zhaoboyu1021/LifeOS) 已创建。v1.0.0 的 macOS 安装包已发布。Windows 包还没有。

## 版本管理

- 每个得到确认的里程碑做一次 Git 提交。提交说明写为什么改。
- 不使用 force push、硬重置，也不跳过检查。
- 可运行、可安装且验收通过的版本打注释标签，并由 GitHub Actions 发布到 GitHub Releases。
- Release 说明列出该版本实际包含的需求和已知限制。
- 计划标签：Phase 1 为 `v0.1.0`，Phase 2 为 `v0.2.0`，Phase 3 为 `v0.3.0`，Phase 4 为 `v0.4.0`，Phase 5 为 `v0.5.0`，Phase 6 为 `v1.0.0`。某阶段未通过验收就不发对应 Release。

本机目前没有 `gh`，仓库没有 remote，也还没有任何提交。确认规划后，先建立 GitHub 仓库；第一个 Release 等到 `v0.1.0` 验收通过。

## Phase 0 环境与规划

已完成检查，详见 [PROGRESS.md](./PROGRESS.md)。本阶段的交付就是这组文档。验收标准是：文档覆盖需求、架构、通信、生命周期、目录、数据库、接口、界面、阶段验收、风险、外部依赖和文档维护方式，并且没有把未实现功能写成已完成。

## Phase 1 可运行骨架 `v0.1.0`

任务：

- 在现有 `lifeos` 环境安装后端依赖，在项目内安装 Electron 栈并写锁文件。
- 按 [ARCHITECTURE.md](./ARCHITECTURE.md) 建立主进程、preload、渲染进程和 FastAPI。
- 打通启动、健康检查、会话令牌和退出。
- 完成欢迎页、身份选择、学生画像持久化和再次启动直达工作台。
- 主界面只有已经能工作的导航。今日页对空数据库显示空状态。
- 社会人士说明页可返回。

验收：

- `npm run dev` 打开窗口，重启后画像仍在。
- 今日页没有写死的计数。
- TypeScript 检查、后端测试和前端测试通过。
- 后端拒绝没有令牌的业务请求，并且不监听非回环地址。

## Phase 2 日历、待办和调度骨架 `v0.2.0`

任务：日历三种视图，事件 CRUD、搜索、颜色、提醒、重复和冲突提示；待办及子任务；候选事件确认；托盘和关闭窗口行为；APScheduler 持久化、任务日志、通知去重；启动后补跑。

验收：创建的事件和任务重启后仍在；未确认候选不出现在正式日历；同一提醒不重复弹出；调度器停止后不再产生新通知。相关测试通过。

Phase 2 写调度前已用 Context7 核对 APScheduler 3.x 的 `SQLAlchemyJobStore`。实现使用 APScheduler 3.11.3，见 ADR-010。

## Phase 3 文件识别 `v0.3.0`

任务：上传校验、PyMuPDF、表格、OCR 小规模验证、候选编辑和批量导入、导入记录。预留 AcademicSystemConnector 空接口。

验收：文本 PDF 能抽出真实字段；模糊年份不会被自动补上；用户取消勾选的行不会入库；损坏文件有错误状态。OCR 方案以当时的实测为准，并回写 ADR-007。

Phase 3 已实现。文本 PDF、xlsx 和截图都先在本地解析。图片 OCR 使用系统 Vision，实测见 ADR-011，没有安装 PaddleOCR。候选在确认前不写入日历。没有年份的日期保持空白。多模态调用需要设置、环境变量密钥和当次上传授权。教务系统连接仍是空接口。

## Phase 4 公开资讯 `v0.4.0`

任务：信息源、arXiv、RSS、手动刷新、去重、竞赛和论文结构、规则排序、收藏和反馈。

验收：断网刷新不会制造假条目；同一 arXiv id 不重复；未确认的报名时间在界面上是待确认而不是一个具体日期。采集测试使用公开接口的固定夹具，不依赖现场网络才能通过单元测试。

Phase 4 已实现。已核对的来源是 arXiv API、arXiv RSS 和数学建模竞赛官网。夹具和空字段规则见 ADR-012。竞赛、科研和资讯页面会标出来源失败，并保留上一次的条目。

## Phase 5 AI 秘书与主动简报 `v0.5.0`

任务：Provider、结构化输出、受控工具、确认动作、每日简报、反馈影响排序。密钥走 safeStorage。

验收：助手回答中的考试和竞赛能在数据库中找到；工具不能执行任意 SQL 或 Shell；拒绝确认后不写日历；日志和数据库没有 API Key。未配置模型时，秘书说明自己不可用，其他本地功能仍可用。

Phase 5 已实现。密钥、工具白名单、确认和简报见 ADR-013。没有用真实模型网络做过验收。

## Phase 6 打包与发布 `v1.0.0`

任务：异常路径、性能、安全复查、Electron 端到端、macOS 与 Windows 构建、GitHub Release。

验收：干净的 macOS 包可以完成画像、日历和待办的主路径；Windows 包在 Windows runner 上构建成功；Release 说明与 `PROGRESS.md` 一致。

Phase 6 已在本机用临时数据目录跑通 macOS 包的画像、日历和待办主路径。包是 ad-hoc 签名，没有公证。Windows 步骤和工作流已写好，还没有在 Windows runner 上执行。没有 GitHub Release，因此 Release 说明还不能和进度文档对照发布。详情见 [PROGRESS.md](./PROGRESS.md) 和 [PACKAGING.md](./PACKAGING.md)。

## 每阶段结束时

更新 [PROGRESS.md](./PROGRESS.md)。若架构有变化，追加 [DECISIONS.md](./DECISIONS.md)。不提前实现下一阶段的功能。

## 技术风险

| 风险 | 处理 |
| --- | --- |
| Node.js 26 上 Electron 45.6.1 arm64 二进制可以运行。`github.com` 直连超时，下载走了 npmmirror | 后续 Electron 相关安装继续使用该镜像。Electron 运行时自带 Node，与系统 Node 不是同一个 |
| shadcn 文档以独立 Vite 配置为例，本项目配置在 electron-vite 的 renderer 段 | Phase 1 按官方 Vite 插件方式接入，并用 Context7 核对 |
| APScheduler 4 改写了调度接口 | Phase 2 使用已核对的 3.11.3 `SQLAlchemyJobStore`，见 ADR-010 |
| PaddleOCR Apple Silicon 官方路径是较重的 `doc-parser` | 未安装。图片 OCR 改用系统 Vision，合成截图的实测写在 ADR-011 |
| PyInstaller 产物不能在 macOS 上交叉编译成 Windows 后端 | `.github/workflows/package.yml` 把 macOS 和 Windows 分成两个 job。Windows job 还没有跑过 |
| 没有 Apple 签名证书 | 本机包使用 ad-hoc 签名。Gatekeeper 限制写在进度里，不关闭系统保护 |
| 同一用户的其他本地进程可能读到会话令牌 | 令牌只在内存和进程环境中，不写日志和数据库。业务数据仍要令牌 |
| FullCalendar 与 React 19 | 使用 `@fullcalendar/react` 7.1.5。它声明支持 React 19，月、周、日视图从该包的子路径引入 |
| 本机没有 `gh`，仓库没有 remote | 确认规划后再创建 GitHub 仓库。第一个 Release 是 `v0.1.0` |

## 需要提供的外部信息

Phase 0 到 Phase 2 不需要模型 API Key。arXiv 和公开 RSS 不需要密钥。

Phase 5 之前，在软件设置里提供 OpenAI-compatible 的 Base URL、模型名和 API Key。密钥只进入本机安全存储，不发到聊天或 Git。没有这三项时，本地日历、待办和文件功能仍按计划开发。

如果后面要跟踪某个学校的通知，提供该通知的公开 RSS 或官方 API 地址。不提供教务系统账号。

GitHub Release 需要一个仓库所有者和仓库名。当前还没有创建。

不在未获确认时调用付费 API、创建云资源或使用外部账号。

## 文档维护

| 时机 | 更新 |
| --- | --- |
| 确认规划 | `PROGRESS.md` 把 Phase 0 改为已确认 |
| 每个阶段结束 | `PROGRESS.md` 写实际命令结果、通过的需求和未解决问题 |
| 接口或表结构变化 | 同步 `API.md`、`DATABASE.md`，并增加 Alembic 迁移 |
| 架构变化 | 追加 `DECISIONS.md`，修改 `ARCHITECTURE.md` |
| 需求变化 | 修改 `SRS.md` 编号，不重排已有编号 |
| 发布 | Release 说明与 `PROGRESS.md` 使用同一份已实现范围 |

文档只描述仓库里真实存在的行为和已经跑过的检查。规划中的内容保持「未实现」。
