# `@scrapercompany/cli`

Official zero-dependency CLI for the [ScraperCompany API](https://scrapercompany.com) — scrape any URL, run Google SERP & Google Hotels queries, explore all **598 endpoints offline**, and call any endpoint directly from your terminal.

- **Node.js 18+ built-in `fetch`**, zero runtime dependencies.
- Both `scrapercompany` and short `sc` binary aliases.
- Bundled offline index of all 598 API endpoints (`endpoints search` / `endpoints info`).
- Native `json`, `jsonl`, and `csv` output formatting for piping into `jq`, DuckDB, or spreadsheets.

## Install

```bash
npm install -g @scrapercompany/cli
# or run without installing:
npx @scrapercompany/cli --help
```

## Configure your API key

```bash
scrapercompany config set-key sk_your_api_key
```

Saves your key to `~/.config/scrapercompany/config.json` with `0600` permissions (or set `SCRAPERCOMPANY_API_KEY` in your environment).

## Commands

### Web scraping (`POST /v1/scrape`)

```bash
scrapercompany scrape https://example.com --format markdown
scrapercompany scrape https://example.com --format html --render --premium --out page.html
```

### Google SERP (`POST /v1/google/search`)

```bash
scrapercompany serp "best coffee austin" --market US --format csv
scrapercompany serp "openai api pricing" --format jsonl
```

### Google Hotels (`POST /v1/search` & `POST /v1/calendar`)

```bash
scrapercompany hotels search "Hilton Chicago" --city Chicago
scrapercompany hotels calendar ChUIoben2Mv6-CYaCi9tLzA3czVwbjQQAQ --days 90 --format csv
```

### Call any of the 598 endpoints

```bash
scrapercompany call POST /v1/zillow/search -d '{"location":"Austin, TX"}' --format jsonl
scrapercompany call GET /v1/datasets --query limit=10 --sandbox
```

### Explore all 598 endpoints offline

```bash
scrapercompany endpoints search shopify
scrapercompany endpoints search "real estate" --group real_estate
scrapercompany endpoints info scrape
scrapercompany endpoints info zillow-search
```

### Credits & config

```bash
scrapercompany credits
scrapercompany config get-key
scrapercompany config set-base-url https://api.scrapercompany.com
scrapercompany config clear
```

## License

MIT.
