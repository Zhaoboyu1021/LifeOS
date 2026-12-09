# LifeOS

在这个仓库里工作的代理，先读这里，再改代码。

## 读什么

- 产品与设计：`docs/`。先看 `PROGRESS.md`，再看与任务相关的 `PRD.md`、`SRS.md`、`ARCHITECTURE.md`、`DATABASE.md`、`API.md`。
- 编码约定：`.cursor/rules/`
  - `project.mdc`：每次对话都生效
  - `frontend.mdc`：`src/renderer/` 下的界面代码
  - `backend.mdc`：`backend/` 下的服务端代码
  - `testing.mdc`：测试文件

这个项目的 MCP 写在 `.cursor/mcp.json`：context7、playwright、sequential-thinking、github、firecrawl、figma。GitHub 和 Firecrawl 的密钥从环境变量读取，不写进仓库。没有登记的服务不要假设它可用。

## 怎么改

- 先读相关文档和现有代码，再动手。产品行为以 `docs/` 为准。
- 只改当前任务需要的文件。
- 界面改动要在浏览器里走通受影响的流程，包括空状态和错误状态。
- 不提交密钥、`.env` 或本地凭据。
