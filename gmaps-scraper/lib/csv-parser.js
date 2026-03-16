// Parse CSV output from the Python Google Maps scraper into structured objects.
const fs = require('fs');
const { parse } = require('csv-parse/sync');

function parseScraperCSV(csvPath) {
  const content = fs.readFileSync(csvPath, 'utf8');

  let rows;
  try {
    rows = parse(content, { columns: true, skip_empty_lines: true, relax_column_count: true });
  } catch {
    return [];
  }

  const businesses = [];
  for (const row of rows) {
    if (!row.name) continue;

    const allEmails = (row.all_emails || row.email || '')
      .split(/;\s*/)
      .map(e => e.trim().toLowerCase())
      .filter(e => e && e.includes('@'));

    businesses.push({
      business_name: row.name,
      address: (row.address || '').replace(/\n/g, ', ').trim(),
      phone: row.phone || null,
      website: row.website || '',
      allEmails,
      query: row.query || '',
      location: row.location || '',
      mapsUrl: row.maps_url || '',
    });
  }
  return businesses;
}

module.exports = { parseScraperCSV };
