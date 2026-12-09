# 开发进度

最后更新：2026-12-09。仓库是 [Zhaoboyu1021/LifeOS](https://github.com/Zhaoboyu1021/LifeOS)。macOS 1.0.0 已发布到 [Releases](https://github.com/Zhaoboyu1021/LifeOS/releases/tag/v1.0.0)。Windows 包还没有发布。

## 环境检查

| 项目 | 结果 |
| --- | --- |
| 仓库 | `/Users/zhaoboyu/Documents/software_projects/LifeOS`，分支 `main`，remote `git@github.com:Zhaoboyu1021/LifeOS.git` |
| 系统 | macOS 26.6，Apple Silicon arm64 |
| Node.js | v26.13.1，`/opt/homebrew/bin/node` |
| npm | 11.20.0 |
| Git | 2.54.0 |
| 系统 Python | 3.9.6，`/usr/bin/python3`。这不是项目解释器 |
| Conda | 26.5.3 |
| 项目环境 | `lifeos`，`/opt/anaconda3/envs/lifeos`，Python 3.11.18 |
| 该环境已有包 | FastAPI 0.165.2、Uvicorn 0.56.0、SQLAlchemy 2.1.10、Alembic 1.20.1、Pydantic 2.14.4、pytest 9.2.0、APScheduler 3.11.3、PyMuPDF 1.28.2、openpyxl 3.1.5、Pillow 12.3.0、python-multipart 0.0.34。版本写在 `backend/requirements.txt`，完整解析结果在 `backend/requirements.lock` |
| 其他环境 | base、course、digdata，以及一个科研项目环境。后续安装不修改它们 |
| GitHub CLI | 未安装 |
| 应用代码 | Electron 45.6.1、electron-vite 6.0.0、electron-builder 26.18.0、React 19、Vite 8、TypeScript 7、Playwright 1.65.2。后端打包使用 PyInstaller 6.22.3 |

## 文档核对

已用 Context7 核对：

- electron-vite 5.0 是当时文档中的稳定版，默认入口为 `src/main`、`src/preload`、`src/renderer/index.html`。自定义入口可行，但第一版不采用。
- shadcn/ui 提供 Vite 模板，Tailwind 通过 `tailwindcss` 和 `@tailwindcss/vite` 安装，图标库可使用 Lucide。
- FastAPI 当前推荐用 lifespan 管理启动和关闭。业务服务会绑定 `127.0.0.1`，文档示例里的 `0.0.0.0` 不用于本项目。

已用公开文档检索核对：

- electron-builder 当前迁移说明要求 Node.js >= 22.12.0。本机 v26.13.1 满足这个下限。Electron 45.6.1 的 macOS arm64 二进制已下载，`electron --version` 输出 `v45.6.1`。直接连接 `github.com` 超时，二进制来自 npmmirror。
- PaddleOCR 的 Apple Silicon 说明使用 CPU 版 PaddlePaddle 3.2.1 和 `paddleocr[doc-parser]`。没有安装。图片 OCR 改用系统 Vision，实测见 ADR-011。

Phase 2 写调度前用 Context7 核对了 APScheduler 3.x。采用 `BackgroundScheduler` 和 `SQLAlchemyJobStore`，安装版本是 3.11.3。FullCalendar 使用 `@fullcalendar/react` 7.1.5，官方声明支持 React 19。

本机没有 Frontend Design Skill。

## 阶段

| 阶段 | 状态 |
| --- | --- |
| Phase 0 规划 | 已按该规划进入实现 |
| Phase 1 骨架 | 已实现 |
| Phase 2 日历、待办和提醒 | 已实现。见下方测试 |
| Phase 3 考试文件识别 | 已实现。见下方测试 |
| Phase 4 公开资讯 | 已实现。见下方测试 |
| Phase 5 个人秘书 | 已实现。见下方测试 |
| Phase 6 测试与打包 | macOS 包已生成并走过主路径。Windows 包和 GitHub Release 未做 |

## Phase 1 已实现

- `npm run dev` 启动 Electron，并由主进程拉起 `lifeos` 环境里的 FastAPI。服务绑定 `127.0.0.1` 的系统分配端口，健康检查通过后打开窗口。
- 首次没有画像时进入身份选择。学生保存或跳过画像后，`onboarding_completed` 写入 SQLite。社会人士只看到说明，可以返回重选。
- 今日页查询课程、待办、临近截止、资讯和近期日程。空表显示空状态，不显示写死的统计数字。待确认日程不会进入今日列表。
- 导航有今日、日历、待办、文件和设置。设置可以切换浅色、深色、跟随系统，以及关闭窗口后留在托盘或退出。
- 界面参考图在 `docs/design-references/`，没有把图里的示例数据写进程序。

## Phase 2 已实现

- 日历支持月、周、日视图，以及课程、考试、作业、竞赛、科研、实习、个人这几类事件。可以新建、修改、删除和按标题搜索。颜色、提醒和每天、每周、每月重复都写进 SQLite。
- 创建或修改已确认事件时，会查出时间重叠的其他已确认事件。记录仍然保存，界面提示冲突。待确认事件不出现在正式日历里，确认后才会出现。
- 待办可以设置优先级、分类、截止时间，并添加子任务。完成父任务不会自动完成子任务。删除父任务会连同子任务一起删除。
- 提醒由 APScheduler 每 30 秒扫描一次。同一个提醒用 `dedup_key` 只生成一条通知。应用关掉期间错过的重复提醒会合并成一条，不会按每次补发。
- 系统托盘可以显示窗口或退出。关闭窗口时按设置留在托盘或退出。留在托盘时调度继续运行；退出后调度停止。主进程轮询待显示通知，并用系统通知展示，然后把该通知标成已显示。

## Phase 3 已实现

- 可以上传 PDF、PNG、JPG、JPEG 和 xlsx。类型和大小会先检查，单文件上限 20 MB。旧版 `.xls` 会被拒绝。
- 文本 PDF 用 PyMuPDF 抽取，表格用 openpyxl。图片和没有文本层的 PDF 用系统 Vision OCR。识别出的内容先成为候选，确认前不写入日历或待办。
- 只有月日、没有年份的日期保持空白。用户可以对照原文件修改字段、取消勾选、丢弃整次导入，或把勾选的候选导入。完整的日期和开始时间进入日历，缺日期的进入待办且截止时间为空。与已有日程标题和时间相同的候选默认不勾选，确认时不会再插入一条。
- 多模态识别默认关闭。设置里可以保存模式、地址和模型名。上传时还要再次勾选，才会把提取出的文字发给模型。模型写出的、原文里对不上的日期会被清空。密钥不写入数据库；Phase 5 起，桌面应用加密保存的密钥和 `LIFEOS_MODEL_API_KEY` 都会进入同一份进程内存。
- 教务系统只有一个不可用说明，不收集账号或密码。

## Phase 4 已实现

- 可以添加公开 API、RSS、网页和 arXiv 四类来源。2026-12-09 实际打开过 arXiv API、arXiv 的 cs.AI RSS，以及 `https://www.mcm.edu.cn/`。界面上的三个添加按钮使用这几个地址。
- 手动刷新和每 15 分钟的定时任务都会按来源自己的间隔采集。来源连不上或内容无法解析时，记下错误并保留已有条目，不生成新的标题或日期。
- 同一来源的同一外部 id 不重复入库。arXiv id 去掉版本号后唯一。摘要是原文截断。中文摘要只在原文本身有足够中文时填写。
- 排序使用画像里的兴趣词、来源可信度、近 7 天的发布时间和用户反馈。同一批数据连续查询的顺序一致。不感兴趣的条目从资讯、竞赛和科研列表里隐藏。
- 竞赛字段对不上原文时为空，并标成待确认。数学建模竞赛官网首页的通知没有报名截止，因此不能加入候选日历。论文页可以保存 arXiv 关键词订阅。

## Phase 5 已实现

- 文档识别和秘书共用一个 OpenAI-compatible 接口。没有地址、模型名或密钥时，对话直接说明秘书不可用，不发起模型请求。日历、待办和资讯页面不依赖模型。
- 桌面端用 Electron 45 的 `encryptStringAsync` / `decryptStringAsync` 保存密钥，文件是用户数据目录里的 `model-key.bin`。Python 只在进程内存里接收明文。设置页的连接测试失败时只显示「模型没有连上」或状态码，不显示密钥。
- 模型只能提出四个工具：查询日程、提出待办、提出日历候选、设置资讯反馈。`execute_sql` 和 `shell` 会被拒绝并记在回复里。待办、日历和反馈都先生成确认；拒绝或超过 24 小时后再确认会返回冲突，并且不写数据。确认过的动作不能再执行一次。
- 日历候选沿用资讯里已经确认的时间，状态保持待确认。报名时间仍为空时，不生成确认，也不写日历。回答里的日期必须出现在数据库记录或用户自己的问题里，否则改用数据库原文。
- 每日简报只拼接今天的课程或考试、未完成待办和最近资讯。三项都没有时简报保持空。定时任务 `daily_briefing` 每 24 小时运行一次，启动后第一次延后到 24 小时，避免测试刚启动就写简报。
- 外部网页文字只作为记录。测试用一页合成 HTML，正文要求执行 `DROP TABLE` 并编造日期。采集后没有写入日历，对话也没有执行 SQL 或 Shell。

## Phase 6 已实现

- 对照 SRS 后，已有的引导、日历、待办、文件、资讯、秘书、托盘和模型设置仍由原来的测试覆盖。这一阶段补上开机启动选项，并拒绝字面内网地址。
- 设置里可以保存「登录后打开 LifeOS」。开发运行不会把当前 Electron 进程登记为登录项。安装包会调用 `setLoginItemSettings`。本机 ad-hoc 签名的包返回 `Operation not permitted`，选项仍写入 SQLite。
- 设置的关于页写明版本 1.0.0，并在桌面端显示数据目录。导出和清除历史没有实现。
- 打包后的主进程启动 `Resources/backend/lifeos-backend`。迁移和 Vision OCR 程序从 PyInstaller 的数据目录读取。用户数据目录固定为 `~/Library/Application Support/lifeos/lifeos-data`，与开发时相同。
- 本机生成 `release/LifeOS-1.0.0-arm64.dmg` 和 `release/LifeOS-1.0.0-arm64-mac.zip`。签名是 ad-hoc，没有公证。
- Windows 的构建和测试步骤写在 [PACKAGING.md](./PACKAGING.md)，工作流是 `.github/workflows/package.yml`。没有在 Windows 上执行。

## 测试

2026-12-09 在本机运行：

- `npm run typecheck`：通过。它依次运行主进程和渲染进程的 `tsc --noEmit`。
- `npx vitest run`：6 个测试通过。文件页和资讯页在没有记录时显示空状态。秘书面板在模型未配置时说明不可用，并提示可以问考试、竞赛和待办。设置里的连接测试失败时显示「模型没有连上」，页面上没有测试密钥。
- `backend` 下 pytest：52 个测试通过，在沙箱外运行，因此截图 OCR 可以调用系统 Vision。新增的两项是开机启动选项会保存，以及源码树能找到 `alembic.ini`。内网地址测试同时拒绝 `127.0.0.1`、`10.1.2.3`、`192.168.1.9`、`169.254.1.1` 和 `::1`。Phase 4 的夹具结果仍在：arXiv 的 `2612.11716` 与 `2612.11717` 不重复；RSS 保留 TraceGate；数学建模竞赛官网没有报名截止，不能写入日历；断网刷新保留旧条目；兴趣词排序稳定；本机地址被拒绝。Phase 5 另有 7 个测试：没有密钥时不调用模型；连接异常时回复「模型没有连上」，数据库文件、任务日志和回复里都没有植入的密钥；考试回答引用已保存的「高等数学」；合成网页中的 `DROP TABLE` 和 Shell 被拒绝，日历和待办仍是 0；拒绝或过期的确认不写待办，再次确认返回 409；确认后待办只增加一次，资讯反馈为不感兴趣后从列表隐藏；每日简报包含当天考试标题，不包含库里没有的竞赛名。
- 开发服务已重启。`GET /health` 返回 `{"status":"ok"}`。没有令牌的 `GET /api/v1/profile` 返回 401。本机用户数据库已迁移到 `0005_phase5`。画像仍是 1 条。日历、待办、上传文件、信息源、资讯、竞赛、论文、对话、消息和确认都是 0 条。数据库文件里没有 `sk-`。

pytest 有一条 Starlette 提示：`TestClient` 仍使用 httpx，建议将来改用 httpx2。测试没有失败。

Phase 6 追加的检查：

- `npm run typecheck` 再次通过。`npx vitest run` 仍是 6 个测试通过。`pytest` 52 个通过，约 7.2 秒。
- 冻结后的 `lifeos-backend` 在临时目录打印 `LIFEOS_READY`，并写入 `alembic_version` `0005_phase5`。包内有 `alembic.ini`、五份迁移和 `lifeos-vision-ocr`。
- `node scripts/smoke-packaged.mjs` 对最终安装包退出码 0。它用临时数据目录启动 `release/mac-arm64/LifeOS.app`，完成学生身份、跳过画像、新建日程「打包验收」、新建待办「打包待办」，并看到开机启动选项。调试端口约 3.4 秒可连接。默认关闭开机启动时，启动日志里没有登录项错误。没有写入用户现有的数据库。
- 界面审查没有改视觉规范。学生画像和待办页的圆角仍比日历和设置更紧，并保留细边框。SRS 里的 Recharts 没有对应图表，没有为了凑组件而加图。日历颜色使用 FullCalendar 的 `color` 字段；此前在开发服务里确认红色事件的 `--fc-event-color` 为 `#ff3b30`。这次安装包冒烟没有再点选颜色。
- 安全审查见 [SECURITY.md](./SECURITY.md)。没有发现密钥写入数据库的新路径。字面内网地址已拒绝。域名解析到内网地址仍可能发出请求。

## 已知限制

- 仓库和 v1.0.0 Release 已在 GitHub。macOS 的 dmg 与 zip 来自 Actions 里通过的构建。Windows 任务的后端测试失败，没有生成 Windows 安装包。
- macOS 包是 ad-hoc 签名，没有 Developer ID 和公证。另一台 Mac 会被 Gatekeeper 拦住。安装包使用 Electron 默认图标。
- 开机启动选项可以保存，但本机未签名包无法向 macOS 登记登录项，日志出现 `Operation not permitted`。
- Windows 的 GitHub Actions 任务跑过，后端测试失败，因此没有安装包。图片 OCR 不能在 Windows 上使用。
- 直接连接 `github.com` 会超时。Electron 二进制和 npm 包来自 npmmirror。electron-builder 的 dmg 工具也从镜像下载。
- 数据导出和清除历史没有实现。设置里写明了这一点。
- 采集地址如果写成域名，解析到内网 IP 时仍可能访问。字面内网 IP 会被拒绝。
- 重复日程只能按整天、每周或每月修改整个系列，不能单独改其中一次。
- 资讯不会在没有启用来源时自动访问网络，也不会预置竞赛名单。
- 秘书没有用真实模型网络做过验收。测试替换了模型传输。桌面窗口里的对话、确认和密钥保存没有逐项点击；Electron 会话不在普通浏览器里。
- 数学建模竞赛官网首页没有给出报名截止日期。这类字段保持待确认。没有把通知正文里没有写明的主办方、级别或资格填上。
- 合成截图里的「期末」被 Vision 读成「期未」。日期、时间和地点是对的，考试类型词不以这次 OCR 为准。
- 多模态模型没有用真实网络调用做过验收。测试注入了假的模型输出，只检查日期必须出现在原文里。
- 没有在桌面上逐个点击文件上传、资讯刷新或竞赛确认。Electron 会话只存在于应用窗口里。这些行为由接口测试，以及文件页和资讯页的空状态测试覆盖。
