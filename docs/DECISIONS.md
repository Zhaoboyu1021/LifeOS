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

多模态接口默认关闭。设置里的模式、地址和模型名写入 `app_settings`。密钥只从环境变量 `LIFEOS_MODEL_API_KEY` 读取，不进 SQLite、日志或地址。上传时勾选多模态，才会把已经提取出的文字发给秘书正在用的同一套地址、模型和密钥。识别方式仍是本地时也可以。模型返回的日期若不能在原文中逐字对应，就清空；原文写了「下周一」并且同一段里有完整日期时，按那个日期换算。没有写上午或晚上的「8到10」不填进开始和结束，改由秘书在对话里问是上午还是晚上，回答之后才写进识别结果。没有地址、模型或密钥时，带 `engine=multimodal` 的上传返回 422，不产生候选。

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

每日简报由本机记录拼出，只包括今天的课程或考试和未完成待办。新资讯留在首页自己的区域。没有课程和待办时保持空，今日页继续显示「每日简报还没有生成」。任务 `daily_briefing` 每 24 小时一次，首次运行延后 24 小时。

## ADR-014 后端以目录形式打进安装包

2026-12-09 核对了本机安装的 electron-builder 26.18.0。macOS 签名字段是 `mac.identity`。没有证书时使用 `"-"`，即 ad-hoc，并带上 `disable-library-validation`、`allow-jit` 和 `allow-unsigned-executable-memory`。没有公证。

Python 后端用 PyInstaller 6.22.3 的 onedir，作为 `extraResources` 放到 `Contents/Resources/backend`。不用 onefile。迁移文件和 macOS OCR 程序放进这个目录，运行时从 `sys._MEIPASS` 读取。开发时仍启动 Conda 环境里的 `python -m app`。

Windows 包只在 Windows 上构建。工作流见 `.github/workflows/package.yml`。这一阶段没有创建 GitHub Release。

## ADR-015 实习招聘使用公开网页搜索

实习招聘不走 arXiv。搜索词里含有「实习」，或只填了专业、岗位时，没有填写专业和岗位时，向 `https://cn.bing.com/search` 要 RSS 结果，检索词以「实习招聘」开头。填了专业或岗位时，改为请求实习僧的公开搜索页，关键词里带上专业和岗位；换一个专业就会换成另一批岗位，没有岗位时清掉上一次的结果。只保留岗位标题，不把图标字符写进标题。学会官网、考试通知和工具页不会因为类别或来源名字里有「实习」留下来。结果只显示在本机。没有专业和岗位时来源记为 `https://cn.bing.com/search`，填了专业或岗位时来源记为对应的实习僧搜索地址。换一次筛选会换掉这一来源里的上一次结果。请求失败时保留已有条目；公开结果里没有实习或招聘信息时，清掉这一来源里上次留下的、用户没有标记的页面。收藏、感兴趣、已报名和不感兴趣的条目留在本机，不跟着空列表删掉。岗位名取链接上的 title，没有 title 时用链接文字。页面里还有 `/intern/` 链接但读不出岗位名时，保留上一批并记下这次没读出来，不把改版当成没有岗位。其他关键词按 ADR-020 搜索公开网页，不改不是这次搜索建出来的来源。测试使用合成 RSS，不把当次网页响应放进仓库。

## ADR-016 竞赛字段只从通知原文提取

竞赛官网首页的链接标题通常没有主办方、地点和报名截止。刷新竞赛来源时，对列表里的前 12 条同站通知再请求一次公开页面，只从该标题之后、下一篇之前的正文提取。主办方取「主办：」后面的文字，地点取报到地点或「在某市举行」，起止时间只接受带年份、并且旁边写着会议或举行的日期。没有写明年月日的「停止注册」不填报名截止。站点页脚和首页欢迎语不记到每一条通知上。原文没有的级别、方式和资格保持待确认。单条通知打不开时保留这一条已经保存的字段。通知正文里、下一篇之前的同站 PDF 最多再读 2 个，只用文本层，按同一套规则补上正文没写的字段。PDF 里没有年份的「停止注册」、扫出来没有文字的附件，以及首页获奖名单，仍然不填日期。页脚里的 PDF 不读。

## ADR-017 备份是同一版本的数据库快照

换电脑或重装时，设置页导出一个 zip：`manifest.json`、用 SQLite backup 做出的 `lifeos.sqlite3`，以及 `uploads` 里的文件。`model-key.bin` 不放进去，清除本地数据时也不删它。导入只接受格式版本 1、并且 `alembic_version` 和当前数据库相同的备份；路径跑出压缩包或数据库版本不同时，原来的数据保持不动。版本相同才整表替换画像、日程、待办、资讯、对话和主题。清除会删掉这些记录和上传文件，主题与模型地址留下，界面回到身份选择。记录删除失败时不删文件；文件删除失败时说明记录已经清除。

