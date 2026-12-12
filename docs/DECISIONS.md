# 架构决策

状态：ADR-001 至 ADR-014 已按对应阶段落地。没有 GitHub Release。

## ADR-001 本地优先的三进程结构

Electron 负责窗口、托盘、通知和进程生命周期。React 负责界面。FastAPI 负责业务、数据库、文件、采集和调度。SQLite 存在本机用户数据目录。第一版不部署远程服务器。

## ADR-002 使用 electron-vite 的默认目录

electron-vite 5 的默认入口是 `src/main`、`src/preload` 和 `src/renderer/index.html`。按这个目录搭建，避免为了把界面放到 `frontend/` 而改入口配置。FastAPI 放在 `backend/`。规则 `frontend.mdc` 因此匹配 `src/renderer/**`。

来源：electron-vite 文档的 Project Structure。Phase 1 安装到的版本是 electron-vite 6.0.0，默认入口和 `ELECTRON_RENDERER_URL` 仍然适用。

## ADR-003 渲染进程直接调用本机 HTTP

预加载脚本只提供会话地址、令牌，以及文件选择、通知、托盘等系统能力。资讯、日历和待办等业务请求由渲染进程发给 `127.0.0.1`，不把每个请求再包一层 IPC。

## ADR-004 会话令牌和回环地址

主进程为每次后端启动生成会话令牌，只通过环境传给 Python 进程，再经受控 preload 交给界面。除健康检查所需的最小响应外，业务接口都要校验 `Authorization: Bearer`。服务绑定 `127.0.0.1`。端口由操作系统分配，后端在监听成功后向标准输出写一行就绪信息。

## ADR-005 密钥只留在操作系统安全存储

模型 API Key 由 Electron `safeStorage` 加密后保存在主进程可访问的位置。Python 只在内存中接收解密后的密钥。SQLite、日志、Git 和错误提示里不出现密钥。Phase 1 不实现模型设置；落地前再用 Context7 核对当前 Electron 的 `safeStorage` API。

## ADR-006 规则评分，不用推荐模型或 Agent 框架

第一版用画像、关键词、时间、来源可信度和反馈做可解释评分。AI 调用使用一个 OpenAI-compatible Provider 和 Pydantic 结构化输出。不引入多 Agent 框架。

## ADR-007 文件识别先文本，OCR 到 Phase 3 再做小规模验证

PDF 优先 PyMuPDF 文本提取。官方 PaddleOCR Apple Silicon 说明使用 CPU 版 PaddlePaddle 3.2.1 和 `paddleocr[doc-parser]`，这是较重的文档解析模型。Phase 3 没有安装它。图片和扫描件改用系统 Vision，实测见 ADR-011。识别不了的字段保持空白。

## ADR-008 可安装版本发布到 GitHub Releases

日常用 Git 提交。只有通过该阶段验收、并且实际可运行的版本才打标签并发布 GitHub Release。macOS 与 Windows 安装包在各自系统上构建，不在 Apple Silicon 上交叉编译 Python 后端。Release 说明只写已经实现的行为。

当前仓库没有提交，也没有 remote。本机没有 `gh`。创建仓库和发布流程等到规划确认后、并且有可运行版本时再做。

## ADR-009 演示数据与用户数据隔离

需要课堂演示数据时，使用单独的 SQLite 文件和明确的 Demo 标记。默认连接用户数据文件。界面上的数字只能来自当前打开的数据库。

## ADR-010 调度使用 APScheduler 3.11 的 SQLAlchemy job store

2026-12-09 用 Context7 核对了 APScheduler 3.x 文档。`BackgroundScheduler` 配合 `apscheduler.jobstores.sqlalchemy.SQLAlchemyJobStore`，任务表由 job store 自己创建。本机安装的是 APScheduler 3.11.3，和项目里的 SQLAlchemy 2.1.10 可以一起运行。APScheduler 4 改写了调度接口，这一版不使用它。

