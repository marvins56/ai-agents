# Google Maps Scraper Agent

Scrapes business listings from Google Maps — extracts names, addresses, phones, websites, and emails. Enriches results with website crawling, email quality scoring, and MX verification.

**Works for any industry and any location worldwide.**

## Quick Start

```bash
git clone https://github.com/AI-Studio-Uganda/ai-agents.git
cd ai-agents/gmaps-scraper
npm install
pip install -r python/requirements.txt
playwright install chromium
npm start
```

Agent runs on `http://localhost:4001`.

## Send a Task

```bash
curl -X POST http://localhost:4001/task \
  -H "Content-Type: application/json" \
  -d '{"goal": "Scrape cafes in Kampala, Uganda", "data": {"limit": 10}}'
```

The agent accepts natural language goals:
- `"Scrape dentists in London"`
- `"Find tech startups in San Francisco"`
- `"Search hotels in Nairobi, Kenya"`
- `"Get pharmacies in Lagos, Nigeria"`

Or explicit fields:
```json
{
  "data": {
    "query": "restaurants",
    "location": "Dubai, UAE",
    "limit": 30,
    "output": "csv"
  }
}
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/heartbeat` | GET | Agent status (idle/working) |
| `/task` | POST | Submit a scraping task |
| `/chat` | POST | Chat with the agent |
| `/results` | GET | Get last scrape results |

## Output Modes

Configure via `OUTPUT_MODE` env var or per-task `data.output`:

| Mode | Description |
|------|-------------|
| `json` | Prints results to console (default) |
| `csv` | Saves JSON file to `output/` directory |
| `webhook` | POSTs results to `WEBHOOK_URL` |
| `postgres` | Inserts into PostgreSQL table |

## What You Get

Each business result includes:

```json
{
  "business_name": "Cafe Javas",
  "email": "info@cafejavas.co.ug",
  "all_emails": ["info@cafejavas.co.ug", "events@cafejavas.co.ug"],
  "phone": "+256 414 123456",
  "address": "Plot 1, Kampala Road, Kampala",
  "website": "https://cafejavas.co.ug",
  "query": "cafes",
  "location": "Kampala, Uganda",
  "maps_url": "https://www.google.com/maps/place/...",
  "source": "google_maps"
}
```

## Email Quality Pipeline

1. **Website crawling** — if Google Maps has no email, crawls the business website + contact page
2. **Junk filtering** — blocks platform emails (Wix, Squarespace, etc.)
3. **Smart scoring** — personal emails rank above generic (info@, contact@)
4. **MX verification** — confirms the email domain can actually receive mail

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 4001 | Agent HTTP port |
| `MAX_RESULTS` | 50 | Default max businesses per scrape |
| `OUTPUT_MODE` | json | Output mode: json, csv, webhook, postgres |
| `WEBHOOK_URL` | — | URL to POST results to |
| `DATABASE_URL` | — | PostgreSQL connection string |
| `DB_TABLE` | scraped_businesses | Table name for postgres output |
| `ENGINE_URL` | — | Agentic engine URL (optional, for live feed) |
| `AGENT_API_KEY` | — | API key for engine logging |

## Requirements

- Node.js 18+
- Python 3.8+
- Chromium (installed via `playwright install chromium`)

## How It Works

1. **Python Playwright** opens a headless Chrome browser
2. Navigates to Google Maps with your search query + location
3. Scrolls the results panel to load listings
4. Clicks each listing to extract name, address, phone, website
5. **Node.js enrichment** crawls each website for email addresses
6. Scores emails (personal > decision-maker > generic)
7. Verifies MX records to confirm deliverability
8. Outputs results in your chosen format

## Agentic Protocol

This agent implements the standard Agentic HTTP protocol:

- `GET /heartbeat` — returns `{ status: "idle" | "working", task: {...} }`
- `POST /task` — accepts `{ goal: "...", data: {...} }`, returns `202 Accepted`
- `POST /chat` — returns `{ reply: "..." }`

Compatible with the [Agentic Engine](https://github.com/marvins56/agentic) and the [AI Agent Marketplace](https://marketplace.aistudio.ug).

## License

MIT
