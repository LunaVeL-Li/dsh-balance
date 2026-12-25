/**
 * dsh-balance — Host 半侧
 *
 * 取余额有两条路，互不干扰：
 *   1. DSH 自己的账号登录态：`ctx.get("deepseekAccount").getBalance(...)`（不需要 API Key）；
 *   2. 官方 REST：`https://api.deepseek.com/user/balance`（需要 API Key，作兜底）。
 *
 * 两条都试，先 1 后 2；Key 只在宿主进程里用，永远不下发前端（只回掩码）。
 *
 * 路由：
 *   GET  /dsh-balance/state     余额快照（前端轮询这个）
 *   GET  /dsh-balance/settings  设置（key 已掩码）
 *   POST /dsh-balance/settings  改设置 {apiKey?, intervalSec?, enabled?}
 *   POST /dsh-balance/refresh   立刻查一次
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { request as httpsRequest } from "node:https";

const BALANCE_URL = "https://api.deepseek.com/user/balance";
const STATE_ROUTE = "/dsh-balance/state";
const SETTINGS_ROUTE = "/dsh-balance/settings";
const REFRESH_ROUTE = "/dsh-balance/refresh";
const HTTP_TIMEOUT_MS = 8000;
const ACCOUNT_TIMEOUT_MS = 5000;
const STALE_MS = 30_000;
// 宿主刚启动时账号服务往往还没就绪（凭据未加载完），这时 getBalance 会先回 null。
// 用一串快速重试把这个窗口盖掉，期间对外报 "loading"，不报 "signed-out"。
const WARMUP_DELAYS = [400, 800, 1500, 2500, 4000];
const MIN_INTERVAL_SEC = 15;
const DEFAULT_INTERVAL_SEC = 30;

export function apply(ctx) {
  const home = process.env.DSH_HOME || join(homedir(), ".dsh");
  const configPath = join(home, "dsh-balance.json");
  const cachePath = join(home, "dsh-balance-cache.json");

  let settings = readSettings(configPath);
  const cached = readCache(cachePath);
  const snapshot = {
    // 先用上次成功取到的值垫底，启动瞬间就有数字，随后再被真实值覆盖。
    status: cached ? "ok" : "loading",
    total: cached ? cached.total : null,
    granted: cached ? cached.granted : null,
    toppedUp: cached ? cached.toppedUp : null,
    currency: cached ? cached.currency : "CNY",
    source: cached ? cached.source : "",
    updatedAt: cached ? cached.updatedAt : 0,
    error: "",
    accountHint: "",
    ...(cached ? { cached: true } : {}),
  };

  let inflight = null;
  let timer = 0;
  let warmup = 0;
  let warmupTimer = 0;

  function clearWarmup() {
    warmup = 0;
    if (warmupTimer) {
      clearTimeout(warmupTimer);
      warmupTimer = 0;
    }
  }

  function warmingUp(hint, manual) {
    if (!manual && !settings.enabled) return null;
    if (warmup >= WARMUP_DELAYS.length) return null;
    const delay = WARMUP_DELAYS[warmup++];
    if (warmupTimer) clearTimeout(warmupTimer);
    warmupTimer = setTimeout(() => {
      warmupTimer = 0;
      if (manual || settings.enabled) refresh(true, manual).catch(() => {});
    }, delay);
    return {
      status: "loading",
      source: "",
      currency: "CNY",
      total: null,
      granted: null,
      toppedUp: null,
      error: "",
      accountHint: hint,
      warmingUp: true,
    };
  }

  function schedule() {
    if (timer) {
      clearInterval(timer);
      timer = 0;
    }
    if (!settings.enabled) {
      clearWarmup();
      return;
    }
    const interval = Math.max(MIN_INTERVAL_SEC, settings.intervalSec) * 1000;
    timer = setInterval(() => {
      refresh(true).catch(() => {});
    }, interval);
  }

  function refresh(force, manual = false) {
    if (inflight) return inflight;
    if (!force && Date.now() - snapshot.updatedAt < STALE_MS && snapshot.status === "ok") {
      return Promise.resolve(snapshot);
    }
    inflight = collect(manual)
      .then((result) => {
        if (result.status === "loading" && snapshot.total !== null && snapshot.status === "ok") {
          // 已经有值（缓存或上一轮）就先顶着，别把数字换回空白。
          snapshot.warmingUp = true;
          return snapshot;
        }
        if (result.status === "ok") {
          clearWarmup();
          delete snapshot.cached;
          Object.assign(snapshot, result, { updatedAt: Date.now() });
          delete snapshot.warmingUp;
          writeCache(cachePath, snapshot);
          return snapshot;
        }
        Object.assign(snapshot, result, { updatedAt: Date.now() });
        delete snapshot.warmingUp;
        return snapshot;
      })
      .catch((error) => {
        snapshot.status = "error";
        snapshot.error = describe(error);
        return snapshot;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  async function collect(manual) {
    let accountHint = "";
    // 1) DSH 账号登录态
    const account = safeAccountService(ctx);
    if (account) {
      const fromAccount = await readAccount(account);
      if (fromAccount) return fromAccount;
      accountHint = lastAccountHint;
    }
    // 2) 官方 REST（我们的配置 key，或宿主凭据里的 DEEPSEEK_API_KEY）
    const key = settings.apiKey || (await readPlatformKey(ctx));
    if (!key) {
      const pending = warmingUp(accountHint, manual);
      if (pending) return pending;
      return {
        status: "signed-out",
        source: "",
        currency: "CNY",
        total: null,
        granted: null,
        toppedUp: null,
        error: accountHint || "未登录 DeepSeek 账号，也没有可用的 API Key",
        accountHint,
      };
    }
    try {
      const rest = await fetchOfficial(key);
      return { status: "ok", source: "apikey", error: "", accountHint, ...rest };
    } catch (error) {
      return {
        status: "error",
        source: "",
        currency: "CNY",
        total: null,
        granted: null,
        toppedUp: null,
        error: "API Key 查询失败：" + describe(error),
        accountHint,
      };
    }
  }

  let lastAccountHint = "";

  async function readAccount(account) {
    lastAccountHint = "";
    let result;
    try {
      result = await withTimeout(
        Promise.resolve(
          account.getBalance({
            version: String(process.env.DSH_CLIENT_VERSION || process.env.DSH_VERSION || "") || "unknown",
            locale: String(process.env.DSH_LOCALE || "") || "zh_CN",
            timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
          }),
        ),
        ACCOUNT_TIMEOUT_MS,
        "账号余额接口超时",
      );
    } catch (error) {
      lastAccountHint = "账号余额接口失败：" + describe(error);
      return null;
    }
    if (!result) {
      lastAccountHint = "未登录 DeepSeek 账号";
      return null;
    }
    if (result.status !== "ready") {
      lastAccountHint = "账号余额未就绪（" + String(result.status || "unknown") + "）";
      return null;
    }
    const normalize = (list) =>
      (Array.isArray(list) ? list : [])
        .map((wallet) => ({
          balance: toNumber(wallet && wallet.balance),
          currency: String((wallet && wallet.currency) || "CNY").toUpperCase(),
        }))
        .filter((wallet) => wallet.balance !== null);
    const normal = normalize(result.value);
    const bonus = normalize(result.bonusWallets);
    const all = normal.concat(bonus);
    if (!all.length) {
      lastAccountHint = "账号没有可用的余额钱包";
      if ((result.value || []).length || (result.bonusWallets || []).length) {
        lastAccountHint = "账号钱包字段不可用";
      }
      return null;
    }
    const sum = (list) => list.reduce((total, wallet) => total + wallet.balance, 0);
    const preferred =
      all.find((wallet) => wallet.currency === "CNY" && wallet.balance > 0) ||
      all.find((wallet) => wallet.balance > 0) ||
      all.find((wallet) => wallet.currency === "CNY") ||
      all[0];
    return {
      status: "ok",
      source: "account",
      currency: preferred.currency,
      total: round(sum(all.filter((wallet) => wallet.currency === preferred.currency))),
      granted: round(sum(bonus.filter((wallet) => wallet.currency === preferred.currency))),
      toppedUp: round(sum(normal.filter((wallet) => wallet.currency === preferred.currency))),
      error: "",
      accountHint: "",
    };
  }

  try {
    ctx.effect(() => {
      schedule();
      if (settings.enabled) refresh(true).catch(() => {});
      return () => {
        if (timer) clearInterval(timer);
        timer = 0;
      };
    });
  } catch (error) {
    schedule();
  }

  try {
    ctx.inject(["webServer"], (hostCtx) => {
      const register = (route, handler) => {
        try {
          hostCtx.webServer.register({ kind: "exact", path: route, handler, auth: "required" });
        } catch (error) {
          console.error("[dsh-balance] route registration failed:", route, error);
        }
      };

      register(STATE_ROUTE, (request, response) => {
        if (request.method !== "GET") return reject(response, 405, "GET");
        if (settings.enabled && Date.now() - snapshot.updatedAt > STALE_MS) refresh(false).catch(() => {});
        sendJson(response, publicState());
      });

      register(SETTINGS_ROUTE, (request, response) => {
        if (request.method === "GET") {
          sendJson(response, publicSettings());
          return;
        }
        if (request.method !== "POST") return reject(response, 405, "GET, POST");
        readJsonBody(request)
          .then((body) => {
            const next = { ...settings };
            if (typeof body.apiKey === "string") {
              const key = body.apiKey.trim();
              // 空串 = 保持不变；"-" = 清除
              if (key === "-") next.apiKey = "";
              else if (key) next.apiKey = key;
            }
            if (typeof body.enabled === "boolean") next.enabled = body.enabled;
            if (Number.isFinite(body.intervalSec)) next.intervalSec = clampInterval(body.intervalSec);
            settings = next;
            writeSettings(configPath, settings);
            schedule();
            if (settings.enabled) refresh(true).catch(() => {});
            sendJson(response, publicSettings());
          })
          .catch((error) => reject(response, 400, "application/json", describe(error)));
      });

      register(REFRESH_ROUTE, (request, response) => {
        if (request.method !== "POST") return reject(response, 405, "POST");
        refresh(true, true)
          .then(() => sendJson(response, publicState()))
          .catch((error) => sendJson(response, { ...publicState(), error: describe(error) }));
      });
    });
  } catch (error) {
    /* 没有 webServer 的载体不需要这些路由 */
  }

  function publicSettings() {
    return {
      configured: Boolean(settings.apiKey),
      maskedKey: maskKey(settings.apiKey),
      enabled: settings.enabled,
      intervalSec: settings.intervalSec,
      minIntervalSec: MIN_INTERVAL_SEC,
      source: snapshot.source,
    };
  }

  function publicState() {
    return {
      ...snapshot,
      enabled: settings.enabled,
      intervalSec: settings.intervalSec,
      hasStoredKey: Boolean(settings.apiKey),
    };
  }
}