产品自己的 `scheduled_jobs` 和 `job_logs` 记录任务名称、上次运行和日志。APScheduler 的 `apscheduler_jobs` 只负责进程重启后把 `scan_due` 找回来。提醒是否已经发送，以 `reminders.dedup_key` 和 `notifications.dedup_key` 为准。调度器跟着 FastAPI 进程启动和关闭；窗口留在托盘时后端继续跑，从托盘退出后调度停止。

重复日程保存 `FREQ=DAILY`、`FREQ=WEEKLY` 或 `FREQ=MONTHLY`。查询时按时间范围展开，不把每一次都写成独立记录。编辑重复日程会修改整个系列。

## ADR-011 图片和扫描件使用系统 Vision

2026-12-09 用一张合成 PNG 实测。图片使用 `/Library/Fonts/Arial Unicode.ttf`，文字是「2026年12月20日 09:00-11:00 高等数学 期末考试 地点：A301」。`swiftc` 把 `backend/app/files/vision_ocr.swift` 编译到数据目录的 `cache/lifeos-vision-ocr`，这个二进制不提交。

在命令沙箱里，Vision 请求失败，接口记下「OCR 失败」，没有候选，也没有补日期。同一张图在沙箱外识别成功：日期 `2026-12-20`，开始 `09:00`，结束 `11:00`，地点 `A301`，标题里有「高等数学」。字形「期末」被读成「期未」，所以考试类型词不作为这次 OCR 的验收条件。

文本 PDF 使用 PyMuPDF 1.28.2。生成测试 PDF 时中文必须指定 `fontname="china-s"`，否则抽出来的是点。xlsx 使用 openpyxl 3.1.5。只有月和日、没有年份的日期保持空白，不借用文件里其他行的年份。Excel 里真实的日期单元格可以使用。

多模态接口默认关闭。设置里的模式、地址和模型名写入 `app_settings`。密钥只从环境变量 `LIFEOS_MODEL_API_KEY` 读取，不进 SQLite、日志或地址。上传时还必须再次选择多模态，才会把已经提取出的文字发给模型。模型返回的日期若不能在原文中逐字对应，就清空。没有配置时，带 `engine=multimodal` 的上传返回 422，不产生候选。

`AcademicSystemConnector` 只有一个说明实现。它不接收账号、密码、验证码或 Cookie。

## ADR-012 资讯只保存真实来源返回的内容

2026-12-09 核对了三个公开来源，并把当次响应裁成夹具放在 `backend/tests/fixtures/`。单元测试读夹具，不访问外网。

- arXiv API `https://export.arxiv.org/api/query?search_query=cat:cs.AI&max_results=2` 返回 200。夹具里的两条是 `2612.11716` 和 `2612.11717`。
- arXiv RSS `https://rss.arxiv.org/rss/cs.AI` 返回 200。夹具只保留第一条：TraceGate。
- `https://www.mcm.edu.cn/` 是全国大学生数学建模竞赛官网，返回公开 HTML。列表里有「2026高教社杯全国大学生数学建模竞赛获奖名单」等通知，链接文本里没有报名截止日期，所以 `registration_deadline` 保持 NULL，`field_status` 含 `registration_deadline`。

采集使用项目里已有的 httpx。超时是连接 5 秒、其余 15 秒。只访问 http 或 https，地址里不能带账号，也不访问本机回环地址。不发送 Cookie，不绕过登录。响应超过 3 MB 就放弃，不写入半截内容。

摘要是原文截断，不是模型生成的。中文摘要只有原文里已经有足够中文时才填写，不自动翻译。推荐顺序用兴趣词、来源可信度、发布时间、已确认的报名截止和用户反馈打分，同一输入的顺序稳定。同一来源的同一外部 id 再次刷新只更新，不新增。断网或解析失败时记下错误并保留已有条目。

定时任务 `fetch_sources` 每 15 分钟检查已启用且到了更新间隔的来源。手动刷新立即执行。没有启用来源时不发请求。程序不预置竞赛记录。

## ADR-013 一个模型接口、白名单工具和确认后写入

