# 启动与验收

## 从源码 ZIP 本地启动（Windows PowerShell）

需要 Node.js 22+（含 npm）、FFmpeg 和 FFprobe。把两个媒体程序放到 `PATH`，并运行 `node --version`、`ffmpeg -version`、`ffprobe -version` 检查。若不能改 `PATH`，可在启动前将 `FFMPEG_PATH` 与 `FFPROBE_PATH` 分别设为相应程序的完整绝对路径。`npm ci` 首次安装需要访问 npm；生成时需要能访问目标网页及其素材。

在 ZIP 所在目录运行（使用一个空目录，避免覆盖已有源码）：

```powershell
New-Item -ItemType Directory website2video-zip-verify
tar -xf .\website2video-source.zip -C .\website2video-zip-verify
Set-Location .\website2video-zip-verify
npm ci
npm test
$env:PORT = '8788'
npm start
```

macOS/Linux 同样可解压后执行 `npm ci` 和 `npm test`，再运行 `PORT=8788 npm start`。默认监听 `127.0.0.1:8787`；示例使用 8788，便于与原开发副本隔离。用 Ctrl+C 停止。无需任何模型密钥。空闲时不运行编码；同一实例一次只处理一条。成品写入 `out/`，最多保留 48 小时并受清理规则限制。

## 浏览器检查

1. 打开 `http://127.0.0.1:8788/`。输入公开、无需登录、含清楚产品说明与图文的产品页。可用 `https://www.freecad.org/` 做本地冒烟测试；不要将它当作最终验收的新网址。
2. 等待 Ready，播放并拖动进度条；刷新同一结果页检查预览及下载链接是否恢复。
3. 分别下载 `video.mp4`、`poster.png`、`caption.txt`。核对视频是 1920×1080、20–30 秒、H.264、有声，封面是 1920×1080 的代表帧，文案简短且可对照原页。看片时确认主卖点、画面和结尾没有偏题。
4. 可用只有标题、没有产品证据的页面验证失败提示。最终外网验收使用两个未试过的公开产品 URL，从提交到可预览、可下载各不超过 10 分钟；记录两次实测用时。

## Git 历史包

`website2video-history.bundle` 是独立的 Git 历史包，不在源码 ZIP 内。可用 Git 恢复：

```sh
git clone website2video-history.bundle website2video-history
git -C website2video-history log --oneline
```

本记录是实际归档时创建的快照提交，不补写虚构的早期提交。ZIP 不包含 `.git`、`node_modules`、本地样片、任务目录、会话记录或密码。

## 容器方式（部署前）

项目提供 `Dockerfile` 与 `compose.yaml`。在具备 Docker 权限的环境设置 `W2V_PASSWORD`（至少 16 个字符，使用独立随机值，不写入源码），及 `W2V_CPUS=1`、`W2V_RENDER_THREADS=1`、`W2V_MEMORY=768m`，再执行 `docker compose up --build`。Compose 默认仅在宿主回环端口发布，由 HTTPS 入口为独立评审提供访问。评审用户名为 `reviewer`，口令另行交付。J3160 的容器测试和生产 HTTPS 部署未完成；本节不是远端可用性证明。
