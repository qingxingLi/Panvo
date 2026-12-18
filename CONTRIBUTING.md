# 参与贡献 (Contributing to Panvo)

欢迎为 **Panvo** 提交 Issue、功能建议或 Pull Request！

## 开发环境要求

- macOS 13+（Apple Silicon 或 Intel）
- Node.js >= 20.0.0

## 本地开发流程

1. 克隆仓库并安装依赖（`postinstall` 会自动应用 `patches/electron-chrome-extensions/` 中的兼容补丁）：
   ```bash
   git clone https://github.com/qingxingLi/panvo
   cd panvo
   npm install
   ```
2. 常用命令：
   ```bash
   # 语法检查
   npm run lint:syntax

   # 运行单元测试
   npm test

   # 构建 macOS .app 包
   npm run build:app

   # 打包 .dmg 安装镜像
   npm run build:dmg

   # 增量同步源码并签名（开发证书或 ad-hoc）
   npm run sign:dev
   ```

## 代码与提交规范

- 保持轻量依赖原则，优先使用 Node.js 与 Electron 内置 API。
- 修改 `src/` 下的任何 JavaScript 文件后，请先运行：
  ```bash
  npm run lint:syntax && npm test
  ```
- **兼容性说明**：Panvo 早期开发代号为 Cayo，为保证老用户升级后本地数据不丢失，底层存储分区键名（如 `persist:cayo_*`）保持向后兼容，请勿随意修改底层分区标识。
- 提交 PR 前请确保不包含个人隐私数据、本地签名证书（`.p12` / `.cer`）、大型媒体素材或临时构建产物。

## 提交 Bug 反馈

提交 Bug Issue 时，建议前往 Panvo **设置 → 关于 → 导出日志数据…** 导出诊断日志（导出过程已自动对敏感凭证与本机用户名脱敏），并附在 Issue 中以便快速定位问题。
