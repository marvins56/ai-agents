// Google Maps Scraper Agent
// Agentic protocol: GET /heartbeat, POST /task, POST /chat
// Scrapes business listings from Google Maps for any query + location.

const express = require('express');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { scrapeGoogleMaps } = require('./lib/scraper');

const AGENT_NAME = 'Google Maps Scraper';
const app = express();
app.use(express.json());

let currentTask = null;
let lastResults = [];

// ── Agentic protocol endpoints ───────────────────────────────────────────────

app.get('/heartbeat', (req, res) => {
  res.json({
    agentId: 'gmaps-scraper',
    name: AGENT_NAME,
    status: currentTask ? 'working' : 'idle',
    task: currentTask ? { id: currentTask.id, description: currentTask.goal } : null,
    lastResultCount: lastResults.length,
  });
});

app.post('/task', async (req, res) => {
  if (currentTask) {
    return res.status(409).json({ error: 'Agent is busy' });
  }

  const task = req.body;
  currentTask = task;
  res.status(202).json({ accepted: true });

  try {
    await handleTask(task);
  } catch (err) {
    console.error(`[${AGENT_NAME}] task error:`, err.message);
  } finally {
    currentTask = null;
  }
});

app.post('/chat', (req, res) => {
  const { message } = req.body || {};
  if (!message) return res.status(400).json({ error: 'message required' });

  if (currentTask) {
    return res.json({ reply: `I'm currently scraping. Check back when I'm idle.` });
  }

  if (lastResults.length > 0) {
    return res.json({
      reply: `My last scrape found ${lastResults.length} businesses. Send me a task like: "Scrape cafes in Kampala" to run a new one.`,
    });
  }

  res.json({
    reply: `I scrape businesses from Google Maps. Send me a task with a search query and location, e.g. "Scrape dentists in London".`,
  });
});

// Also expose results via GET for convenience
app.get('/results', (req, res) => {
  res.json({ count: lastResults.length, results: lastResults });
});

// ── Task handler ─────────────────────────────────────────────────────────────

async function handleTask(task) {
  const goal = task.goal || task.description || '';
  const data = task.data || {};

  // Parse query and location from goal text or explicit data fields
  let query = data.query || '';
  let location = data.location || '';
  const limit = data.limit || config.maxResults;
  const outputMode = data.output || config.outputMode;

  // Smart parsing from natural language goal
  if (!query || !location) {
    const parsed = parseGoal(goal);
    if (!query) query = parsed.query;
    if (!location) location = parsed.location;
  }

  if (!query && !location) {
    console.log(`[${AGENT_NAME}] No query or location found in task: ${goal}`);
    return;
  }

  // Default query if only location given
  if (!query) query = 'businesses';

  console.log(`[${AGENT_NAME}] Scraping: "${query}" in "${location}" (limit ${limit}, output: ${outputMode})`);
  logToEngine(`Task: "${query}" in ${location} (limit ${limit})`, 'status');

  const onProgress = (msg) => {
    console.log(`[${AGENT_NAME}] ${msg}`);
    logToEngine(msg, 'action');
  };

  const results = await scrapeGoogleMaps(query, location, limit, onProgress);
  lastResults = results;

  // Output results based on mode
  await outputResults(results, outputMode, query, location);

  logToEngine(`Complete: ${results.length} businesses found for "${query}" in ${location}`, 'status');
}

/**
 * Parse a natural language goal into query + location.
 * E.g. "Scrape dentists in London, UK" → { query: "dentists", location: "London, UK" }
 */
function parseGoal(goal) {
  const text = goal.trim();

  // Pattern: "Scrape/Find/Search <query> in <location>"
  const match = text.match(/(?:scrape|find|search|get|look for|discover)\s+(.+?)\s+in\s+(.+)/i);
  if (match) {
    return { query: match[1].trim(), location: match[2].trim() };
  }

  // Pattern: "<query> in <location>"
  const simpleMatch = text.match(/(.+?)\s+in\s+(.+)/i);
  if (simpleMatch) {
    return { query: simpleMatch[1].trim(), location: simpleMatch[2].trim() };
  }

  // Can't parse — return as-is
  return { query: text, location: '' };
}

// ── Output handlers ──────────────────────────────────────────────────────────

async function outputResults(results, mode, query, location) {
  console.log(`[${AGENT_NAME}] Output mode: ${mode} (${results.length} results)`);

  switch (mode) {
    case 'csv': {
      const outputDir = path.join(__dirname, 'output');
      if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
      const slug = `${query}_${location}`.replace(/[^a-z0-9]+/gi, '_').toLowerCase();
      const file = path.join(outputDir, `${slug}_${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(results, null, 2));
      console.log(`[${AGENT_NAME}] Results saved to ${file}`);
      break;
    }

    case 'webhook': {
      if (!config.webhookUrl) {
        console.warn(`[${AGENT_NAME}] WEBHOOK_URL not set — skipping`);
        break;
      }
      try {
        const axios = require('axios');
        await axios.post(config.webhookUrl, { query, location, count: results.length, results }, { timeout: 30000 });
        console.log(`[${AGENT_NAME}] Results posted to webhook`);
      } catch (err) {
        console.error(`[${AGENT_NAME}] Webhook failed: ${err.message}`);
      }
      break;
    }

    case 'postgres': {
      if (!config.databaseUrl) {
        console.warn(`[${AGENT_NAME}] DATABASE_URL not set — skipping`);
        break;
      }
      try {
        const { Pool } = require('pg');
        const pool = new Pool({ connectionString: config.databaseUrl });
        for (const r of results) {
          await pool.query(
            `INSERT INTO ${config.dbTable} (business_name, email, phone, address, website, query, location, maps_url, all_emails, source)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (email) DO NOTHING`,
            [r.business_name, r.email, r.phone, r.address, r.website, r.query, r.location, r.maps_url, JSON.stringify(r.all_emails), r.source]
          );
        }
        pool.end();
        console.log(`[${AGENT_NAME}] ${results.length} results inserted into ${config.dbTable}`);
      } catch (err) {
        console.error(`[${AGENT_NAME}] PostgreSQL insert failed: ${err.message}`);
      }
      break;
    }

    case 'json':
    default:
      console.log(`[${AGENT_NAME}] Results (${results.length} businesses):`);
      results.forEach(r => console.log(`  ${r.business_name} | ${r.email} | ${r.location}`));
      break;
  }
}

// ── Optional engine logging ──────────────────────────────────────────────────

function logToEngine(content, type = 'action') {
  if (!config.engineUrl) return;
  fetch(`${config.engineUrl}/api/thoughts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Agent-Key': config.agentApiKey,
    },
    body: JSON.stringify({ source: AGENT_NAME, content, type }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}

// ── Start ────────────────────────────────────────────────────────────────────

app.listen(config.port, () => {
  console.log(`[${AGENT_NAME}] running on :${config.port}`);
  console.log(`[${AGENT_NAME}] output mode: ${config.outputMode}`);
  console.log(`[${AGENT_NAME}] max results: ${config.maxResults}`);
  console.log(`[${AGENT_NAME}] engine: ${config.engineUrl || 'none (standalone)'}`);
});