文档识别和秘书共用 `app/ai/provider.py` 里的 OpenAI-compatible `chat/completions`。测试注入传输函数，不访问真实模型。没有安装 Agent 框架。排序仍用 ADR-012 的规则。

Electron 45 的同步 `safeStorage` 方法已弃用，46 会移除。本阶段使用类型定义里的 `isAsyncEncryptionAvailable`、`encryptStringAsync` 和 `decryptStringAsync`。密文写在用户数据目录的 `model-key.bin`，权限 600。启动后由主进程解密，再用 `PUT /api/v1/model-key` 放进 Python 进程内存。环境变量 `LIFEOS_MODEL_API_KEY` 仍是备用。SQLite、日志、Git 和错误文本不保存密钥。系统加密不可用时不把明文写到磁盘。

模型回复只被当作 JSON。允许的工具是 `query_schedule`、`propose_todo`、`propose_event` 和 `set_feedback`。其他名称记为拒绝，不执行。会改数据的工具还要求用户自己的话里有相应意图，并且先写入 `assistant_actions`。拒绝、过期或重复确认都不执行。日历候选仍是 `pending`，时间只取竞赛里已经保存的字段；字段为空就不创建确认。回答中的日期若不在记录或用户问题里，回复改成数据库原文。

每日简报由本机记录拼出。没有课程、待办和资讯时保持空，今日页继续显示「每日简报还没有生成」。任务 `daily_briefing` 每 24 小时一次，首次运行延后 24 小时。

## ADR-014 后端以目录形式打进安装包

2026-12-09 核对了本机安装的 electron-builder 26.18.0。macOS 签名字段是 `mac.identity`。没有证书时使用 `"-"`，即 ad-hoc，并带上 `disable-library-validation`、`allow-jit` 和 `allow-unsigned-executable-memory`。没有公证。

Python 后端用 PyInstaller 6.22.3 的 onedir，作为 `extraResources` 放到 `Contents/Resources/backend`。不用 onefile。迁移文件和 macOS OCR 程序放进这个目录，运行时从 `sys._MEIPASS` 读取。开发时仍启动 Conda 环境里的 `python -m app`。

Windows 包只在 Windows 上构建。工作流见 `.github/workflows/package.yml`。这一阶段没有创建 GitHub Release。

## ADR-015 实习招聘使用公开网页搜索

实习招聘不走 arXiv。搜索词里含有「实习」，或只填了专业、岗位时，没有填写专业和岗位时，向 `https://cn.bing.com/search` 要 RSS 结果，检索词以「实习招聘」开头。填了专业或岗位时，改为请求实习僧的公开搜索页，关键词里带上专业和岗位；换一个专业就会换成另一批岗位，没有岗位时清掉上一次的结果。只保留岗位标题，不把图标字符写进标题。学会官网、考试通知和工具页不会因为类别或来源名字里有「实习」留下来。结果只显示在本机。没有专业和岗位时来源记为 `https://cn.bing.com/search`，填了专业或岗位时来源记为对应的实习僧搜索地址。换一次筛选会换掉这一来源里的上一次结果。请求失败时保留已有条目；公开结果里没有实习或招聘信息时，清掉这一来源里上次留下的页面。其他关键词仍按 ADR-012 采集 arXiv，不改已有来源的检索条件。测试使用合成 RSS，不把当次网页响应放进仓库。

## ADR-016 竞赛字段只从通知原文提取

竞赛官网首页的链接标题通常没有主办方、地点和报名截止。刷新竞赛来源时，对列表里的前 12 条同站通知再请求一次公开页面，只从该标题之后、下一篇之前的正文提取。主办方取「主办：」后面的文字，地点取报到地点或「在某市举行」，起止时间只接受带年份、并且旁边写着会议或举行的日期。没有写明年月日的「停止注册」不填报名截止。站点页脚和首页欢迎语不记到每一条通知上。原文没有的级别、方式和资格保持待确认。单条通知打不开时保留这一条已经保存的字段。
