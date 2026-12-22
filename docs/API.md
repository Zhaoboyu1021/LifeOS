# 接口规划

状态：2026-12-17。导出、导入和清除已经实现。实际路由以 `backend/app/api.py` 为准。

## 约定

- 前缀：`/api/v1`。
- 地址：`http://127.0.0.1:<port>`。
- 业务请求头：`Authorization: Bearer <session token>`。
- 成功体使用 Pydantic 模型。错误体为：

```json
{
  "error": {
    "code": "validation_error",
    "message": "日期无法确认",
    "details": []
  }
}
```

- 列表使用 `limit` 与 `offset`，`limit` 最大 100。
- 写接口返回保存后的资源，不返回固定的假统计。
- 候选日程的创建接口把 `status` 设为 `pending`。确认接口才改为 `confirmed`。

`GET /health` 返回 `{ "status": "ok" }`，不返回业务数据。主进程使用它判断进程已监听。

## 画像与设置

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | /api/v1/profile | 没有完成引导时返回空画像 |
| PUT | /api/v1/profile | 保存画像。学生和工作都可以保存。选择工作身份时直接完成引导 |
| POST | /api/v1/profile/identity | 记录身份选择 |
| GET, POST, DELETE | /api/v1/interests | 读取、添加和删除画像标签。添加时 body 标明 kind 与 explicit 或 inferred。同一个词不会重复添加 |
| GET, PATCH | /api/v1/settings | 主题、关闭窗口、开机启动、系统日历、是否已有自定义背景、字体颜色 `text_color`、不透明度 `text_opacity`、识别设置和侧栏板块 `modules`。`text_color` 为空时跟随主题；有值时必须是 `#RRGGBB`。`text_opacity` 是 20 到 100 的整数，默认 100。板块取值是 today、information、competitions、papers、calendar、todos、timer、documents。没有保存过时，工作身份默认不含 competitions 和 papers，其余身份默认八项都开。已经保存过、且还没处理过计时的，第一次读取会补上 timer。保存后换身份不再改这份列表。未知取值返回 422。设置页本身不在这份列表里。不接收密钥。打开系统日历时，把已确认日程写入系统「日历」里名为 LifeOS 的那一本；写不进去时设置保持关闭。关掉时删除这本日历 |
| GET, POST, DELETE | /api/v1/settings/background | 读取、更换或去掉窗口背景。只接受 PNG、JPG、WEBP 和 GIF，最大 30 MB。超过 2 MB 的图片会把长边缩到 2560 像素以内再保存；缩完不比原来小就保留原图。超过 30 MB 的不收。图片存在本机 `uploads/appearance`，不进入文件列表，也不会发给模型。清除本地数据时一起删掉 |
| PUT, DELETE | /api/v1/model-key | 主进程把解密后的密钥放进进程内存，或清除它 |
| GET | /api/v1/model/status | 是否已配置地址、模型名和密钥。不返回密钥 |
| POST | /api/v1/model/test | 做一次最小连通性请求，错误信息不回显密钥 |
| POST | /api/v1/data/export | 下载 `lifeos-export.zip`。里面是一份一致的 SQLite 快照和 `uploads` 里的文件。不含 `model-key.bin` |
| POST | /api/v1/data/import | 用这份 zip 替换本机的画像、日历、待办、文件、资讯、对话和主题。数据库版本必须相同，否则不写入。密钥不换。数据库已经换上但文件没换完时，返回错误并提示再导入一次 |
| POST | /api/v1/data/purge | 删除画像、日历、待办、上传文件、资讯和对话。主题、模型地址和密钥保留。记录没删成时，原来的数据还在 |

