# dsh-balance

English | [简体中文](./README.md)

[![Check](https://github.com/LunaVeL-Li/dsh-balance/actions/workflows/check.yml/badge.svg)](https://github.com/LunaVeL-Li/dsh-balance/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

A third-party balance plugin for DeepSeek Harness (DSH). It shows your current DeepSeek account balance in the sidebar footer and adds a settings page under **Settings → Balance** for status, refresh controls, and credential configuration.

![dsh-balance preview (sample data)](./preview.png)

> The account name and balance in the preview are fictional sample data. The interface may change with DSH releases. dsh-balance is not an official DeepSeek project.

## Features

- **Sidebar balance**: shows the total balance above the account area at the bottom of the left sidebar. When granted credit is present, a second line shows that amount.
- **Details on hover**: hover over the balance to see the total balance, topped-up balance, granted credit, last update time, and data source.
- **Settings page**: under **Settings → Balance**, view the current source, balance breakdown, last update time, and error details, and save, replace, or clear the fallback API key.
- **Display and refresh controls**: hide or restore the sidebar balance. Turning it off hides the sidebar entry immediately and pauses automatic refresh; manual refresh remains available on the settings page. The automatic refresh interval is configurable (15–3600 seconds; default 30 seconds).
- **Two balance sources**: prefer the DeepSeek account session managed by DSH; when it is unavailable, query the official REST endpoint with an API key.
- **Startup cache**: show the last successful cached result immediately and retry while DSH's account service is warming up.
- **Lightweight**: no third-party runtime dependencies, no telemetry, analytics, or advertising, and no connections to third-party analytics services.

## Requirements

- DeepSeek Harness Desktop 0.2.3 or newer. Currently verified on `0.3.0-rc.4`; other versions have not been tested.
- Uses the DSH client slots `sidebar.footer.action` and `settings.section`.
- Node.js 22 or newer is only needed for syntax checks during development.

## Installation

The commands below use macOS paths as an example. On other platforms, set `DSH_CLI` to your local DSH CLI path.

1. Point `DSH_CLI` at the DSH CLI. The default location on macOS is:

   ```sh
   export DSH_CLI="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
   ```

2. Install into the `desktop` profile:

   ```sh
   "$DSH_CLI" plugin --profile desktop add github:LunaVeL-Li/dsh-balance
   ```

   Alternatively, clone the source and install from the local directory:

   ```sh
   git clone https://github.com/LunaVeL-Li/dsh-balance.git
   cd dsh-balance
   "$DSH_CLI" plugin --profile desktop add "$PWD"
   ```

3. Fully quit and reopen DeepSeek Harness.

### Uninstall

```sh
"$DSH_CLI" plugin --profile desktop remove dsh-balance
```

Uninstalling does not remove local plugin settings or the balance cache. To delete all local plugin data, remove the two files listed under [Privacy and data](#privacy-and-data).

### Not showing after installation?

- Check that `dsh.profile.bundles` in `~/.dsh/profiles/desktop/package.json` includes `dsh-balance`.
- `dsh plugin add` delegates to pnpm. If an existing dependency prevents the profile from being updated, run `remove dsh-balance` first, then retry `add`.
- After changing source code, reinstall the local directory and fully restart DSH before expecting client changes to appear.

## Usage

After installing and restarting DSH, the balance appears at the bottom of the left sidebar. Hover over it for details. Under **Settings → Balance**, you can:

- view the current source, total balance, topped-up/granted breakdown, last update time, and error details;
- use the **在侧栏显示余额** ("Show balance in sidebar") switch to hide or restore the sidebar balance immediately; turning it off pauses automatic refresh;
- set the automatic refresh interval (15–3600 seconds; default 30 seconds);
- enter, replace, or clear the fallback API key;
- click **立即刷新** ("Refresh now") to query the balance immediately.

### Balance sources and states

Balance queries use the following order:

1. **DSH account session** (default): read through the host's `deepseekAccount.getBalance(...)` interface. Credentials are managed by DSH; no separate API key is required.
2. **Official REST API** (fallback): use the API key saved in the settings page, or `DEEPSEEK_API_KEY` from the host credential store, to call `GET https://api.deepseek.com/user/balance`.

The sidebar can show these states:

| State | Sidebar behavior | Meaning |
| --- | --- | --- |
| `ok` | Shows the balance | A valid balance was obtained from the active source |
| `loading` | Shows `…`, or the cached amount if available | Startup or DSH's account service is not ready yet |
| `signed-out` | Shows `未登录` ("signed out") | Account balance is unavailable and no usable API key is configured |
| `error` | Shows `…` with a red status dot | A REST query failed; the settings page shows the error |

After a successful query, the host stores the amounts, currency, source, and update time in a local cache so the last known balance can be shown immediately on the next start.

## Privacy and data

dsh-balance collects no telemetry and includes no third-party analytics or advertising components. Apart from using DSH's account service, the plugin itself makes no network requests other than the official DeepSeek balance endpoint; the REST endpoint is contacted only when an API key is available.

The local HTTP routes explicitly declare `auth: "required"` and only accept requests authenticated by the DSH host. The package also requires DSH 0.2.3 or newer through `engines.dsh`: earlier releases do not enforce this route-authentication policy and are therefore unsupported.

Local data lives under `$DSH_HOME` when set, or `~/.dsh` otherwise:

| File | Contents | Notes |
| --- | --- | --- |
| `dsh-balance.json` | `apiKey`, `enabled`, `intervalSec` | Saved settings. `apiKey` is stored in **plaintext**; newly created files have mode `0600`. This is not the system keychain. |
| `dsh-balance-cache.json` | Total, topped-up, granted credit, currency, source, update time | The last successful query, with no API key. |

- A saved API key is used only in the host process and is returned to the settings page as a masked value; the full key does not appear in frontend state.
- Never post `dsh-balance.json`, an API key, real account information, or an unredacted balance screenshot in issues, discussions, or logs.
- Before reporting a security issue, read [SECURITY.md](./SECURITY.md). Do not disclose exploitation details or credentials in a public issue.

## Technical notes

- The host entry point is `lib/index.js`; the client entry point is `lib/client.js`. Settings and cache live under `DSH_HOME` when set, otherwise `~/.dsh`.
- A query tries the DSH account service first, then the REST fallback. If the account service is not ready and no API key is available, the host retries after `400 / 800 / 1500 / 2500 / 4000` ms. It stays in the `loading` state during warm-up without replacing an existing cached result with empty data.
- Automatic refresh runs on a host timer, with the interval clamped to 15–3600 seconds. While the sidebar display is enabled, reading state also triggers a non-forced refresh when the data is older than 30 seconds. Turning **在侧栏显示余额** ("Show balance in sidebar") off clears the timer and prevents state reads, settings changes, and startup from starting automatic queries; turning it back on triggers an immediate query. Manual refresh remains available while the display is off, forces an immediate query, and may continue warm-up retries.
- While the sidebar display is enabled, the sidebar component reads local state every 1.2 seconds until the state is `ok`, then every 10 seconds. Turning the display off hides the balance immediately and stops polling. The settings page loads on mount and after each action; it does not continuously poll.
- Local web routes:

  | Method | Path | Purpose |
  | --- | --- | --- |
  | GET | `/dsh-balance/state` | Return the balance snapshot |
  | GET / POST | `/dsh-balance/settings` | Read or update settings; POST accepts `apiKey`, `enabled`, and `intervalSec`; `apiKey: "-"` clears the stored key |
  | POST | `/dsh-balance/refresh` | Query the balance immediately |

## Known limitations

- The plugin interface is currently available in Simplified Chinese only.
- The minimum DSH version is 0.2.3, as declared by `engines.dsh`; only DeepSeek Harness Desktop `0.3.0-rc.4` has actually been tested.

## Development

There is no build step or third-party runtime dependency. Use Node.js 22 or newer to syntax-check both entry points:

```sh
npm run check
```

After changing the source, reinstall the current directory and fully restart DSH:

```sh
"$DSH_CLI" plugin --profile desktop add "$PWD"
```

The client bundle is materialized when DSH starts, so changes to `lib/client.js` require a restart to take effect.

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before contributing.

## License

[MIT](./LICENSE) © LunaVeL
