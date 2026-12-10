# LeakCheck Dashboard

A local web dashboard for the LeakCheck Pro API v2. It looks up emails, usernames and phone numbers one at a time or in bulk, and exports the results to CSV or PDF.

## Setup

Requires Node.js 18 or later.

```bash
cd dashboards/leakcheck
npm install
cp .env.example .env      # then put your API key in .env
npm start
```

Open http://127.0.0.1:3000.

The API key stays in `.env` on the server and is never sent to the browser. The server listens on 127.0.0.1 only.

## Features

- **Type toggle:** Email, Username or Phone number. Every line in a run is sent as the selected type.
- **Bulk entry:** one entry per line. Duplicates are removed. Phone numbers are reduced to digits only (include the country code). You can also load a `.txt` or `.csv` file; for a CSV, the first column is used and a header row is skipped. Entries that fail validation are listed before the run and skipped.
- **Rate limiting:** requests run one at a time, with a delay you can set (350 ms minimum; the Pro limit is 3 requests per second). The server also throttles, and a 429 response is retried with backoff. A Stop button ends a run.
- **Response area:** a table with one row per breach record, summary stats (including remaining quota), a filter box and a Raw JSON tab.
- **Exports:** CSV (UTF-8, opens in Excel, with formula-injection protection) and a landscape PDF report. Both exports follow the current filter and the *Mask passwords* setting.

Shortcut: Ctrl/Cmd+Enter in the entry box submits.

## License

GPL-3.0-or-later. See the [LICENSE](../../LICENSE) at the root of this repository.
