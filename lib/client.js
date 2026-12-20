/**
 * dsh-balance — 客户端半侧
 *
 * 两处 UI：
 *   1. 侧栏页脚（sidebar.footer.action）—— 用户名/设置按钮正上方一行余额；
 *   2. 设置页（settings.section）—— 开关、刷新间隔、兜底 API Key、当前状态。
 *
 * 数据只从宿主路由取（`dsh-balance/state`、`dsh-balance/settings`），
 * 任何异常都只降级成一行提示，绝不抛错（装饰性插件不阻塞 boot）。
 */
window.__ModuleLoader__.load({
	id: "dsh-balance",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		const react = require("react");

		const STATE_URL = "dsh-balance/state";
		const SETTINGS_URL = "dsh-balance/settings";
		const REFRESH_URL = "dsh-balance/refresh";
		const POLL_MS = 10000;
		const FAST_POLL_MS = 1200;

		const S = {
			wrap: { display: "flex", flexDirection: "column", gap: "2px", padding: "2px 10px 4px", minWidth: 0 },
			line: { display: "flex", alignItems: "baseline", gap: "6px", minWidth: 0, cursor: "default" },
			label: { fontSize: "11px", opacity: 0.6, whiteSpace: "nowrap", flex: "none" },
			amount: {
				fontSize: "13px",
				fontWeight: 600,
				fontVariantNumeric: "tabular-nums",
				letterSpacing: "0.2px",
				whiteSpace: "nowrap",
				overflow: "hidden",
				textOverflow: "ellipsis",
			},
			hint: { fontSize: "10px", opacity: 0.45, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
			dot: { width: "5px", height: "5px", borderRadius: "50%", flex: "none", opacity: 0.9 },
			panel: { display: "flex", flexDirection: "column", gap: "16px", padding: "4px 0 12px", maxWidth: "560px" },
			row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px" },
			rowLabel: { fontSize: "13px" },
			rowHint: { fontSize: "11px", opacity: 0.5, marginTop: "2px", lineHeight: 1.5 },
			input: {
				padding: "7px 9px",
				fontSize: "13px",
				borderRadius: "7px",
				border: "1px solid rgba(127,127,127,0.35)",
				background: "transparent",
				color: "inherit",
				minWidth: "220px",
				outline: "none",
			},
			button: {
				padding: "6px 12px",
				fontSize: "12px",
				borderRadius: "7px",
				border: "1px solid rgba(127,127,127,0.35)",
				background: "transparent",
				color: "inherit",
				cursor: "pointer",
				whiteSpace: "nowrap",
			},
			card: {
				border: "1px solid rgba(127,127,127,0.22)",
				borderRadius: "10px",
				padding: "12px 14px",
				display: "grid",
				gridTemplateColumns: "auto 1fr",
				gap: "6px 18px",
				fontSize: "12px",
			},
			key: { opacity: 0.55 },
			value: { fontVariantNumeric: "tabular-nums" },
			bad: { color: "#e5484d" },
			warn: { color: "#e2a336" },
			ok: { color: "#3dd68c" },
		};

		const api = (path) => {
			try {
				return new URL(String(path).replace(/^\/+/, ""), document.baseURI).pathname;
			} catch (error) {
				return path;
			}
		};

		function fetchJson(url, init) {
			const options = { cache: "no-store", credentials: "same-origin", ...init };
			return fetch(url, options).then((response) => {
				if (!response.ok) throw new Error("HTTP " + response.status);
				return response.json();
			});
		}

		// “在侧栏显示余额”是跨两个插槽共享的状态：设置页修改后要立即通知侧栏。
		// null 表示尚未读取，避免在拿到设置前先闪现一次侧栏条目。
		let enabled = null;
		let enabledEpoch = 0;
		let enabledRequest = null;
		const enabledListeners = new Set();

		function publishEnabled(next) {
			const value = next !== false;
			if (enabled === value) return;
			enabled = value;
			for (const listener of enabledListeners) {
				try {
					listener(value);
				} catch {
					/* 单个订阅者失败不应阻塞其他订阅者 */
				}
			}
		}

		function applyEnabledSetting(next) {
			enabledEpoch += 1;
			publishEnabled(next);
		}

		function loadEnabledSetting() {
			if (enabledRequest) return enabledRequest;
			const epoch = enabledEpoch;
			enabledRequest = fetchJson(api(SETTINGS_URL))
				.then((settings) => {
					// 请求期间设置页可能已经保存了新值，旧响应不能覆盖它。
					if (epoch === enabledEpoch) publishEnabled(settings && settings.enabled);
				})
				.catch(() => {
					// 设置接口失败时保持原有兼容行为；余额状态本身仍会显示读取错误。
					if (epoch === enabledEpoch && enabled === null) publishEnabled(true);
				})
				.finally(() => {
					enabledRequest = null;
				});
			return enabledRequest;
		}

		function useEnabledSetting() {
			const [value, setValue] = react.useState(enabled);
			react.useEffect(() => {
				enabledListeners.add(setValue);
				setValue(enabled);
				loadEnabledSetting();
				const onVisible = () => {
					if (document.visibilityState === "visible") loadEnabledSetting();
				};
				document.addEventListener("visibilitychange", onVisible);
				return () => {
					enabledListeners.delete(setValue);
					document.removeEventListener("visibilitychange", onVisible);
				};
			}, []);
			return value;
		}

		function useBalance(active) {
			const [state, setState] = react.useState(null);
			const [error, setError] = react.useState("");
			const alive = react.useRef(true);
			const delay = react.useRef(FAST_POLL_MS);
			const timer = react.useRef(0);
			react.useEffect(() => {
				alive.current = true;
				return () => {
					alive.current = false;
					if (timer.current) clearTimeout(timer.current);
				};
			}, []);
			react.useEffect(() => {
				if (!active) return undefined;
				let cancelled = false;
				const tick = () => {
					if (cancelled) return;
					if (timer.current) {
						clearTimeout(timer.current);
						timer.current = 0;
					}
					fetchJson(api(STATE_URL))
						.then((next) => {
							if (!alive.current || cancelled) return;
							setState(next);
							setError("");
							// 宿主还在预热（账号服务未就绪）时快速跟进，稳定后放慢。
							delay.current = next && next.status === "ok" ? POLL_MS : FAST_POLL_MS;
						})
						.catch((cause) => {
							if (!alive.current || cancelled) return;
							setError(cause && cause.message ? cause.message : "读取失败");
							delay.current = FAST_POLL_MS;
						})
						.finally(() => {
							if (!alive.current || cancelled) return;
							timer.current = setTimeout(tick, delay.current);
						});
				};
				tick();
				const onVisible = () => {
					if (document.visibilityState === "visible") tick();
				};
				document.addEventListener("visibilitychange", onVisible);
				return () => {
					cancelled = true;
					if (timer.current) {
						clearTimeout(timer.current);
						timer.current = 0;
					}
					document.removeEventListener("visibilitychange", onVisible);
				};
			}, [active]);
			return { state, error };
		}

		function symbolOf(currency) {
			return String(currency || "CNY").toUpperCase() === "USD" ? "$" : "¥";
		}

		function money(value, currency) {
			if (value === null || value === undefined || !Number.isFinite(Number(value))) return "--";
			const number = Number(value);
			const digits = Math.abs(number) >= 100 ? 2 : Math.abs(number) >= 1 ? 2 : 4;
			return symbolOf(currency) + number.toFixed(digits).replace(/\.?0+$/, (match) => (match.startsWith(".") ? "" : match));
		}

		function statusTone(state) {
			if (!state) return { text: "读取中…", color: "rgba(127,127,127,0.9)" };
			if (state.status === "ok") return { text: state.source === "account" ? "账号" : "API Key", color: "#3dd68c" };
			if (state.status === "signed-out") return { text: "未登录", color: "#e2a336" };
			if (state.status === "error") return { text: "异常", color: "#e5484d" };
			return { text: "读取中…", color: "rgba(127,127,127,0.9)" };
		}

		function FooterBalance() {
			const enabled = useEnabledSetting();
			const { state, error } = useBalance(enabled === true);
			if (enabled !== true) return null;
			const tone = statusTone(state);
			const hasValue = state && state.status === "ok" && state.total !== null;
			const title = state
				? [
						"总余额 " + money(state.total, state.currency),
						"充值余额 " + money(state.toppedUp, state.currency),
						"赠金 " + money(state.granted, state.currency),
						"来源：" + (state.source === "account" ? "DSH 账号" : state.source === "apikey" ? "API Key" : "无"),
						state.error ? "说明：" + state.error : "",
						state.updatedAt ? "更新于 " + new Date(state.updatedAt).toLocaleTimeString() : "",
					]
						.filter(Boolean)
						.join("\n")
				: "余额加载中";
			return react.createElement(
				"div",
				{ style: S.wrap, title: error ? "余额读取失败：" + error : title },
				react.createElement(
					"div",
					{ style: S.line },
					react.createElement("span", { style: { ...S.dot, background: tone.color } }),
					react.createElement("span", { style: S.label }, "余额"),
					react.createElement(
						"span",
						{ style: { ...S.amount, opacity: hasValue ? 1 : 0.55 } },
						hasValue
							? money(state.total, state.currency)
							: state && state.status === "signed-out"
								? "未登录"
								: "…",
					),
				),
				state && state.status === "ok" && state.granted > 0
					? react.createElement("div", { style: S.hint }, "含赠金 " + money(state.granted, state.currency))
					: null,
			);
		}

		function Toggle({ checked, onChange }) {
			return react.createElement(
				"button",
				{
					type: "button",
					onClick: () => onChange(!checked),
					style: {
						...S.button,
						width: "46px",
						padding: "3px",
						borderRadius: "20px",
						display: "flex",
						justifyContent: checked ? "flex-end" : "flex-start",
						background: checked ? "rgba(61,214,140,0.22)" : "transparent",
					},
					"aria-pressed": checked,
				},
				react.createElement("span", {
					style: {
						width: "16px",
						height: "16px",
						borderRadius: "50%",
						background: checked ? "#3dd68c" : "rgba(127,127,127,0.6)",
						display: "block",
					},
				}),
			);
		}

		function SettingsPanel() {
			const [settings, setSettings] = react.useState(null);
			const [state, setState] = react.useState(null);
			const [keyInput, setKeyInput] = react.useState("");
			const [busy, setBusy] = react.useState("");
			const [message, setMessage] = react.useState("");
			const [error, setError] = react.useState("");

			const load = react.useCallback(() => {
				Promise.all([fetchJson(api(SETTINGS_URL)), fetchJson(api(STATE_URL))])
					.then(([nextSettings, nextState]) => {
						applyEnabledSetting(nextSettings && nextSettings.enabled);
						setSettings(nextSettings);
						setState(nextState);
						setError("");
					})
					.catch((cause) => setError(cause && cause.message ? cause.message : "读取失败"));
			}, []);

			react.useEffect(() => {
				load();
			}, [load]);

			const post = react.useCallback(
				(payload, label) => {
					setBusy(label);
					setMessage("");
					fetchJson(SETTINGS_URL, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(payload),
					})
						.then((next) => {
							applyEnabledSetting(next && next.enabled);
							setSettings(next);
							setKeyInput("");
							setMessage(payload.apiKey === "-" ? "已清除保存的 Key" : payload.apiKey ? "Key 已保存" : "设置已更新");
							return fetchJson(api(STATE_URL)).then(setState);
						})
						.catch((cause) => setError(cause && cause.message ? cause.message : "保存失败"))
						.finally(() => setBusy(""));
				},
				[],
			);

			const refresh = react.useCallback(() => {
				setBusy("refresh");
				setMessage("");
				fetchJson(api(REFRESH_URL), { method: "POST" })
					.then((next) => {
						setState(next);
						setMessage("已刷新");
					})
					.catch((cause) => setError(cause && cause.message ? cause.message : "刷新失败"))
					.finally(() => setBusy(""));
			}, []);

			if (!settings) {
				return react.createElement("div", { style: { ...S.rowHint, padding: "8px 0" } }, error ? "读取设置失败：" + error : "加载中…");
			}

			const sourceText =
				state && state.status === "ok"
					? state.source === "account"
						? "DSH 账号登录态（无需 API Key）"
						: "API Key（" + (settings.maskedKey || "已保存") + "）"
					: state && state.status === "signed-out"
						? "未登录，且没有可用的 API Key"
						: state && state.status === "error"
							? "查询失败"
							: state && state.status === "signed-out"
								? "未登录"
								: "读取中…";

			return react.createElement(
				"div",
				{ style: S.panel },
				react.createElement(
					"div",
					null,
					react.createElement("div", { style: { fontSize: "15px", fontWeight: 600 } }, "余额"),
					react.createElement(
						"div",
						{ style: S.rowHint },
						"在侧栏底部用户名上方显示账户余额，定时自动刷新。优先读取 DSH 账号登录态，未登录时才用 API Key 兜底。",
					),
				),

				react.createElement(
					"div",
					{ style: S.card },
					react.createElement("span", { style: S.key }, "当前来源"),
					react.createElement("span", { style: S.value }, sourceText),
					react.createElement("span", { style: S.key }, "总余额"),
					react.createElement(
						"span",
						{ style: { ...S.value, fontWeight: 600 } },
						state && state.status === "ok" ? money(state.total, state.currency) : "--",
					),
					react.createElement("span", { style: S.key }, "充值 / 赠金"),
					react.createElement(
						"span",
						{ style: S.value },
						(state && state.status === "ok" ? money(state.toppedUp, state.currency) : "--") +
							" / " +
							(state && state.status === "ok" ? money(state.granted, state.currency) : "--"),
					),
					react.createElement("span", { style: S.key }, "最近更新"),
					react.createElement(
						"span",
						{ style: S.value },
						state && state.updatedAt ? new Date(state.updatedAt).toLocaleString() : "--",
					),
					state && state.error
						? [
								react.createElement("span", { key: "k", style: S.key }, "说明"),
								react.createElement("span", { key: "v", style: { ...S.value, ...S.warn } }, state.error),
							]
						: null,
				),

				react.createElement(
					"div",
					{ style: S.row },
					react.createElement(
						"div",
						null,
						react.createElement("div", { style: S.rowLabel }, "在侧栏显示余额"),
						react.createElement("div", { style: S.rowHint }, "关闭后侧栏不再显示，并停止自动刷新；设置页仍可手动刷新。"),
					),
					react.createElement(Toggle, {
						checked: settings.enabled,
						onChange: (next) => post({ enabled: next }, "toggle"),
					}),
				),

				react.createElement(
					"div",
					{ style: S.row },
					react.createElement(
						"div",
						null,
						react.createElement("div", { style: S.rowLabel }, "自动刷新间隔"),
						react.createElement("div", { style: S.rowHint }, "单位秒，最少 " + settings.minIntervalSec + " 秒。改完立即生效。"),
					),
					react.createElement("input", {
						type: "number",
						min: settings.minIntervalSec,
						max: 3600,
						defaultValue: settings.intervalSec,
						style: { ...S.input, minWidth: "90px", width: "90px", textAlign: "right" },
						onBlur: (event) => {
							const value = Number(event.target.value);
							if (!Number.isFinite(value) || value === settings.intervalSec) return;
							post({ intervalSec: value }, "interval");
						},
					}),
				),

				react.createElement(
					"div",
					null,
					react.createElement("div", { style: S.rowLabel }, "兜底 API Key"),
					react.createElement(
						"div",
						{ style: S.rowHint },
						settings.configured
							? "已保存：" + settings.maskedKey + "（只用于查询 https://api.deepseek.com/user/balance）"
							: "未保存。仅当 DSH 未登录账号时才需要，填入后只存在本机、不会发给前端。",
					),
					react.createElement(
						"div",
						{ style: { display: "flex", gap: "8px", marginTop: "8px", flexWrap: "wrap" } },
						react.createElement("input", {
							type: "password",
							value: keyInput,
							placeholder: settings.configured ? "输入新 Key 可替换" : "sk-…",
							style: { ...S.input, flex: "1 1 240px" },
							onChange: (event) => setKeyInput(event.target.value),
							onKeyDown: (event) => {
								if (event.key === "Enter" && keyInput.trim()) post({ apiKey: keyInput.trim() }, "key");
							},
						}),
						react.createElement(
							"button",
							{
								type: "button",
								style: { ...S.button, opacity: keyInput.trim() ? 1 : 0.45 },
								disabled: !keyInput.trim() || busy === "key",
								onClick: () => post({ apiKey: keyInput.trim() }, "key"),
							},
							"保存",
						),
						settings.configured
							? react.createElement(
									"button",
									{
										type: "button",
										style: S.button,
										disabled: busy === "key",
										onClick: () => post({ apiKey: "-" }, "key"),
									},
									"清除",
								)
							: null,
					),
				),

				react.createElement(
					"div",
					{ style: { display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" } },
					react.createElement(
						"button",
						{ type: "button", style: S.button, disabled: busy === "refresh", onClick: refresh },
						busy === "refresh" ? "刷新中…" : "立即刷新",
					),
					message ? react.createElement("span", { style: { ...S.value, ...S.ok, fontSize: "12px" } }, message) : null,
					error ? react.createElement("span", { style: { ...S.value, ...S.bad, fontSize: "12px" } }, error) : null,
				),
			);
		}

		function apply(ctx) {
			try {
				ctx.slots.inject("sidebar.footer.action", () =>
					ctx.slots.register(
						{
							name: "sidebar.footer.action",
							id: "dsh-balance",
							order: -10,
						},
						FooterBalance,
					),
				);
			} catch (error) {
				console.error("[dsh-balance] footer slot failed:", error);
			}
			try {
				ctx.slots.inject("settings.section", () =>
					ctx.slots.register(
						{
							name: "settings.section",
							id: "dsh-balance",
							order: 30,
							label: () => "余额",
						},
						SettingsPanel,
					),
				);
			} catch (error) {
				console.error("[dsh-balance] settings slot failed:", error);
			}
		}

		exports.name = "dsh-balance";
		exports.inject = ["slots"];
		exports.apply = apply;
		return module.exports;
	},
});
