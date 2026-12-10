# Data Breach API Dashboards

Local web dashboards for data-breach lookup APIs. Each dashboard lives in its own folder under `dashboards/` and runs on its own, with a small local server that keeps the API key off the browser.

| Dashboard | Service | Lookups | Folder |
|---|---|---|---|
| LeakCheck | [leakcheck.io](https://leakcheck.io) Pro API v2 | Email, username, phone | [`dashboards/leakcheck`](dashboards/leakcheck) |
| Logoutify | [logoutify.com](https://logoutify.com) API (formerly BreachDirectory) | Email, username, IP, expanded breaches, disposable email | [`dashboards/logoutify`](dashboards/logoutify) |

## Adding a dashboard

1. Create `dashboards/<service>/` with its own `package.json`, `README.md` and `.env.example`.
2. Keep API keys in that folder's `.env`, which is git-ignored, never in browser code.
3. Add a row to the table above.

## Use responsibly

Look up only accounts you own or are authorized to check, and follow each service's terms of use.

## License

Licensed under the GNU General Public License v3.0 or later. See [LICENSE](LICENSE).