## 概览、日历、待办

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | /api/v1/dashboard/today | 最近的课程与考试是接下来最多 3 次已确认的课程或考试，包含每周重复，并带开始时间。同时返回待办、临近截止、最多 5 条新资讯、简报和近期日程。新资讯带原文链接和去向 |
| GET, POST | /api/v1/events | 按范围查询、创建 |
| GET, PATCH, DELETE | /api/v1/events/{id} | 读取、修改、删除。系统日历开着时，已确认日程会跟着写入或删除；没写进系统日历时，LifeOS 里的记录仍然保存，并带上 `sync_error` |
| GET | /api/v1/events/conflicts | 查询重叠的已确认事件 |
| POST | /api/v1/events/{id}/confirm | 把 pending 事件确认为正式日程 |
| GET, POST | /api/v1/todos | 查询和创建，支持 parent_id。`recurrence_rule` 可为每天、每周或每月；有截止时间时，完成一次会把截止顺延并保持未完成 |
| GET, PATCH, DELETE | /api/v1/todos/{id} | 读取、修改、删除 |
| POST | /api/v1/todos/{id}/complete | 标记完成 |
| POST | /api/v1/todos/{id}/calendar | 把这条待办加入 LifeOS 日历，截止时间作为开始时间。没有截止时间返回 422。已经加入过则返回原来的日程，不再新建 |
| POST | /api/v1/todos/{id}/calendar/sync | `target` 为 `reminder` 时给这条日程加上开始时的本地提醒；为 `system_calendar` 时写入系统日历。还没加入日历时返回 422 |

## 文件

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| POST | /api/v1/documents | multipart 上传。拒绝不支持的类型和超限文件 |
| DELETE | /api/v1/documents/{id} | 删除上传的文件。已经写入的日历和待办保留 |
| GET | /api/v1/documents/{id} | 文档状态和提取出的候选 |
| PATCH | /api/v1/extracted-events/{id} | 用户改正候选字段。确认之后仍可修改 |
| POST | /api/v1/imports/{id}/confirm | 按勾选写入日历、待办或两者。`replace=true` 时替换已导入的内容。同一天已有相同科目时，写回那条日程并保留它的标题和颜色；来自文件的重复条目会被去掉。新考试使用调色板里的固定颜色 |

上传限制在 Phase 3 定为单文件 20 MB。这个数值是规划值，实现时写在配置里。

## 资讯

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET, POST, PATCH, DELETE | /api/v1/sources | 管理信息源。删除需要登录的来源时，桌面应用同时忘掉这个保存的页面 |
| POST | /api/v1/sources/site | 添加经常访问的网站。只接受公开的 http 或 https 地址，不填协议时按 https。名称可空，空着用来源主机名。同一个地址不能加两次。刷新时优先读页面里的 RSS 或 Atom 订阅，没有订阅就读站内链接 |
| POST | /api/v1/sources/{id}/fetch | 手动刷新一个源。`config.kind` 为 `signed-in` 的来源不访问网络，保留已有条目。这类页面由桌面应用在后台读取 |
| POST | /api/v1/information/signed-pages | 保存后台读到的链接。`page_url` 和每条 `url` 都必须是公开的 http 或 https，不能带账号。同一页面再次保存时，有通知编号的按编号更新，没有编号的按链接更新，不删除这次没出现的旧条目。来源 `enabled` 为 false，Python 定时任务不会抓取 |
| POST | /api/v1/information/signed-pages/failure | 后台没有读出新链接时记下失败。已有来源保留条目；还没有这个来源时不新建 |
| POST | /api/v1/assistant/notice-excerpts | 按问题找出还没有正文摘录的登录通知，最多 5 条。只返回条目 id、原文地址和列表地址。桌面应用在后台读取，不打开可见窗口 |
| POST | /api/v1/information/pdf-text | 从登录通知的 PDF 里抽出正文。只返回摘录文字，不保存文件，也不发给模型 |
| POST | /api/v1/information/{id}/excerpt | 给登录后读取的通知补一段正文摘录。公开来源的条目拒绝。再次刷新列表时，空摘要不会盖掉这段摘录 |
| GET | /api/v1/information | 搜索、分类、排序。分数是 0 到 100 的综合评分，并带上去向 `route`：`remind`、`briefing`、`display` 或 `filter`。画像里有标签时，默认只返回标题、摘要或类别对得上的条目；用户自己添加的网站、需要登录后读取的条目，以及已收藏的条目不受这层过滤。默认列表会去掉低分且不必保留的条目。用 q 搜索时仍按关键词查找 |
| GET | /api/v1/rank-weights | 当前综合评分的四个权重 |
| POST | /api/v1/rank-weights/reset | 把排序权重恢复成默认值 |
| POST | /api/v1/information/search | 按关键词采集公开条目。默认向公开网页搜索。搜索词里有「科研」才向 arXiv 采集。实习招聘仍走公开网页，并可带 `major`、`role` 筛选专业和岗位。不是这次搜索建出来的来源，检索条件不变 |
| DELETE | /api/v1/information/{id} | 删除这一条。已写入日历或待办的内容保留。同一来源再次刷新时不会把这条重新采集回来 |
| POST | /api/v1/information/{id}/feedback | 已读、收藏、取消收藏、不感兴趣。这些反馈会在 0.10 到 0.50 之间微调排序权重，并保持总和为 1 |
| GET | /api/v1/competitions | 竞赛列表和详情字段，并带上对应资讯的反馈 |
| POST | /api/v1/competitions/{id}/calendar-candidate | 从报名截止或比赛时间生成 pending 事件 |
| GET | /api/v1/papers | 论文列表，并带上对应资讯的反馈 |
| POST | /api/v1/papers/subscriptions | 保存 arXiv 关键词订阅 |

