# 参与贡献 (Contributing to Panvo)

欢迎为 **Panvo** 提交 Issue、功能建议或 Pull Request！

## 开发环境要求

- macOS 13+（Apple Silicon 或 Intel）
- Node.js >= 20.0.0

## 本地开发流程

1. 克隆仓库并进入项目目录。
2. 直接使用项目中已准备好的依赖运行（**注意**：如依赖目录中存在针对 `electron-chrome-extensions` 的本地兼容补丁，请勿随意覆盖 `node_modules`）。
3. 启动或打包应用：
   ```bash
   # 语法检查
   npm run lint:syntax

   # 运行单元测试
   npm test

   # 构建 macOS .app 包
   npm run build:app

   # 同步源码并签名（开发证书或 ad-hoc）
   npm run sign:dev
   ```

## 代码与提交规范

- 保持零多余第三方依赖原则，优先使用 Node.js 与 Electron 内置 API。
- 修改 `src/` 下的任何 JavaScript 文件后，请务必先运行：
  ```bash
  npm run lint:syntax && npm test
  ```
- 请勿修改或破坏既有用户数据的本地分区与兼容迁移路径（如历史 `persist:cayo_*` 分区名）。
- 提交 PR 前请确保不包含个人隐私数据、本地签名证书（`.p12` / `.cer`）、大型媒体素材或临时构建产物。

## 提交 Bug 反馈

提交 Bug Issue 时，建议前往 Panvo **设置 → 关于 → 导出日志数据…** 导出诊断日志（导出过程已自动对敏感凭证与本机用户名脱敏），并附在 Issue 中以便快速定位问题。
