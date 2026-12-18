# Cayo Browser 开发经验教训与踩坑记录（Lessons Learned）

本文档集中记录项目迭代过程中定位过的根因、踩坑与规避方案。正式源码保持精简，不再堆积历史修复说明与长篇注释。

---

## 一、Electron 与 macOS 原生视图层级（WebContentsView）

1. **HTML 无法覆盖原生 `WebContentsView`**
   - 现象：菜单、弹窗、边缘前进/后退指引、窗口快速切换浮窗被网页内容遮挡。
   - 根因：`WebContentsView` 位于操作系统原生视图层，z-index 永远高于渲染进程 DOM。
   - 方案：全局弹窗/模态框打开时临时隐藏底层网页视图；需要浮于网页之上的组件（如边缘指引、悬浮工具面板、保存密码气泡、窗口切换预览浮窗）均使用独立的原生 `WebContentsView`，并调用 `addChildView` 置于顶层。

2. **窗口关闭/最小化/开窗动画出现白屏或黑屏闪烁**
   - 现象：关窗或系统 App 盖过网页窗时，动画瞬间闪白/闪黑或掉帧。
   - 根因：在 `capturePage()` 抓帧完成前就将 `W.closing = true` 或触发 `layoutViews()` 隐藏原生视图。
   - 方案：必须先在视图可见状态下完成抓帧并等待快照 `<img>` 解码绘制后，再标记关闭并隐藏原生视图；还原动画结束后保留约 `180ms` 让原生视图完成首帧合成再移除快照；若抓帧超时则立即隐藏重叠视图兜底。

3. **频繁调用 `addChildView` 导致网页跳动闪烁**
   - 现象：每次 `layoutViews()` 都会引起所有打开的网页视图抖动。
   - 方案：仅在窗口 z 序真正发生变化时重排原生子视图；悬浮面板已打开时通过原地热更新 DOM 刷新内容，不重载页面或重挂视图。

4. **窗口拖动/缩放时的 120fps 流畅度与防卡顿**
   - 现象：拖动或缩放主窗口/子窗口时，300+ `calc()` 重排与原生视图频繁 `setBounds` 导致掉帧。
   - 方案：
     - 窗口缩放期间显示单层毛玻璃过渡幕布（`#resize-veil`），隐藏高开销组件与原生视图，松手后一次性重排并淡出；
     - 常规窗口与全屏锁定恒定 `--gs` 缩放比（`0.82`），仅极小窗口时温和缩小；
     - 窗口拖动期间一次性冻结其他未遮挡网页窗口，避免拖动中反复抓帧；
     - 顶层窗口切换预览浮窗在启动后预热，消除首次按 `⌥Tab` 约 1s 的渲染进程冷启动延迟。

---

## 二、网站图标引擎与缓存策略

1. **`favicon.im` 第三方源返回统一灰色 `f` 占位图**
   - 现象：大量国内站点或无图标站点被缓存为灰底白色斜体 `f` 图标。
   - 方案：彻底移除 `favicon.im` 源；当站点原生与高清源均无有效 `>= 96px` 图标时，降级到本地内置矢量图标或浅色液态玻璃首字占位图标。

2. **二级域名独立产品被误套主域名图标（如腾讯系）**
   - 现象：腾讯翻译君、腾讯视频、腾讯文档、QQ 空间等带有二级域名的产品全部错误套用主域名图标，或错误映射 `dashboard-resume` 图标。
   - 方案：`bundledIcon()` 与 `getCustomIcon()` 仅精确匹配当前域名（或去 `www.` 后域名），不抢先回退到根域名；仅当全部原站与高清源失败且 `allowFallback=true` 时才允许兜底；同步清理误缓存文件并递增 `ICON_CACHE_VER`。

3. **浅色/纯白透明图标在白底上隐形 & 像素字节序**
   - 根因：macOS Chromium `nativeImage.toBitmap()` 字节序为 **BGRA** 而非 RGBA；浅色透明 Logo 放在白底 squircle 上会不可见。
   - 方案：按 BGRA 正确解析像素；识别到纯白/极浅透明图标时自动分配 `surface: 'dark'` 深色底板；边缘实心非白色块走 `cover` 满铺 + 边缘主色兜底。

4. **Electron 网络栈优先于 Node `fetch`**
   - 根因：Node 原生 `fetch` 不自动走 macOS 系统代理，国内环境易超时。
   - 方案：图标、壁纸、天气、歌词等请求统一优先使用 Electron `net.fetch`。