## ADR-018 系统日历只接收已确认日程

设置里默认关闭。打开后，用本机「日历」的 AppleScript 写入一本描述为 `lifeos-system-calendar`、名为 LifeOS 的日历。只同步状态为已确认的日程；待确认不写。每条用 `lifeos://event/` 加上日程 id 认出，之后修改和删除都对着这一条。标题放在临时文件里传给脚本，不拼进脚本正文。系统拒绝控制「日历」时，设置保持关闭，LifeOS 里的日程照常保存。关掉同步，或清除本地数据且当时开着同步时，只删除带这个描述的日历。当前只在 macOS 上写入；其他系统打开时会说明还不能同步。若「日历」的账户是 iCloud，日程会跟着系统账户离开这台电脑，设置页写明这一点。

## ADR-019 自定义背景是一张本机壁纸

设置里可以上传一张图片作为窗口背景。只接受 PNG、JPG、WEBP 和 GIF，最大 8 MB，按文件头判断，不接收 SVG。文件固定存在 `uploads/appearance/background`，不记成一份待确认的上传文档，也不发给模型。再上传会换成这一张。备份会带走它，导入时跟着上传目录一起换掉，清除本地数据时删掉。没有这张图片时窗口仍用原来的纯色背景。

## ADR-020 搜索默认查公开网页

资讯搜索先请求 `https://cn.bing.com/search` 的 RSS。来源记为 `搜索：` 加上这次的词，类型是 rss。再搜同一个词会换掉这一来源里没有标记的旧结果。已经保存成论文来源的「搜索：竞赛」这类记录，刷新时改到公开网页，不再向 arXiv 要结果。搜索词里出现「科研」才向 `https://export.arxiv.org/api/query` 采集，并记到科研。实习仍按 ADR-015。名字不是「搜索：」开头的来源不改检索条件。

## ADR-021 秘书回答下面放公开参考链接

回答仍然只根据本机记录生成，不把这些记录列在回答下面。回答下面最多放 5 条公开网页链接。检索词先去掉「帮我」「整理」这类请求说法，再用剩下的话题去 `https://cn.bing.com/search` 的 RSS 里取地址。搜不到或读不出来就留空，不编造地址，也不把本机日程、待办和资讯的标题写进检索词。

## ADR-022 工作身份进入精简工作台

欢迎页的两个身份是学生和工作。库存值仍是 `student` 和 `professional`，界面把后者显示为「工作」。选择工作后 `onboarding_completed` 置为真，不再停留在说明页。工作侧栏是今日、资讯、日历、待办、识别和设置。竞赛和科研只出现在学生侧栏。两侧原来的「文件」都改称「识别」。设置的「我的」里可以在两种身份之间更换，画像字段保留，不退回欢迎页。不另做老师身份、职场画像、项目或邮件。已经工作仍要做科研的人，用「功能选择」打开科研。侧栏板块存在 `app_settings` 的 `modules` 键，值为 `{"enabled": [...]}`。没有这条记录时按身份给默认值；保存过后换身份不再覆盖。设置不进这份列表，始终留在侧栏。工作身份的「我的」把学校这一栏显示为「单位/公司」，仍写入原来的 `school` 字段。不展示年级、专业、学历、实习方向和升学目标，保存时仍带回原值。

## ADR-023 Windows 图片识别使用本地小模型

macOS 继续用系统 Vision。Windows 没有 Vision，图片和没有文本层的 PDF 改用 RapidOCR 3.10.1 自带的中文小模型，推理用 ONNX Runtime。模型在 `rapidocr` 安装包里，打包时放进后端目录，识别时不访问网络。返回的仍是文字和位置，后面的分行、日期和地点解析不变。文本 PDF 和 xlsx 不走这条路径。

## ADR-024 秘书可以直接收下文件，并在选定后写入

拖给秘书的 PDF、PNG、JPG 和 xlsx 走原来的本地识别，文件字节不发给模型。说明里已经写了日历或待办，就按这个去向调用现有的导入确认。只说了「下周一 15:00 开会」这类带日期的话，日期按本机当天推算，不编造另一天。「早上10点到11点40」整段都从标题里拿掉，开始和结束分开保存。没写去向时，日历和待办可以同时选；没写上午或下午的钟点先问这两个。用户点选之后才写入 LifeOS。若其中包含日历，再问要不要同步到系统日历，同意才写这一条，不同意就只留在 LifeOS。没有日期的「帮我加一条待办」仍走原来的模型确认。待选记在这条助手消息的 `sources.place_choice` 里，不新增表。
