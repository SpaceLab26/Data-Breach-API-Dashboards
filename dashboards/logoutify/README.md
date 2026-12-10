# Logoutify Dashboard

A local web dashboard for the [Logoutify](https://logoutify.com) API (formerly BreachDirectory). It looks up emails, usernames and IP addresses one at a time or in bulk, and exports the results to CSV or PDF.

## Setup

Requires Node.js 18 or later and a Logoutify API key.

```bash
cd dashboards/logoutify
npm install
cp .env.example .env      # then put your API key in .env
npm start
```

Open http://127.0.0.1:3001. It uses port 3001, so it can run alongside the LeakCheck dashboard on 3000.

The API key stays in `.env` on the server. Logoutify takes the key as a URL parameter, so the server adds it to each request itself, and it never reaches the browser or the server's error messages. The server listens on 127.0.0.1 only.

## Search methods

| Toggle | Logoutify method | What it does |
|---|---|---|
| Email | `email` | Searches breach data for email addresses |
| Username | `username` | Searches breach data for usernames |
| IP address | `ip` | Searches breach data for IPv4 or IPv6 addresses |
| Expanded breaches | `expanded` | Breach data from sources outside Logoutify's own; needs a plan that includes it |
| Disposable email | `email_disposable` | Checks whether an email's domain is a disposable-mail service |

Logoutify doesn't offer phone number lookups, so this dashboard has no phone toggle.

## Features

- **Bulk entry:** one entry per line. Duplicates are removed. You can also load a `.txt` or `.csv` file; for a CSV, the first column is used and a header row is skipped. Entries that don't fit the selected method are listed before the run and skipped.
- **Rate limiting:** Logoutify doesn't publish a rate limit, so requests run one at a time, at most one per second. You can set a longer delay. If your key runs out of queries, the run stops instead of failing on every remaining entry. A Stop button ends a run at any time.
- **Response area:** a table with one row per breach record, summary stats, a filter box and a Raw JSON tab with what the API returned.
- **Exports:** CSV (UTF-8, opens in Excel, with formula-injection protection) and a landscape PDF report. Both exports follow the current filter.

Shortcut: Ctrl/Cmd+Enter in the entry box submits.

## License

GPL-3.0-or-later. See the [LICENSE](../../LICENSE) at the root of this repository.
