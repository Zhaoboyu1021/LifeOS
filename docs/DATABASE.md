# 数据库设计

状态：迁移已经应用到 `0007_signed_page`。表结构以 `backend/alembic/versions` 为准。信息源地址和资讯链接最长 2000 字符，以便保存登录后页面的地址。

SQLite 文件放在 Electron `userData` 下的用户数据目录，使用 WAL。结构变更只通过 Alembic 迁移。重启应用后数据保留。Demo 使用另一个文件，见 ADR-009。

时间以 UTC 存储，界面再按本地时区显示。无法确认的日期和时间使用 NULL，不用占位日期。

## 1. 实体关系

```mermaid
erDiagram
  UserProfile ||--o{ UserInterest : has
  UserProfile ||--o{ CalendarEvent : owns
  UserProfile ||--o{ TodoItem : owns
  UserProfile ||--o{ UserFeedback : gives
  UserProfile ||--o{ Conversation : opens
  InformationSource ||--o{ InformationItem : publishes
  InformationItem ||--o| Competition : details
  InformationItem ||--o| ResearchPaper : details
  InformationItem ||--o{ UserFeedback : receives
  CalendarEvent ||--o{ Reminder : reminds
  TodoItem ||--o{ TodoItem : contains
  TodoItem }o--o| CalendarEvent : links
  TodoItem }o--o| InformationItem : links
  UploadedDocument ||--o{ ImportRecord : imported
  ImportRecord ||--o{ ExtractedEvent : proposes
  ExtractedEvent }o--o| CalendarEvent : accepts
  Conversation ||--o{ Message : contains
  ScheduledJob ||--o{ JobLog : records
```

## 2. 表

### user_profiles

本地单用户也可以保留一行，便于以后扩展。

| 字段 | 说明 |
| --- | --- |
| id | 主键 |
| identity_type | `student` 或 `professional` |
| nickname | 可空 |
| school, major, grade_level, education_stage | 学生资料，可空 |
| push_preferences, reminder_preferences | JSON |
| onboarding_completed | 只有学生完成设置后为真 |
| created_at, updated_at | |

### user_interests

| 字段 | 说明 |
| --- | --- |
| id, profile_id | 外键级联删除 |
| kind | domain、technology、research、competition、internship、further_study、custom |
| value | 用户填写的词 |
| origin | `explicit` 或 `inferred` |
| active | 用户可关闭推断项 |

唯一约束：`(profile_id, kind, value)`。

### information_sources

| 字段 | 说明 |
| --- | --- |
| id, name | |
| source_type | official_api、rss、web、arxiv |
| endpoint, config | 订阅关键词放在 arXiv 源的 config 里 |
| credibility | high、medium、low、unknown |
| enabled, fetch_interval_minutes | |
| last_fetched_at, last_status, last_error | |

### information_items

| 字段 | 说明 |
| --- | --- |
| id, source_id | |
| category | 资讯类别。除原来的八类外，还有奖学金、升学考研、学术会议、职业发展、语言考试、校园活动、政策通知和开源项目 |
| external_id, canonical_url, content_hash | 去重 |
| title, summary, recommendation_reason | 摘要和理由可空 |
| published_at, fetched_at, updated_at | 发布时间不确定则为空 |
| credibility, time_status | time_status 为 confirmed 或 unconfirmed |

唯一约束：`(source_id, external_id)`。另建 `content_hash` 索引，用来发现跨源重复。登录后读取的通知如果地址里有 `pim_id`，`external_id` 用这个编号，同一条通知换了校园网或门户地址时仍只保留一条。

### competitions

与资讯一对一，可空。字段对应竞赛名称、主办单位、类别、级别、适用专业、资格、报名开始、报名截止、比赛起止、地点、参赛方式、官方链接、来源名称、来源链接、摘要、更新时间。`field_status` JSON 标出待确认字段。未确认的时间列保持 NULL。

### research_papers

