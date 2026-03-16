// Email quality filtering, scoring, and MX verification.
// Extracted from the Agentic sales pipeline — made configurable and reusable.
const dns = require('dns').promises;

// ── Configurable filters ─────────────────────────────────────────────────────

const SKIP_DOMAINS = new Set([
  'sentry.io', 'wixpress.com', 'sentry-next.wixpress.com',
  'example.com', 'domain.com', 'yourdomain.com', 'placeholder.com',
  'wordpress.com', 'squarespace.com', 'shopify.com', 'wix.com',
  'w3.org', 'schema.org', 'google.com', 'facebook.com', 'twitter.com',
  'instagram.com', 'linkedin.com', 'company.com', 'email.com', 'test.com',
  'yourname.com',
]);

const JUNK_PATTERNS = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js)$/i;

const GENERIC_PREFIXES = new Set([
  'info', 'contact', 'hello', 'admin', 'support', 'enquiries', 'enquiry',
  'reservations', 'reception', 'booking', 'bookings', 'events', 'noreply',
  'no-reply', 'donotreply', 'webmaster', 'postmaster', 'mailer-daemon',
]);

const DECISION_MAKER_PREFIXES = new Set([
  'ceo', 'owner', 'manager', 'director', 'founder', 'md', 'gm',
  'marketing', 'sales', 'business', 'partnerships',
]);

// ── Functions ────────────────────────────────────────────────────────────────

function isJunkEmail(email) {
  const domain = email.split('@')[1]?.toLowerCase();
  if (!domain || !domain.includes('.')) return true;
  if (SKIP_DOMAINS.has(domain)) return true;
  for (const skip of SKIP_DOMAINS) {
    if (domain.endsWith('.' + skip)) return true;
  }
  if (JUNK_PATTERNS.test(email)) return true;
  const local = email.split('@')[0];
  if (/^[a-f0-9]{20,}$/i.test(local)) return true;
  return false;
}

function scoreEmail(email) {
  const local = email.split('@')[0].toLowerCase();
  if (DECISION_MAKER_PREFIXES.has(local)) return 1;
  if (GENERIC_PREFIXES.has(local)) return 10;
  return 0; // Personal name — best
}

function pickBestEmail(emails, location = '') {
  const clean = emails.filter(e => !isJunkEmail(e));
  if (!clean.length) return null;

  const locParts = location.replace(/,/g, ' ').split(/\s+/).filter(p => p.length > 2).map(p => p.toLowerCase());
  const locMatches = clean.filter(e => locParts.some(p => e.toLowerCase().includes(p)));
  const pool = locMatches.length ? locMatches : clean;

  pool.sort((a, b) => scoreEmail(a) - scoreEmail(b));
  return pool[0];
}

// MX verification with cache
const mxCache = new Map();

async function verifyMX(email) {
  const domain = email.split('@')[1]?.toLowerCase();
  if (!domain) return false;
  if (mxCache.has(domain)) return mxCache.get(domain);

  try {
    const records = await dns.resolveMx(domain);
    const valid = records && records.length > 0;
    mxCache.set(domain, valid);
    return valid;
  } catch {
    mxCache.set(domain, false);
    return false;
  }
}

module.exports = { isJunkEmail, scoreEmail, pickBestEmail, verifyMX, SKIP_DOMAINS, GENERIC_PREFIXES, DECISION_MAKER_PREFIXES };