function safeAccountService(ctx) {
  if (typeof ctx.get !== "function") return null;
  const usable = (account) => account && typeof account.getBalance === "function";
  for (const strict of [true, false]) {
    try {
      const account = ctx.get("deepseekAccount", strict);
      if (usable(account)) return account;
    } catch (error) {
      /* 服务还没挂上：继续尝试下一种取法 */
    }
  }
  return null;
}

async function readPlatformKey(ctx) {
  try {
    const credentials = typeof ctx.get === "function" ? ctx.get("credentials") : null;
    if (!credentials || typeof credentials.resolve !== "function") return "";
    const resolved = await credentials.resolve("DEEPSEEK_API_KEY");
    const value = resolved && typeof resolved === "object" ? resolved.value : resolved;
    return typeof value === "string" ? value : "";
  } catch (error) {
    return "";
  }
}

function withTimeout(promise, ms, message) {
  let timerId = 0;
  const timeout = new Promise((resolve, rejectPromise) => {
    timerId = setTimeout(() => rejectPromise(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timerId));
}

function readCache(path) {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    if (!raw || typeof raw !== "object") return null;
    if (raw.currency !== "CNY") return null;
    const total = typeof raw.total === "number" && Number.isFinite(raw.total) ? raw.total : null;
    if (total === null) return null;
    return {
      total,
      granted: typeof raw.granted === "number" ? raw.granted : null,
      toppedUp: typeof raw.toppedUp === "number" ? raw.toppedUp : null,
      currency: "CNY",
      source: typeof raw.source === "string" ? raw.source : "",
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

function writeCache(path, snapshot) {
  try {
    writeFileSync(
      path,
      JSON.stringify(
        {
          total: snapshot.total,
          granted: snapshot.granted,
          toppedUp: snapshot.toppedUp,
          currency: snapshot.currency,
          source: snapshot.source,
          updatedAt: snapshot.updatedAt,
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );
  } catch {
    /* 缓存失败不影响主流程 */
  }
}

function readSettings(path) {
  const fallback = { apiKey: "", enabled: true, intervalSec: DEFAULT_INTERVAL_SEC };
  try {
    if (!existsSync(path)) return fallback;
    const data = JSON.parse(readFileSync(path, "utf8"));
    return {
      apiKey: typeof data.apiKey === "string" ? data.apiKey.trim() : "",
      enabled: data.enabled !== false,
      intervalSec: clampInterval(data.intervalSec),
    };
  } catch (error) {
    return fallback;
  }
}

function writeSettings(path, settings) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(settings, null, 2) + "\n", { mode: 0o600 });
  } catch (error) {
    console.error("[dsh-balance] failed to save settings:", error);
  }
}

function clampInterval(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_INTERVAL_SEC;
  return Math.min(3600, Math.max(MIN_INTERVAL_SEC, Math.round(number)));
}

function maskKey(key) {
  if (!key) return "";
  if (key.length <= 10) return key.slice(0, 2) + "****";
  return key.slice(0, 6) + "****" + key.slice(-4);
}

function sendJson(response, payload) {
  response.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function reject(response, status, allow, message) {
  const headers = { "cache-control": "no-store" };
  if (allow) headers.allow = allow;
  if (message) headers["content-type"] = "text/plain; charset=utf-8";
  response.writeHead(status, headers);
  response.end(message || "");
}

function readJsonBody(request) {
  return new Promise((resolve, rejectPromise) => {
    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        rejectPromise(new Error("请求体过大"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch (error) {
        rejectPromise(new Error("请求体不是合法 JSON"));
      }
    });
    request.on("error", rejectPromise);
  });
}

function fetchOfficial(apiKey) {
  return new Promise((resolve, rejectPromise) => {
    const req = httpsRequest(
      BALANCE_URL,
      {
        method: "GET",
        headers: { authorization: "Bearer " + apiKey, accept: "application/json" },
        timeout: HTTP_TIMEOUT_MS,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const status = response.statusCode || 0;
          if (status === 401 || status === 403) {
            rejectPromise(new Error("API Key 无效或已过期"));
            return;
          }
          if (status < 200 || status >= 300) {
            rejectPromise(new Error("余额接口返回 " + status));
            return;
          }
          let payload;
          try {
            payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch (error) {
            rejectPromise(new Error("余额接口返回的不是 JSON"));
            return;
          }
          const infos = Array.isArray(payload.balance_infos) ? payload.balance_infos : [];
          const preferred =
            infos.find((item) => String(item.currency).toUpperCase() === "CNY") || infos[0] || {};
          resolve({
            currency: typeof preferred.currency === "string" ? preferred.currency : "CNY",
            total: toNumber(preferred.total_balance),
            granted: toNumber(preferred.granted_balance),
            toppedUp: toNumber(preferred.topped_up_balance),
          });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("余额接口超时")));
    req.on("error", (error) => rejectPromise(new Error(describe(error))));
    req.end();
  });
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function round(value) {
  return Math.round(value * 1e6) / 1e6;
}

function describe(error) {
  if (!error) return "未知错误";
  const message = error.message || String(error);
  if (/ENOTFOUND|EAI_AGAIN/.test(message)) return "网络不可达";
  if (/ETIMEDOUT|超时/.test(message)) return "请求超时";
  if (/CERT|SSL|TLS/i.test(message)) return "TLS 证书校验失败";
  return message;
}