与资讯一对一。保存标题、作者、摘要、中文摘要、发布日期、方向、原文链接、推荐理由、`arxiv_id` 和更新时间。`arxiv_id` 非空时唯一。

### calendar_events

| 字段 | 说明 |
| --- | --- |
| id, profile_id | |
| event_type | course、exam、assignment、competition、research、internship、personal |
| title, start_at, end_at, all_day, location, color | end 可空 |
| recurrence_rule | iCalendar RRULE，可空 |
| reminder_minutes | 可空 |
| origin | user、document、information、assistant |
| status | confirmed 或 pending |
| dedup_key, source_label, notes | |

索引：`(profile_id, start_at)`。`(profile_id, dedup_key)` 在 dedup_key 非空时唯一。

冲突检测不靠单一唯一约束。保存确认事件前，查询同一用户、时间重叠的已确认事件并返回给界面。用户仍可选择保存。

### todo_items

标题、说明、优先级、截止日期、`recurrence_rule`（每天、每周、每月，可空）、分类、状态、完成时间、`parent_id`、`calendar_event_id`、`information_item_id`。索引：`(profile_id, status, due_at)`。删除父任务时需要决定子任务一并删除，Phase 2 实现时采用级联删除并在界面说明。有重复和截止时间时，完成一次会把截止顺延到下一周期。

### reminders

目标类型、目标 id、触发时间、状态（pending、delivered、dismissed、failed）、`dedup_key` 唯一、送达时间、最后错误。相同目标的同一次提醒不重复插入。

### uploaded_documents

原始文件名、相对存储路径、媒体类型、字节数、sha256、状态、错误信息。路径限制在数据目录内。

### import_records

文档、用户、状态（pending、confirmed、discarded）、接受条数、确认时间。

### extracted_events

文档和导入记录外键。课程名、日期、开始时间、结束时间、地点、考试类型、事件类型、`recurrence_rule`、标题、需要人工确认的字段列表、置信度、状态（pending、accepted、rejected、edited）、接受后关联的日历或待办 id、短摘录。

### user_feedback

当前反馈状态，不是无限流水。动作：read、favorite、not_interested、interested、registered。唯一约束：`(profile_id, target_type, target_id, action)`。用户取消收藏即删除对应行。`origin` 不放在这里；推断偏好写在 `user_interests.origin`。

### scheduled_jobs 与 job_logs

`scheduled_jobs` 是界面对调度任务的视图：job_key 唯一、是否启用、间隔或 cron、下次和上次运行、上次状态和错误。APScheduler 自己的作业表只负责触发，不直接当界面模型。

`job_logs` 记录每次开始、结束、状态和简短消息。消息不包含密钥、令牌或文件正文。

### notifications

种类、标题、正文、唯一 `dedup_key`、状态、创建和展示时间。与 reminders 配合，避免同一次到期重复弹系统通知。

### conversations 与 messages

会话属于用户。消息有角色、内容、可选来源 JSON 和创建时间。工具轨迹只保留工具名和结果编号，不保存完整私人文件。

### app_settings

`key` 主键，`value` 为 JSON。只放主题、字体颜色、关闭窗口行为、开机启动偏好、综合评分权重等非秘密设置。`rank_weights` 保存相关性、紧迫程度、来源可信度和历史反馈的权重。清除本地数据时删掉这项，恢复默认权重。

## 3. 去重、恢复和备份

- 采集去重优先使用来源的稳定外部 id。登录后读取的通知优先用地址里的 `pim_id`。没有外部 id 时，用规范化链接和标题计算 `content_hash`，再人工可区分的记录才允许并存。
- 日程去重键由来源类型、来源 id 和事件含义组成。同一竞赛的报名截止只对应一个待确认或已确认事件。
- 启动时执行 SQLite `backup` API，把数据库复制到 `userData/backups`，保留最近 7 份。备份发生在调度任务的间隙。不把数据库提交到 Git。
- 崩溃后 WAL 负责已提交事务。未完成的导入保持 pending，用户可以继续确认或丢弃。