刷新接口在源不可达时返回错误和已有数据，不制造条目。

## 后台与对话

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | /api/v1/jobs | 任务状态 |
| GET | /api/v1/jobs/{job_id}/logs | 任务日志 |
| POST | /api/v1/jobs/{job_id}/run | 手动跑一次 |
| GET | /api/v1/notifications | 本机通知记录 |
| POST, GET | /api/v1/conversations | 创建和列出会话。列表按最近更新排在前面 |
| GET | /api/v1/conversations/{id}/messages | 按时间返回用户和助手的消息。助手消息带 sources |
| POST | /api/v1/conversations/{id}/messages | 发送用户消息并返回助手结果。说了具体日期但没说进日历还是待办时，`placement` 带选项，此时不写入。说想找实习时，没有专业就先追问；有专业后 `sources` 带上这次查到的岗位链接。说倒计时并给出时长时，`timer` 为 `{ "action": "start", "minutes": 10 }`，界面据此开始计时。暂停、继续和重置分别是 `pause`、`resume`、`reset`。这条指令只出现在这次回复里，重新打开对话不会再改计时 |
| POST | /api/v1/conversations/{id}/attachments | 把 PDF、PNG、JPG 或 xlsx 和一句说明一起发给秘书。文件留在本机识别，不发给模型 |
| POST | /api/v1/assistant/placements/{message_id} | 日历和待办可以同时选，用 `choices`。上午、下午、同步和不同步用 `choice`。选了日历后先写入 LifeOS，再问要不要同步到系统日历；同意才写系统日历。已经处理过返回 409 |
| POST | /api/v1/assistant/confirmations/{id} | 确认或拒绝一个待执行动作 |

问到本机通知时，助手按这些条目回答，`sources` 是这些条目自己的原文链接。说想找实习时，按画像或用户刚回答的专业查找公开实习岗位，`sources` 是这些岗位自己的链接。其他问题的 `sources` 留空，不再去公开网页搜索参考链接。没有来源的外部事实不写成确定结论。确认动作过期或已被拒绝时返回冲突错误，不重复执行。带日期的安排先在本机解析。「早上10点到11点40」会写成开始和结束，不再把「到11点40」留在标题里。已经写明日历或待办就直接写入 LifeOS；没写明时，日历和待办可以同时选。选了日历之后再问要不要同步到系统日历，同意才写。没写上午或下午的「3点」先问上午还是下午。没有日期的话仍走原来的模型确认，不会自动写入。
