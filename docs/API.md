# 接口规划

状态：2026-12-09。下表里除导出和清除外，路径已经实现。实际路由以 `backend/app/api.py` 为准。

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
| PUT | /api/v1/profile | 保存学生画像。社会人士不能借此进入完整工作台 |
| POST | /api/v1/profile/identity | 记录身份选择 |
| GET, PUT | /api/v1/interests | 读取和替换兴趣。body 标明 explicit 或 inferred |
| GET, PATCH | /api/v1/settings | 主题、关闭窗口、开机启动和识别设置。不接收密钥 |
| PUT, DELETE | /api/v1/model-key | 主进程把解密后的密钥放进进程内存，或清除它 |
| GET | /api/v1/model/status | 是否已配置地址、模型名和密钥。不返回密钥 |
| POST | /api/v1/model/test | 做一次最小连通性请求，错误信息不回显密钥 |
| POST | /api/v1/data/export | 未实现。不导出数据 |
| POST | /api/v1/data/purge | 未实现。不清除历史 |

## 概览、日历、待办

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | /api/v1/dashboard/today | 查询今日课程考试、待办、临近截止、新资讯、简报和近期日程 |
| GET, POST | /api/v1/events | 按范围查询、创建 |
| GET, PATCH, DELETE | /api/v1/events/{id} | 读取、修改、删除 |
| GET | /api/v1/events/conflicts | 查询重叠的已确认事件 |
| POST | /api/v1/events/{id}/confirm | 把 pending 事件确认为正式日程 |
| GET, POST | /api/v1/todos | 查询和创建，支持 parent_id |
| GET, PATCH, DELETE | /api/v1/todos/{id} | 读取、修改、删除 |
| POST | /api/v1/todos/{id}/complete | 标记完成 |

## 文件

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| POST | /api/v1/documents | multipart 上传。拒绝不支持的类型和超限文件 |
| GET | /api/v1/documents/{id} | 文档状态和提取出的候选 |
| PATCH | /api/v1/extracted-events/{id} | 用户改正候选字段 |
| POST | /api/v1/imports/{id}/confirm | 按勾选结果写入日历或待办 |

上传限制在 Phase 3 定为单文件 20 MB。这个数值是规划值，实现时写在配置里。

## 资讯

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET, POST, PATCH, DELETE | /api/v1/sources | 管理信息源 |
| POST | /api/v1/sources/{id}/fetch | 手动刷新一个源 |
| GET | /api/v1/information | 搜索、分类、排序 |
| POST | /api/v1/information/{id}/feedback | 已读、收藏、不感兴趣 |
| GET | /api/v1/competitions | 竞赛列表和详情字段 |
| POST | /api/v1/competitions/{id}/calendar-candidate | 从报名截止或比赛时间生成 pending 事件 |
| GET | /api/v1/papers | 论文列表 |
| POST | /api/v1/papers/subscriptions | 保存 arXiv 关键词订阅 |

刷新接口在源不可达时返回错误和已有数据，不制造条目。

## 后台与对话

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | /api/v1/jobs | 任务状态 |
| GET | /api/v1/jobs/{job_id}/logs | 任务日志 |
| POST | /api/v1/jobs/{job_id}/run | 手动跑一次 |
| GET | /api/v1/notifications | 本机通知记录 |
| POST, GET | /api/v1/conversations | 创建和列出会话 |
| POST | /api/v1/conversations/{id}/messages | 发送用户消息并返回助手结果 |
| POST | /api/v1/assistant/confirmations/{id} | 确认或拒绝一个待执行动作 |

助手消息的响应包含 `sources`。没有来源的外部事实不写成确定结论。确认动作过期或已被拒绝时返回冲突错误，不重复执行。
