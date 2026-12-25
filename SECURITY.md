# 安全策略

## 支持的版本

安全修复会应用到最新的主分支和最新发布版本。

## 报告漏洞

请不要通过公开 issue 报告安全问题，也不要附上 API Key、账户凭据或完整的本地配置文件。

请优先使用 GitHub 的私密漏洞报告入口：

<https://github.com/LunaVeL-Li/dsh-balance/security/advisories/new>

如果该入口不可用，请只提交一个不包含利用细节和敏感数据的最小 issue，说明你想进行私密沟通。

如果怀疑 API Key 已经泄露，请立即到 DeepSeek 平台吊销并重新生成；清理本机文件不能替代吊销。

## 安全相关设计

- 兜底 API Key 仅保存在宿主侧，发往前端的只有掩码。
- 缓存文件只包含余额数字、币种、来源和更新时间。
- 插件只访问 `https://api.deepseek.com/user/balance`。
- 本地 HTTP 路由显式使用 DSH 的 `auth: "required"` 认证策略；`package.json` 的 `engines.dsh` 要求 DSH 0.2.3 或更新版本，避免旧版本忽略路由认证要求。
- 这是本地桌面插件，DSH 的登录态和本地配置文件仍需要宿主账户的基本保护。
