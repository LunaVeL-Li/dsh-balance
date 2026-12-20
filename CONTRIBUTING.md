# 参与贡献

感谢你愿意改进 dsh-balance！

## 开始之前

- 提交 issue 前，请先搜索是否已有相同的问题。
- 涉及安全漏洞时不要公开提交 issue，请按 [SECURITY.md](./SECURITY.md) 的方式反馈。
- 不要在 issue、截图或日志中暴露 API Key、账户凭据、完整的 `~/.dsh/dsh-balance.json` 或带有未打码个人信息的余额截图。

## 开发环境

- 需要 Node.js 22 或更新版本，以及 DeepSeek Harness 桌面版。
- 项目没有构建步骤，也没有第三方运行时依赖。
- 安装本地开发副本：

  ```sh
  export DSH_CLI="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
  "$DSH_CLI" plugin --profile desktop add "$PWD"
  ```

- 每次修改客户端代码后重启 DSH。运行 `npm run check` 可以检查两个入口文件的语法。

## 提交改动

1. 从 `main` 创建分支。
2. 保持改动聚焦，并更新相关的 README（中文和英文）或注释。
3. 运行 `npm run check`。
4. 如果你能测试界面，请在真实 DSH 中验证余额显示和设置页。
5. 提交 PR，说明改了什么、为什么改以及如何测试。

新增依赖前请先开 issue 讨论：这个插件希望保持安装轻量，并避免不必要的网络请求。
