# 宣发线踩坑与经验手册

归属目录：`.worktrees/promo` ｜ 分支：`track/promo`
允许修改：`README.md`、`README_EN.md`、`CHANGELOG.md`、`promo-assets/`、`scripts/render-panvo-*`、`docs/tracks/promo.md`

## 硬性规范（必守）

1. **禁止触碰业务代码与打包配置**：不得修改 `src/`、`tests/`、`package.json`、`build-*.js` 或 `.github/workflows/`；也不得执行 `git push`、`git tag`、发 Release 或 `codesign`。
2. **文案与视觉禁区**：
   - 所有对外文案、海报、视频字幕、标题、README 和 Release 说明中，内置助理统一称 **`Muse`**，不得出现任何私人昵称。
   - 不在任何图片、标题或宣发稿件中提及生日等私人纪念日话题。
   - 开源仓库链接统一写 `github.com/qingxingLi/panvo`。
3. **素材与版本对齐**：每次发版前以统筹终审后的 `main` 真实功能与测试结果为准，不提前宣传尚未合入主干或未通过验收的功能。

## 核心卖点（参考基线）

- **跨平台免费开源**：macOS（Apple Silicon `.dmg`）+ Windows x64/arm64（安装版 `.exe` + 便携版 `.zip`），附带 `.sha256` 校验文件。
- **空间多窗口工作区**：多窗口自由排布、窄窗自动切换手机响应式布局、跨站重定向保护与独立错误诊断页。
- **液态玻璃 AI 侧边抽屉与角落小窗**：透明实时执行、登录框自动检测与隐私锁、一键「已完成，交还 AI」。
- **内置零依赖本地 MCP 工具**：32 个本地工具、7 类细粒度权限（允许 / 询问 / 关闭）、多 AI 独立隔离容器。
- **Muse 深度集成**：独立账号容器隔离、启动静默预热、快捷键呼出紧凑侧边抽屉、统一权限管控。

## 现有宣传片母版资产

- 竖屏中文（1080×1920, 60fps）：`Panvo宣传片-高清发布母版-竖屏中文-1080p60.mp4`
- 横屏中文（1920×1080, 60fps，B 站）：`Panvo宣传片-高清发布母版-横屏中文-1920x1080-60fps.mp4`
- 横屏英文（1920×1080, 60fps，YouTube）：`Panvo宣传片-高清发布母版-横屏英文-1920x1080-60fps.mp4`
- 渲染脚本：`scripts/render-panvo-v21-release-pack.py`（备份目录：`promo-assets/output/`）
- 待排查项：20s–21s 处曾反馈轻微卡顿，后续出新版母版前注意复查该片段。

## 提交即交接格式

每次完成文案、README、CHANGELOG 或宣传物料更新后，在 `track/promo` 分支提交 commit：

```text
docs(promo): <简短标题>

Changes: <本次更新的文案/图片/视频/文档清单>
Checked: <是否已核对术语、双端下载说明与真实已合入功能>
Risk/Need: <无，或注明需要开发/统筹提供的截图或版本信息>
```
