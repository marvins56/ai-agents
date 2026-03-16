// Google Maps scraper orchestrator.
// Calls the Python Playwright scraper → parses CSV → enriches with email crawling → returns results.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { parseScraperCSV } = require('./csv-parser');
const { extractEmailsFromUrl } = require('./website-crawler');
const { pickBestEmail, verifyMX } = require('./email-quality');

const PYTHON_SCRIPT = path.join(__dirname, '../python/gmaps_scraper.py');
const CSV_OUTPUT_DIR = path.join(__dirname, '../output');

/**
 * Run the Python Playwright scraper.
 * @returns {Promise<string>} Path to the CSV output file.
 */
function runPythonScraper(query, location, limit = 20) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(CSV_OUTPUT_DIR)) fs.mkdirSync(CSV_OUTPUT_DIR, { recursive: true });

    const proc = spawn('python3', [
      PYTHON_SCRIPT,
      '--query', query,
      '--location', location,
      '--limit', String(limit),
    ], {
      timeout: 300000, // 5 min max
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: path.dirname(PYTHON_SCRIPT),
    });

    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(`Python scraper exited ${code}: ${stderr.slice(-500)}`));
      }

      // Find CSV path from stdout
      const csvMatch = stdout.match(/Output saved to\s*:\s*(.+\.csv)/i);
      if (csvMatch) {
        let csvPath = csvMatch[1].trim();
        if (!path.isAbsolute(csvPath)) {
          csvPath = path.join(path.dirname(PYTHON_SCRIPT), csvPath);
        }
        resolve(csvPath);
        return;
      }

      // Fallback: look for recent CSV file
      try {
        const now = Date.now();
        const files = fs.readdirSync(path.join(path.dirname(PYTHON_SCRIPT), 'output'))
          .filter(f => f.endsWith('.csv'))
          .map(f => ({ name: f, time: fs.statSync(path.join(path.dirname(PYTHON_SCRIPT), 'output', f)).mtimeMs }))
          .filter(f => now - f.time < 120000)
          .sort((a, b) => b.time - a.time);
        if (files.length) {
          resolve(path.join(path.dirname(PYTHON_SCRIPT), 'output', files[0].name));
          return;
        }
      } catch {}
      reject(new Error('Python scraper produced no CSV output'));
    });

    proc.on('error', reject);
  });
}

/**
 * Scrape businesses from Google Maps and enrich with email data.
 *
 * @param {string} query — search term (e.g. "restaurants", "dentists", "tech startups")
 * @param {string} location — place (e.g. "Kampala, Uganda", "London, UK")
 * @param {number} limit — max businesses to scrape
 * @param {Function} onProgress — optional callback(message) for live logging
 * @returns {Promise<Array>} Array of enriched business objects
 */
async function scrapeGoogleMaps(query, location, limit = 20, onProgress = null) {
  const log = onProgress || (() => {});

  log(`Starting: "${query}" in ${location} (limit ${limit})`);

  let csvPath;
  try {
    csvPath = await runPythonScraper(query, location, limit);
    log(`Python scraper done → ${csvPath}`);
  } catch (err) {
    log(`Python scraper failed: ${err.message}`);
    return [];
  }

  const raw = parseScraperCSV(csvPath);
  log(`Parsed ${raw.length} businesses from CSV`);

  const results = [];
  let verified = 0;
  let noEmail = 0;
  let mxFailed = 0;

  for (const biz of raw) {
    // If no emails found by Python, try Node.js website crawl
    let emails = biz.allEmails;
    if (!emails.length && biz.website) {
      log(`  No email for "${biz.business_name}" — crawling ${biz.website}...`);
      emails = await extractEmailsFromUrl(biz.website);
    }

    // Fallback: construct info@domain
    if (!emails.length && biz.website) {
      try {
        const domain = new URL(biz.website).hostname.replace(/^www\./, '');
        emails = [`info@${domain}`];
      } catch {}
    }

    const bestEmail = pickBestEmail(emails, location);
    if (!bestEmail) { noEmail++; continue; }

    const hasMX = await verifyMX(bestEmail);
    if (!hasMX) {
      mxFailed++;
      log(`  MX check failed for ${bestEmail} — skipping`);
      continue;
    }

    verified++;
    results.push({
      business_name: biz.business_name,
      email: bestEmail,
      all_emails: emails,
      phone: biz.phone || null,
      address: biz.address || null,
      website: biz.website || null,
      query,
      location,
      maps_url: biz.mapsUrl || null,
      source: 'google_maps',
    });
  }

  log(`Done: ${verified} verified, ${noEmail} no email, ${mxFailed} MX failed out of ${raw.length}`);
  return results;
}

module.exports = { scrapeGoogleMaps };
