# 个人主页与工作台

「林」字机库 2.0。首页以原创工业场景开场，滚动或选择「开始探索」可以查看由 Three.js 渲染的机械结构。通过导航可以直接进入个人介绍、作品、简历和工作台。拼豆按钮可切换生活片段，站主可在快捷面板直接操作待办和常用导航。

空数据库的显示名为「示例站主」。在工作台的「站点设置」修改名称、介绍和首页图片，图片显示在「关于我」区域。作品、待办、常用导航及简历使用原有存储和访问规则，无需为这个版本迁移数据。

首页使用按需加载的 Three.js 和 GSAP ScrollTrigger。减少动态效果、节省流量或 WebGL 2 不可用时，保留静态画面和直接导航。场景素材由构建脚本打包，运行时无需外部 CDN。

## Windows 本地运行

1. 从 GitHub 的 `main` 下载源码 ZIP 并完整解压，或克隆仓库。打开同时含 `package.json` 和 `local/` 的文件夹。
2. 安装 [Node.js 24 LTS](https://nodejs.org/zh-cn/download)，保留安装器自带的 npm。双击 `Start.cmd` 启动，首次启动需要联网安装依赖。也可以在项目文件夹打开 PowerShell，运行以下命令。

   ```powershell
   node --version
   npm.cmd --version
   npm.cmd ci
   npm.cmd start
   ```

3. 浏览器打开 [http://127.0.0.1:8787/](http://127.0.0.1:8787/)。点「工作台」管理待办、链接和作品，点「查看简历」上传 PDF。
4. 在启动窗口按 `Ctrl+C` 停止。如果 Windows 询问是否终止批处理，输入 `Y` 并回车。下次从同一文件夹运行 `npm.cmd start`，再打开相同地址，数据会继续保留。

本地版已验证 Windows，其他系统未经验证。ZIP 里是源码，启动命令会构建页面及其资源并启动本机服务。本机模式只监听 `127.0.0.1`，使用安装所在电脑的访问边界。同一台电脑上能访问该端口的本机进程也能访问页面。运行无需 GitHub、ChatGPT 登录、Sites、云资源或密钥，安装完成后可以断网使用，手动打开的网页快链仍需能访问其目标网站。

### 数据、备份与重新开始

- 默认数据在项目的 `.local-data/workspace.sqlite`。待办、链接、站点设置、图片和简历都在这个 SQLite 数据库中。首次启动只有匿名示例名称、示例介绍和占位图，待办、链接、作品和上传列表为空。
- **备份**时先停止网站，确认使用同一目录的实例已退出，然后复制整个 `.local-data` 目录。**恢复**时先停止网站，把当前目录移到一边备存，再将备份复制回原位置。也可以直接对备份的副本使用 `--data-dir`。
- **重新开始**时先停止网站，把 `.local-data` 移到其他位置保留，再按原命令启动。若想保留原目录并另开一份空数据，可在启动时指定一个新的目录。要继续使用这份数据，重启时传入相同的路径。

  ```powershell
  npm.cmd start -- --data-dir ".local-data/第二份" --port 8788
  ```

  此时打开 [http://127.0.0.1:8788/](http://127.0.0.1:8788/)。数据目录和数据库已加入 Git 忽略规则，备份建议保存在仓库外。

### 常见问题

- **找不到 `node` 或 `npm.cmd`**。安装 Node.js 24 LTS 和 npm 后重新打开 PowerShell。`node --version` 应显示 `v24` 开头。PowerShell 阻止 `npm.ps1` 时，请使用上面的 `npm.cmd`。
- **提示缺少依赖**。确认当前目录含 `package.json` 和 `package-lock.json`，联网运行 `npm.cmd ci`。`npm.cmd ci` 完成后再运行 `npm.cmd start`。
- **端口被占用**。如果之前已启动本地版，先检查原窗口或直接打开原网址。也可以执行 `npm.cmd start -- --port 8788`，按窗口显示的网址访问。

## 开发与 ChatGPT Sites 版

本地版和 Sites 版共用界面与业务逻辑，各自使用独立存储。Sites 版由平台处理 ChatGPT 登录和部署，使用 D1 与 R2。运行 Windows 本地版时，上面的步骤已经够用。

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build
```

构建产物位于 `dist/server/index.js`。测试覆盖 Worker 和本地模式，无需 Sites 账号或云资源。

### 浏览器回归测试

运行 `npm run test:browser`，测试会启动独立的本地服务和临时数据库，结束后自动清理。测试使用 Chromium，以 1440 × 900 和 390 × 844（触控模拟）检查多标签页确认删除、浏览器后退时按回车、读写顺序、滚动恢复和导航编辑。普通启动和 `npm test` 无需安装浏览器。

可用环境变量 `CHROMIUM_PATH` 指定本机 Chromium 或 Chrome 的可执行文件。Linux 默认优先使用 `/usr/bin/chromium`。也可以先运行 `npx playwright-core install chromium`，使用 Playwright 下载的浏览器。

## 配置自己的 Sites 实例

1. 创建自己的 Sites 项目，使用私有访问范围。复制 `.openai/hosting.example.json` 为 `.openai/hosting.json`，填写新项目的 ID。构建脚本会将本地托管配置复制到 `dist/.openai/`。实际配置已加入 Git 忽略规则。
2. 为新项目绑定独立的 D1 和私有 R2。代码读取的绑定名分别为 `DB` 和 `BUCKET`。部署时随源码提供 `drizzle/`，按编号应用迁移来创建空表。DDL 不含业务数据，简历、待办、导航、作品和图片要在新实例中重新录入或上传。
3. 使用 Sites 的 ChatGPT 登录和平台注入的可信身份。单站主实例应在运行环境设置 `SITE_OWNER_ID`，填写该实例内平台辨认出的站主 ID。保持私有访问范围，直到用站主和其他账号检查过权限。此 Worker 依赖 Sites 处理登录并注入身份，独立托管需要另行实现可信认证，切勿把浏览器提交的身份请求头用作认证。
4. 在独立实例上检查登录、工作台读写和私有文件访问。这些操作会使用新实例的资源，原站的数据库、文件和账号配置不会随源码迁移。

## 协作与代码入口

| 路径 | 职责 |
| --- | --- |
| `worker.mjs` | 请求路由、访问控制、首页和工作台概览 |
| `records.mjs`、`record-pages.mjs` | 待办和常用导航的数据读写、表单与列表渲染 |
| `settings.mjs`、`about.mjs`、`home-image.mjs` | 显示名、关于我、首页图片 |
| `projects.mjs`、`resume.mjs` | 作品和私有简历 |
| `assets/navigation.js`、`assets/page.js` | 站内跳转、滚动恢复、页面读取 |
| `assets/workspace-forms.js`、`assets/workspace-list.js`、`assets/project-cover.js` | 表单提交、列表同步和批量操作、作品封面处理 |
| `browser/workspace.mjs` | 桌面和手机宽度的浏览器回归测试 |
| `drizzle/`、`*.test.mjs` | 数据库迁移和自动化测试 |
| `local/` | 本机 HTTP 服务与 SQLite 存储 |

开发者和 Agent 从 `main` 拉取最新源码，再各自创建分支。提交前运行测试和构建，在 GitHub 拉取请求中写明改动与验证结果。数据库结构有变更时追加迁移。真实站点配置、账号标识、密钥、资料文件以及 `dist/` 和 `node_modules/` 都应留在各自的环境里。

## 授权与依赖

当前源码未附项目许可证。再分发或在其他项目中使用前，请向代码权利人确认授权。第三方依赖版本见 `package-lock.json` 和 `pnpm-lock.yaml`，依赖各自适用其发布时附带的许可证。构建会同时包含 PDF.js 的许可证文件。

## 作品详情的访客访问

默认仅站主可访问作品详情。若要通过直链公开指定作品，在托管环境配置好 `SITE_OWNER_ID` 后，将 `PUBLIC_PROJECT_IDS` 设为用英文逗号分隔的作品 ID，例如 `12,35`。ID 可从作品详情地址 `/projects/12/` 读取。仅在平台允许访客访问站点时生效，本地模式不启用。

名单内且已上架的作品会向访客展示完整详情、链接和封面，并允许搜索引擎收录。请先确认这些内容可公开。仅勾选「在首页展示」不会开放访客权限。下架或移出名单会阻止新的访客请求，已缓存的图片和搜索引擎快照可能仍会保留。
