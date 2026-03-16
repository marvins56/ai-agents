// Website email extraction — fetches a URL, finds emails on main page + contact page.
const axios = require('axios');
const cheerio = require('cheerio');
const { isJunkEmail } = require('./email-quality');

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;
const CONTACT_HINTS = ['contact', 'about', 'reach-us', 'get-in-touch', 'contactus', 'about-us', 'support'];
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36';

async function extractEmailsFromUrl(url, timeout = 10000) {
  const emails = new Set();
  try {
    const res = await axios.get(url, {
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' },
      timeout, maxRedirects: 5,
    });
    const text = res.data || '';
    (text.match(EMAIL_RE) || []).forEach(e => emails.add(e.toLowerCase()));

    // Crawl contact page
    const $ = cheerio.load(text);
    let contactUrl = null;
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      if (CONTACT_HINTS.some(h => href.toLowerCase().includes(h))) {
        try {
          const base = new URL(url);
          const contact = new URL(href, base);
          if (contact.hostname === base.hostname) { contactUrl = contact.href; return false; }
        } catch {}
      }
    });
    if (contactUrl) {
      try {
        const cr = await axios.get(contactUrl, { headers: { 'User-Agent': BROWSER_UA }, timeout });
        (cr.data?.match(EMAIL_RE) || []).forEach(e => emails.add(e.toLowerCase()));
      } catch {}
    }
  } catch {}

  return [...emails].filter(e => !isJunkEmail(e));
}

module.exports = { extractEmailsFromUrl };
