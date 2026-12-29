# 夜曲 · KDP120 电钢琴学习项目（App v1.0 · 原生 iPad App & 网页双端版）

面向 **Kawai KDP120 电钢琴 + iPad 横屏** 打造的五线谱视奏与真音律曲目带练系统。同一套零外部依赖核心同时支持 **原生 iPad App（内置苹果 `CoreMIDI` 一键蓝牙连琴）** 与 **网页离线 PWA 版**。

## 线上地址与安装包下载

- **原生 iPad 安装包直链（最新 `.ipa`）**：`https://github.com/y1090026806-eng/kdp120-nocturne/releases/download/ipad-latest/Nocturne-KDP120.ipa`
- **固定线上网页入口**：`https://y1090026806-eng.github.io/kdp120-nocturne/`
- **唯一 Git 仓库根目录**：`D:\电钢琴学习项目\`（对应 `https://github.com/y1090026806-eng/kdp120-nocturne`）
  - `index.html`：唯一维护真源（同时驱动网页版与 iPad 原生 App，内联全部 CSS / 矢量五线谱 SVG / MusicXML·MXL·MIDI 解析器 / Web Audio 音源 / MIDI 桥接）
  - `ios/`：**原生 iPad App 工程源码**（Swift + `WKWebView` + 苹果 `CoreMIDI` / `CABTMIDICentralViewController` 原生蓝牙配对面板 + 原生屏幕常亮 + 静音键正常发声 + 原生文件导入/分享与离线云端同步）
  - `.github/workflows/build-ipad-ipa.yml`：**GitHub Actions 云端虚拟 Mac 自动打包工作流**（在 Windows 电脑修改代码并推送后，云端自动用 Xcode 编译未签名 `.ipa` 并发布到 `ipad-latest`）
  - `scores/`：**电脑 → iPad 无线同步曲库目录**（放入 `.mxl` / `.musicxml` / `.xml` / `.mid` / `.midi` / `.json`，运行 `deploy.ps1` 自动推送；iPad App 内点击「曲库 → 刷新」即可无线拉取并永久离线缓存，无需重新安装 App）
  - `sw.js` / `manifest.webmanifest`：网页版网络优先 + 离线兜底配置
  - `tests/verify-kdp120.mjs`：覆盖网页端与 Swift 原生桥接的双端自动化回归测试套件
  - `deploy.ps1`：一键验证、同步与发布脚本

---

## Windows 电脑安装原生 iPad App 指南（免费 Apple ID 自签名）

无需 Mac 电脑，无需购买开发者账号，使用免费工具 **Sideloadly**（首次最快）或 **AltStore**（支持同 Wi-Fi 自动续签）即可安装：

### 方法一：使用 Sideloadly 安装（操作最简单，推荐首次体验）

1. **准备工作（仅首次需要）**
   - 在 Windows 电脑确保已安装**苹果官网非微软商店版**的 **iTunes** 和 **iCloud**（Sideloadly 需要苹果官方驱动连接 iPad）。
   - 下载并打开免费工具 **Sideloadly**（官网 `https://sideloadly.io/`）。
   - 在 iPad 上打开 **设置 → 隐私与安全性 → 开发者模式**（拉到最底部开启并按提示重启 iPad；iPadOS 16 及以上自签名 App 必开）。
2. **一键签名安装**
   - 下载最新安装包：`https://github.com/y1090026806-eng/kdp120-nocturne/releases/download/ipad-latest/Nocturne-KDP120.ipa`
   - 用数据线将 iPad 连接到 Windows 电脑（iPad 弹窗点「信任此电脑」）。
   - 把下载好的 `Nocturne-KDP120.ipa` 拖进 Sideloadly 左上角的 `IPA` 图标框。
   - 在 `Apple ID` 栏输入你自己的普通 Apple ID 邮箱，点击 **Start**（首次会提示输入密码和手机双重验证码，用于向苹果服务器申请个人免费开发证书）。
   - 等待进度条显示 `Done`，iPad 桌面就会出现黑金音符图标 **「夜曲 KDP120」**！
3. **首次信任证书**
   - 在 iPad 打开 **设置 → 通用 → VPN 与设备管理**，点开你的 Apple ID 开发者应用，点击 **信任**。
   - *续签提示*：苹果限制免费账号签名的 App 有效期为 7 天；Sideloadly 默认开启后台守护（Wi-Fi 自动续签），即使满 7 天打不开，**千万不要删除桌面上的 App**，直接连电脑用 Sideloadly 再点一次 `Start` 覆盖重签即可，曲库数据 100% 保留（且自动备份在 iPad「文件 → 我的 iPad → 夜曲 KDP120」中）。

### 方法二：使用 AltStore 安装（适合长期无线自动续签）

1. 在 Windows 电脑安装 **AltServer**（官网 `https://altstore.io/`），连线给 iPad 装上 **AltStore**。
2. 在 iPad 的 Safari 直接下载 `Nocturne-KDP120.ipa`，打开 iPad 上的 **AltStore → My Apps → 左上角 `+`** 选择该 `.ipa` 安装即可。只要电脑开着且与 iPad 在同一 Wi-Fi 下，AltStore 会在后台自动完成 7 天续签。

---

## 原生 iPad App 连接 KDP120 与传谱使用说明

1. **一步蓝牙连接 KDP120**：
   - 打开 KDP120 电源（切勿在 iPad 系统设置里配对）。
   - 打开桌面上的 **「夜曲 KDP120」** App，直接点左上角 **「点击蓝牙连接 KDP120」**，在弹出的苹果原生蓝牙面板中点一下 `KDP120G` 使其变为已连接，点右上角 **完成**，左上角即亮起金色 **● KDP120 已连接**！（若使用 USB 转接线连接 iPad，则是即插即用。）
2. **三种导入琴谱方式**：
   - **应用内选文件**：点 `+ 上传琴谱`，直接从 iPad「文件 / iCloud」选择 `.mxl` / `.musicxml` / `.mid` / `.json`。
   - **微信 / 隔空投送直达**：在微信或文件里收到曲谱文件，点 **用其他应用打开 → 夜曲 KDP120**，直接弹出导入预览与移调面板。
   - **电脑无线批量同步**：把琴谱放入 Windows 电脑的 `D:\电钢琴学习项目\scores\` 文件夹并运行 `deploy.ps1`；iPad 打开 App（联网时启动会自动拉取，也可点「曲库 → 同步曲库 → 刷新」），新曲谱就会永久离线缓存在 iPad 本机，**无需重新打包安装 `.ipa`**。

---

## 网页版备用连接方式（免装 App 时）

1. 在 iPad 打开 **Web MIDI Browser**，在应用蓝牙 MIDI 菜单连接 `KDP120G`（连接后关闭应用自带的 MIDI Monitor 标签页）。
2. 访问 `https://y1090026806-eng.github.io/kdp120-nocturne/` 即可使用。

## 本地开发与发布命令

双击 `launch-nocturne.vbs` 可启动本地常驻调试服务 `http://127.0.0.1:8787/`。修改后在 PowerShell 运行以下命令即可自动运行双端回归测试、同步线上网页并触发 GitHub 云端自动重新编译最新 `.ipa`：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy.ps1 -Message "描述本次改动"
```
