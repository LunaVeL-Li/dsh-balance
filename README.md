# dsh-balance

[English](./README.en.md) | 简体中文

[![Check](https://github.com/LunaVeL-Li/dsh-balance/actions/workflows/check.yml/badge.svg)](https://github.com/LunaVeL-Li/dsh-balance/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

一个面向 DeepSeek Harness（DSH）的第三方余额显示插件：在侧栏底部显示当前 DeepSeek 账户余额，并在 **设置 → 余额** 中提供状态查看、刷新与凭据配置。

![dsh-balance 界面预览（示例数据）](./preview.png)

> 预览图中的账号和余额均为虚构示例，界面可能随 DSH 版本变化。dsh-balance 不是 DeepSeek 官方项目。

## 功能

- **侧栏余额**：在左侧栏底部的账号区域上方显示总余额；有赠金时另起一行显示赠金金额。
- **明细提示**：将鼠标悬停在余额上，可查看总余额、充值余额、赠金、最近更新时间和数据来源。
- **设置页**：在 **设置 → 余额** 中查看当前来源、余额拆分、最近更新时间和错误说明，并保存、替换或清除兜底 API Key。
- **显示与刷新控制**：可关闭或恢复侧栏余额；关闭时立即隐藏侧栏条目并暂停自动刷新，设置页仍可手动刷新。自动刷新间隔可调（15–3600 秒，默认 30 秒）。
- **两种余额来源**：优先使用 DSH 的 DeepSeek 账号登录态；不可用时，使用 API Key 查询官方 REST 接口。
- **启动缓存**：启动时先展示最近一次成功查询的缓存，并在账号服务预热期间自动重试。
- **轻量**：无第三方运行时依赖，无遥测、统计或广告，也不连接第三方分析服务。

## 环境要求

- DeepSeek Harness 桌面版 0.2.3 或更新版本。当前已在 `0.3.0-rc.4` 上验证；其他版本尚未测试。
- 插件使用 DSH 客户端插槽 `sidebar.footer.action` 和 `settings.section`。
- 仅开发时需要 Node.js 22 或更新版本执行语法检查。

## 安装

以下命令以 macOS 为例。其他平台请将 `DSH_CLI` 替换为本机 DSH CLI 的实际路径。

1. 指定 DSH CLI 的路径。macOS 的默认安装位置为：

   ```sh
   export DSH_CLI="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
   ```

2. 安装到 `desktop` profile：

   ```sh
   "$DSH_CLI" plugin --profile desktop add github:LunaVeL-Li/dsh-balance
   ```

   也可以先克隆源码，再从本地目录安装：

   ```sh
   git clone https://github.com/LunaVeL-Li/dsh-balance.git
   cd dsh-balance
   "$DSH_CLI" plugin --profile desktop add "$PWD"
   ```

3. 完全退出并重新打开 DeepSeek Harness。

### 卸载

```sh
"$DSH_CLI" plugin --profile desktop remove dsh-balance
```

卸载不会删除本机的插件配置和余额缓存。如需彻底清理，请手动删除下文“隐私与数据”列出的两个文件。

### 安装后没有显示？

- 确认 `~/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 中包含 `dsh-balance`。
- `dsh plugin add` 最终会调用 pnpm。如果 profile 中已存在同名依赖，导致这次安装没有更新，请先执行 `remove dsh-balance`，再重新执行 `add`。
- 修改源码后需要重新安装本地目录并完全重启 DSH，客户端改动才会生效。

## 使用

安装并重启 DSH 后，侧栏左下角会出现余额。将鼠标悬停在余额上可查看明细；在 **设置 → 余额** 中可以进行以下操作：

- 查看当前来源、总余额、充值余额/赠金、最近更新时间以及错误说明；
- 使用“在侧栏显示余额”开关立即隐藏或恢复侧栏余额；关闭后自动刷新暂停；
- 设置自动刷新间隔（15–3600 秒，默认 30 秒）；
- 输入、替换或清除兜底 API Key；
- 点击 **立即刷新** 主动查询一次余额。

### 余额来源与状态

余额按以下优先级查询：

1. **DSH 账号登录态**（默认）：通过宿主的 `deepseekAccount.getBalance(...)` 接口读取。凭据由 DSH 管理，无需另外配置 API Key。
2. **官方 REST 接口**（兜底）：使用设置页保存的 API Key，或宿主凭据中的 `DEEPSEEK_API_KEY`，请求 `GET https://api.deepseek.com/user/balance`。

侧栏可能显示以下状态：

| 状态 | 侧栏表现 | 含义 |
| --- | --- | --- |
| `ok` | 显示余额数字 | 已从当前来源取得有效余额 |
| `loading` | 显示 `…`；有缓存时继续显示缓存数字 | 首次启动，或 DSH 账号服务尚未就绪 |
| `signed-out` | 显示“未登录” | 账号余额不可用，且没有可用的 API Key |
| `error` | 显示 `…`，状态点为红色 | REST 查询失败；设置页会显示错误说明 |

成功获取余额后，宿主会把金额、币种、来源和更新时间写入本地缓存，供下次启动时立即展示。

## 隐私与数据

dsh-balance 不收集遥测，也不包含第三方统计或广告组件。插件自身不会连接 DeepSeek 余额接口以外的网络地址：账号来源通过 DSH 宿主提供的账号服务读取；REST 来源仅在使用 API Key 时请求官方余额接口。

本地 HTTP 路由显式声明 `auth: "required"`，只接受经过 DSH 宿主认证的请求；安装包同时通过 `engines.dsh` 要求 DSH 0.2.3 或更新版本。更早的 DSH 版本不会强制执行该路由认证策略，因此不受支持。

本地数据位于 `$DSH_HOME`（未设置时为 `~/.dsh`）：

| 文件 | 内容 | 说明 |
| --- | --- | --- |
| `dsh-balance.json` | `apiKey`、`enabled`、`intervalSec` | 保存的设置。`apiKey` 为**明文**，文件新建时权限为 `0600`，不是系统钥匙串。 |
| `dsh-balance-cache.json` | 总余额、充值余额、赠金、币种、来源、更新时间 | 最近一次成功查询的缓存，不包含 API Key。 |

- 保存的 API Key 仅在宿主进程中使用，并会以掩码形式返回设置页；完整 Key 不会出现在前端状态中。
- 请勿将 `dsh-balance.json`、API Key、真实账户信息或未脱敏的余额截图提交到 Issue、讨论区或日志中。
- 报告安全问题时，请先阅读 [SECURITY.md](./SECURITY.md)，不要在公开 Issue 中披露利用细节或凭据。

## 技术说明

- 宿主入口为 `lib/index.js`；客户端入口为 `lib/client.js`。设置与缓存路径由 `DSH_HOME` 决定，未设置时使用 `~/.dsh`。
- 查询时先尝试 DSH 账号服务，再尝试 REST 兜底。若账号服务尚未就绪且没有可用 API Key，宿主会按 `400 / 800 / 1500 / 2500 / 4000` 毫秒的延迟重试；期间保持 `loading` 状态，但不会用空值覆盖已有缓存。
- 自动刷新由宿主定时器执行，间隔限制在 15–3600 秒。启用侧栏显示时，若数据超过 30 秒未更新，读取状态也会触发一次非强制刷新。关闭“在侧栏显示余额”会清除定时器，之后状态读取、设置变更和启动流程都不会自动查询；重新开启时立即查询一次。手动刷新在关闭状态下仍可用，会立即强制查询并允许继续重试。
- 启用侧栏显示时，侧栏组件在状态不是 `ok` 时每 1.2 秒读取一次本地状态，稳定后每 10 秒读取一次；关闭后立即隐藏余额并停止轮询。设置页在打开时及每次操作后读取，不做持续轮询。
- 本地 Web 路由如下：

  | 方法 | 路径 | 用途 |
  | --- | --- | --- |
  | GET | `/dsh-balance/state` | 返回余额快照 |
  | GET / POST | `/dsh-balance/settings` | 读取或更新设置；POST 可传 `apiKey`、`enabled`、`intervalSec`，其中 `apiKey: "-"` 表示清除已保存的 Key |
  | POST | `/dsh-balance/refresh` | 立即查询一次余额 |

## 已知限制

- 插件界面文案目前仅提供简体中文。
- DSH 最低版本为 0.2.3（由 `engines.dsh` 声明）；目前仅在 DeepSeek Harness 桌面版 `0.3.0-rc.4` 上实测。

## 本地开发

项目无构建步骤、无第三方运行时依赖。使用 Node.js 22 或更新版本检查两个入口文件的语法：

```sh
npm run check
```

修改源码后，重新安装当前目录并完全重启 DSH：

```sh
"$DSH_CLI" plugin --profile desktop add "$PWD"
```

客户端 bundle 在 DSH 启动时物化，因此修改 `lib/client.js` 后必须重启才能看到效果。

欢迎提交 Issue 和 Pull Request；参与前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 许可证

[MIT](./LICENSE) © LunaVeL
