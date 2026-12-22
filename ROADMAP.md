# ROADMAP

- 0.1.0：专业模式桌面 + 真标签浏览器外壳（已交付，灵浏览器）
- 0.2.0：Web OS 框架重构（无标签栏、窗口+程序坞、仿 Mac 设置窗口），
  重点颜值与动画；改名 WebOS
- 0.3.0：改名 Perch Browser；系统思维重做窗口——顶部极简站点胶囊、
  手势/边缘指引前进后退、下载/历史/收藏系统 app 化
- 后续：窗口记忆/分屏、NAS 远程文件/Docker/应用管理、书签同步、
  扩展兼容评估、密码管理、自动更新、签名公证（需开发者账号预算）
- 0.4.0：安装设计 skill（frontend-design/ui-ux-pro-max/web-design-guidelines/
  theme-factory/skill-creator）并按工作流重做 UI——「黄昏栖木」定调，见 DESIGN.md
- 0.5.0：白色纯色主题重做（废弃黄昏栖木），Lucide 黑色线条图标统一一套，
  网页图标 dashboard-icons/纯白底；系统菜单中文替代软件内菜单栏；
  桌面左侧竖排、程序坞放大克制；修绿钮菜单遮挡/窗口直角/最小化动画/
  多窗口 z 序/启动台空白关闭
- 0.6.0：图标风格纠正——程序坞/app 图标 iOS 彩色渐变 squircle+白色 glyph、
  网页 logo 满铺、程序坞/启动台液态玻璃底；只有设置界面保持 Lucide 黑色线条
- 0.7.0：动画与图标质量专项——NAS 版 MOTION 弹簧 tokens 全面搬入、
  程序坞不动点连续映射+真半透明液态玻璃、图标高清链（dashboard SVG/
  站点大图/<64px 不放大/落盘缓存）、桌面拖拽让位

- 0.8.0：液态玻璃与图标质量——LeiBox 调研（MIT+Commons Clause、仅供学习，不抄代码，借鉴 SVG 位移折射自研）；程序坞/启动台白底灰玻璃描边阴影高光；图标 squircle 22.5%/glyph 54%/白底 logo 内边距规范/首字渐变克制。
- 0.9.0（进行中）：统一 Web 图标视觉分析引擎 + 极光网格纯字图标、LeiBox 液态玻璃组件融合、跟随系统日夜模式 + 必应每日高清壁纸、Motion Primitives 动态工具栏、同站单窗口多标签（Firefox 风格滚动条 + 左右切换动画 + 声音静音 + 右键菜单/拆分独立窗口/拖拽排序/`⇧⌘T` 恢复）、零闪烁悬浮面板（缩放/拓展/打印/PDF/HTML/投屏/分享/电脑手机阅读模式）、窗口置顶、最大化拖拽还原、八方向缩放与 `⌘1~9` / `⌃⌥方向键` 快捷平铺。
- 下一轮计划（Web OS 差异化体验）：
  1. 全局快捷命令面板（`⌘K` / 仿 Spotlight：快速输网址、在已打开窗口间秒切、搜书签/历史/商店）；
  2. 启动恢复上次工作区（自动还原退出前打开的窗口位置与尺寸）；
  3. 单站点独立多开会话（多账号隔离容器，支持工作号/个人号同时在线）。
- 计划中（视频解码与 DRM 插件支持）：官方开源 Electron 预编译包默认仅内置 VP8/VP9/AV1/Opus 开源解码器，不含专有 H.264/AAC（AVC）与 Widevine CDM（DRM 版权视频，如部分 B 站 AVC 流/Netflix/腾讯视频）。后续规划切换至含专有编解码器与 Widevine 的 Electron 构建（如 Castlabs Electron for Content Security / 自定义开启 `proprietary_codecs=true` 的 Chromium 构建）以实现全站 100% 原生视频播放。
- 1.0.10（已完成）：反自动化与登录兼容性一/二期（`anti-bot.js`、HTTPS 作用域 `Sec-CH-UA*`、`navigator.userAgentData` 对齐、AI 窗口 OAuth 弹窗兼容、全链路 CDP 保护）、Muse 跨容器权限策略、HUD「接管」按钮修复、Gateway 快照瘦身与防超时、`scripts/gen-release-notes.js` 优先读取双语 CHANGELOG。
- 1.0.11 / 下一阶段计划（扩展生态合规与 Chrome 商店直装）：
  1. 从仓库与安装包中剥离内置魔改扩展（`extensions/muse-panvo-mod`），改为 Panvo 商店插件分类由用户自行安装官方原版；
  2. 将小窗抽屉壳与通用 Electron MV3 兼容层沉淀到 Panvo 宿主层，服务所有侧边栏/高权限 Chrome 扩展；
  3. 接入 Google Chrome Web Store 官方 CRX 直装链路（支持在 Panvo 内浏览商店页一键安装原版扩展，保留本地目录/ZIP 离线安装兜底）。
