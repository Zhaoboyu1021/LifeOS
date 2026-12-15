# LifeOS

为学生和社会人士准备的本地个人秘书，用来管理日程、待办和提醒。

数据留在自己的电脑上。第一版的工作台面向学生：可以填写画像，管理日历和待办，接收提醒，并确认后导入文件识别结果。社会人士可以进入身份说明；完整的职场能力还没有开放。

## 安装

Apple Silicon Mac 从 [Releases](https://github.com/Zhaoboyu1021/LifeOS/releases) 下载 `LifeOS-1.2.0-arm64.dmg`。安装包是 ad-hoc 签名，没有公证，系统会提示无法验证开发者。不要为此关闭系统保护。1.0.0 和 1.1.0 仍可下载，1.2.0 的改动写在该版本的说明里。

Windows 安装包还没有构建。构建步骤见 [docs/PACKAGING.md](docs/PACKAGING.md)。

## 开发

需要 Node.js 22 或更新版本，以及 Conda 环境 `lifeos`（Python 3.11）。

```bash
npm install
npm run dev
```

`npm run dev` 会启动桌面窗口，并由主进程拉起本机后端。进度、限制和测试结果见 [docs/PROGRESS.md](docs/PROGRESS.md)。