---

## 三、中文输入法（IME）与交互细节

1. **中文输入法下输入英文，按一次 Enter 直接触发搜索导致英文带空格**
   - 现象：在 macOS 中文拼音输入法下输入英文，首次按 Enter 本应将英文上屏，结果直接提交搜索并带拼音分词空格。
   - 根因：`keydown` 事件未检查 `e.isComposing`、`e.keyCode === 229` 及 `compositionend` 紧随触发的边界窗口。
   - 方案：为搜索小组件、新标签页搜索框、时钟待办输入框、`⌘K` 命令面板统一监听 `compositionstart`/`compositionend`，在 `e.isComposing || e.keyCode === 229 || imeComposing || (Enter && now - imeEndAt < 80)` 时直接拦截返回。

2. **PingFang SC 非标准字重导致字形粗细不一致**
   - 现象：按钮/下拉菜单中部分中文显得粗细不一。
   - 根因：CSS 中使用了 `font-weight: 550` / `560`，中文字体 PingFang SC 在 macOS 上对非标准百位字重回退不一致。
   - 方案：全局统一使用标准百位字重（`400` / `500` / `600` / `700`）。

3. **程序坞与回收站布局抖动**
   - 现象：开关网页窗口时 Dock 整栏重建闪烁；回收站滚动条出现时内容横跳。
   - 方案：Dock 按 `data-key` 原地复用 DOM 节点与分隔线；回收站容器使用 `scrollbar-gutter: stable` 与 flex 稳定布局。

---

## 四、网页兼容性、登录态与扩展

1. **WebAuthn / Passkey 无限卡在「正在打开安全窗口」**
   - 根因：Electron 原生不含 Chromium 浏览器层的系统 Passkey 安全弹窗 UI。
   - 方案：在启动参数禁用 Blink `WebAuthentication`，让微软/Google/GitHub 等站点直接走密码/验证码/Authenticator 登录。

2. **必应等站点 `ERR_TOO_MANY_REDIRECTS`**
   - 根因：`www.bing.com` 与 `cn.bing.com` 地区 Cookie 冲突。
   - 方案：在导航失败监听中检测 `ERR_TOO_MANY_REDIRECTS` 并自动清理冲突站点 Cookie 后重试一次。

3. **OAuth 登录临时窗误关主窗口**
   - 方案：仅当窗口「初始打开即为登录/OAuth 临时页」且已有其他主窗口时，才判定为临时认证窗并在回调后自动关闭，避免误关主窗口内正常跳转登录的页面。

4. **Chrome 扩展兼容层初始化顺序**
   - 根因：`electron-chrome-extensions` 必须在 `loadExtension` 之前初始化，否则沉浸式翻译、猫抓等扩展无法通过 `chrome.tabs` 识别当前网页；扩展弹窗采用原生悬浮 `WebContentsView` 而不抢占 active tab。

5. **视频解码与 DRM 限制**
   - 现状：开源 Electron 预编译包默认仅内置 VP8/VP9/AV1/Opus，不含专有 H.264/AAC 与 Widevine CDM；需在后续切换到启用 `proprietary_codecs=true` 的构建以支持全站原生播放。
   - 同时需移除 User-Agent 中的 `Electron` 标识，伪装为标准 macOS Chrome，防止视频站误判浏览器不支持。

---

## 五、macOS 打包、签名与默认浏览器

1. **设为默认浏览器后外部软件打开链接无响应**
   - 根因：`Info.plist` 缺少 `CFBundleURLTypes`（`http`/`https` scheme 注册），且主进程未处理单实例锁与冷启动 `open-url` 队列。
   - 方案：在 `scripts/build-app.js` 写入 `CFBundleURLTypes`；在 `src/main.js` 启用 `requestSingleInstanceLock()`，在 `app.on('open-url')` 与 `second-instance` 中缓存待打开 URL 队列并在主窗口就绪后消费。

2. **自定义应用图标被重新打包覆盖**
   - 方案：将正式 `.icns` 固定存放在 `build/icon.icns`，在 `scripts/build-app.js` 中优先复制 `build/icon.icns` 至 `Resources/electron.icns`。

3. **本地开发签名流程**
   - 每次同步修改至 `dist/Cayo Browser.app/Contents/Resources/app/src/` 后，在终端执行 `./scripts/sign-dev.sh` 使用本地 `Cayo Browser Dev` 证书完成重签与启动。
