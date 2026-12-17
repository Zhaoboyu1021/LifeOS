# LifeOS

本地个人秘书，用来管理日程、待办、资讯和提醒。数据留在自己的电脑上。

可以选择学生或工作。学生会先填写画像，工作直接进入。之后在设置的「我的」里可以更换身份，在「功能选择」里决定侧栏显示哪些板块。没有分开的学生版和工作版。

## 安装

Apple Silicon Mac 从 [Releases](https://github.com/Zhaoboyu1021/LifeOS/releases) 下载 `LifeOS-1.4.0-arm64.dmg`。安装包没有向苹果付费公证。第一次打开时，系统会拦截并提示无法验证开发者。在「系统设置 → 隐私与安全性」里对 LifeOS 点「仍要打开」，或在「应用程序」里按住 Control 点 LifeOS，选「打开」，再确认一次。允许之后就可以直接打开。不要为此关闭系统保护。

Windows 从同一页下载 `LifeOS-1.4.0-x64.exe`。安装包没有代码签名。如果系统提示未知发布者，选择仍要运行。图片识别使用安装包里的本地小模型，不上传图片。

1.0.0、1.1.0、1.2.0 和 1.3.1 仍可下载。

## 开发

需要 Node.js 22 或更新版本，以及 Conda 环境 `lifeos`（Python 3.11）。

```bash
npm install
npm run dev
```

`npm run dev` 会启动桌面窗口，并由主进程拉起本机后端。进度、限制和测试结果见 [docs/PROGRESS.md](docs/PROGRESS.md)。
