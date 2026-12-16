# 打包

状态：2026-12-09。macOS arm64 安装包已在本机生成。Windows 包还没有在 Windows 上构建。

## 产物

本机命令 `npm run dist:mac` 会依次做三件事：用 electron-vite 打包界面和主进程，用 PyInstaller 6.22.3 把后端打成目录，再用 electron-builder 26.18.0 做 ad-hoc 签名的 dmg 和 zip。

已生成：

- `release/LifeOS-1.0.0-arm64.dmg`（约 178 MB）
- `release/LifeOS-1.0.0-arm64-mac.zip`（约 173 MB）
- `release/mac-arm64/LifeOS.app`

安装包标识是 `app.lifeos.desktop`。签名身份是 `-`，也就是 ad-hoc，没有 Developer ID，也没有公证。换一台 Mac 时，Gatekeeper 会拦截。不要用关闭系统保护的方式处理。

## 进程和路径

开发时主进程仍启动 `/opt/anaconda3/envs/lifeos/bin/python -m app`，工作目录是仓库里的 `backend/`。`LIFEOS_PYTHON` 可以改这个解释器。

打包后主进程启动 `Contents/Resources/backend/lifeos-backend`，不再使用本机 Conda。PyInstaller 使用 onedir。`alembic.ini`、迁移脚本和 macOS Vision OCR 程序放在 `_internal`。后端用 `sys._MEIPASS` 找到它们。OCR 程序在打包时由 `swiftc` 编译，不随仓库提交。

数据目录仍是 `~/Library/Application Support/lifeos/lifeos-data`，和开发运行使用同一位置。冒烟测试设置 `LIFEOS_USER_DATA` 指向临时目录，不写用户现有的数据库。`LIFEOS_REMOTE_DEBUGGING_PORT` 只在需要时打开，并绑定 `127.0.0.1`。正常启动不打开调试端口。

退出时主进程向后端发 SIGTERM，3 秒后仍未退出再 SIGKILL。Windows 上 Node 的 `SIGTERM` 会直接结束进程，SQLite WAL 在下次打开时恢复。

## Windows

不要在这台 Apple Silicon Mac 上交叉编译 Python 后端。仓库里的 `.github/workflows/package.yml` 在 `windows-latest` 上单独构建。这个工作流还没有实际跑过，因为仓库没有 remote。

在一台 Windows x64 机器上：

1. 安装 Node.js 22 或更新版本，以及 Python 3.11。不要用 macOS 上的 Conda 环境。
2. `npm ci`
3. `python -m pip install -r backend/requirements.lock`
4. 在仓库根目录运行 `npm run typecheck`、`npm test`，再在 `backend` 目录运行 `python -m pytest`。截图 OCR 测试只在 macOS 上运行，Windows 会跳过。
5. `npm run build`
6. `python scripts/build_backend.py`
7. `npx electron-builder --win --x64 --publish never`

Windows 包是 NSIS 安装程序，不做代码签名。macOS 图片识别仍用系统 Vision。Windows 使用随安装包带上的 RapidOCR 中文小模型（ONNX），不访问网络。文本 PDF 和 xlsx 两边都不依赖 OCR。

GitHub Actions 的 macOS job 同样先跑类型检查和测试，再构建 arm64 包。两个 job 都只上传 artifact，不发布 Release。
