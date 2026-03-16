"""
Google Maps Business Email Scraper
====================================
Usage:
    python gmaps_email_scraper.py --query "restaurants" --location "Kampala Uganda" --limit 50
    python gmaps_email_scraper.py --query "salons" --location "Nairobi Kenya" --limit 100
    python gmaps_email_scraper.py --query "pharmacies" --location "Lagos Nigeria" --limit 30

Output:
    CSV file saved to ./output/ with columns:
    name, address, phone, website, email, location, query
"""

import argparse
import csv
import os
import re
import time
import random
import logging
from datetime import datetime
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeout

# ── Logging ────────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S"
)
log = logging.getLogger(__name__)

# ── Email regex ────────────────────────────────────────────────────────────────
EMAIL_RE = re.compile(
    r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}",
    re.IGNORECASE
)

SKIP_EMAIL_DOMAINS = {
    "sentry.io", "wixpress.com", "sentry-next.wixpress.com",
    "example.com", "domain.com", "yourdomain.com", "email.com",
    "test.com", "placeholder.com", "wordpress.com", "squarespace.com",
    "shopify.com", "wix.com", "yourname.com", "company.com",
    "w3.org", "schema.org", "booklium.com",
    "louvre-hotels.com", "groupedulouvre.com", "cozystay.com",
    # NOTE: gmail.com removed — African businesses often use gmail as primary email
}

# Generic prefixes — often noreply or shared inboxes
GENERIC_PREFIXES = {
    "info", "contact", "hello", "admin", "support", "enquiries", "enquiry",
    "reservations", "reception", "booking", "bookings", "events", "noreply",
    "no-reply", "donotreply", "webmaster", "postmaster",
}

# Decision-maker prefixes — likely to reach someone with authority
DECISION_MAKER_PREFIXES = {
    "ceo", "owner", "manager", "director", "founder", "md", "gm",
    "marketing", "sales", "business", "partnerships",
}


def is_junk_email(email):
    """Check if an email is junk (SaaS, placeholder, image filename, etc.)."""
    domain = email.split("@")[-1].lower()
    # Exact domain match
    if domain in SKIP_EMAIL_DOMAINS:
        return True
    # Subdomain match (e.g., sentry.wixpress.com contains wixpress.com)
    for skip in SKIP_EMAIL_DOMAINS:
        if domain.endswith("." + skip) or domain == skip:
            return True
    # Image filename pattern
    if re.search(r'\.(png|jpg|jpeg|gif|svg|webp)$', email, re.IGNORECASE):
        return True
    return False


def score_email(email):
    """Score an email: lower = better. Personal > decision-maker > generic."""
    local = email.split("@")[0].lower()
    if local in DECISION_MAKER_PREFIXES:
        return 1
    if local in GENERIC_PREFIXES:
        return 10
    # Not generic → likely a personal name (best)
    return 0


def pick_best_email(emails, location=""):
    """Pick the best email — prefer personal/decision-maker over generic."""
    if not emails:
        return ""

    clean = [e for e in emails if not is_junk_email(e)]
    if not clean:
        return ""

    # Prefer emails mentioning the location (for chain businesses)
    loc_parts = [p.strip().lower() for p in location.replace(",", " ").split() if len(p.strip()) > 2]
    location_matches = [e for e in clean if any(part in e.lower() for part in loc_parts)]
    if location_matches:
        clean = location_matches

    # Sort: personal > decision-maker > generic
    clean.sort(key=score_email)
    return clean[0]

CONTACT_PAGE_HINTS = [
    "contact", "about", "reach-us", "reach_us", "get-in-touch",
    "contactus", "about-us", "support", "help", "info"
]

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/122.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}


# ── Email extraction from a URL ────────────────────────────────────────────────
def extract_emails_from_url(url: str, timeout: int = 10) -> list[str]:
    """Fetch a URL and extract all emails. Also checks /contact page."""
    emails = set()
    try:
        resp = requests.get(url, headers=HEADERS, timeout=timeout, allow_redirects=True)
        if resp.status_code != 200:
            return []
        text = resp.text
        found = EMAIL_RE.findall(text)
        emails.update(found)

        # Try to find a contact page link
        soup = BeautifulSoup(text, "html.parser")
        for a in soup.find_all("a", href=True):
            href = a["href"].lower()
            if any(hint in href for hint in CONTACT_PAGE_HINTS):
                contact_url = urljoin(url, a["href"])
                # Only follow same-domain links
                if urlparse(contact_url).netloc == urlparse(url).netloc:
                    try:
                        cr = requests.get(contact_url, headers=HEADERS, timeout=timeout)
                        emails.update(EMAIL_RE.findall(cr.text))
                    except Exception:
                        pass
                    break  # Only follow the first contact link

    except Exception as e:
        log.debug(f"Failed fetching {url}: {e}")

    # Filter out junk emails
    clean = [e.lower() for e in emails if not is_junk_email(e) and "." in e.split("@")[-1]]
    return list(set(clean))


# ── Google Maps scraper ────────────────────────────────────────────────────────
def scrape_google_maps(query: str, location: str, limit: int = 50) -> list[dict]:
    """
    Scrape Google Maps for businesses matching query+location.
    Returns a list of dicts with name, address, phone, website.
    """
    search_term = f"{query} in {location}"
    results = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox"])
        ctx = browser.new_context(
            viewport={"width": 1280, "height": 800},
            user_agent=HEADERS["User-Agent"]
        )
        page = ctx.new_page()

        log.info(f"Searching Google Maps: '{search_term}'")
        page.goto(
            f"https://www.google.com/maps/search/{requests.utils.quote(search_term)}",
            timeout=30000
        )
        page.wait_for_timeout(3000)

        # Scroll the results panel to load more listings
        log.info("Loading listings (scrolling)...")
        try:
            panel = page.locator('div[role="feed"]').first
            prev_count = 0
            scroll_attempts = 0
            max_scrolls = max(10, limit // 5)

            while scroll_attempts < max_scrolls:
                listings = page.locator('a[href*="/maps/place/"]').all()
                current_count = len(listings)
                log.info(f"  Found {current_count} listings so far...")

                if current_count >= limit:
                    break
                if current_count == prev_count:
                    scroll_attempts += 1
                else:
                    scroll_attempts = 0
                prev_count = current_count

                panel.evaluate("el => el.scrollBy(0, 1500)")
                page.wait_for_timeout(1500)

        except Exception as e:
            log.warning(f"Scroll panel issue: {e}")

        # Collect listing URLs
        listing_links = page.locator('a[href*="/maps/place/"]').all()
        urls = list({a.get_attribute("href") for a in listing_links if a.get_attribute("href")})
        urls = [u for u in urls if "/maps/place/" in u][:limit]
        log.info(f"Processing {len(urls)} listings...")

        for i, url in enumerate(urls, 1):
            try:
                log.info(f"  [{i}/{len(urls)}] Opening listing...")
                page.goto(url, timeout=20000)
                page.wait_for_timeout(2000)

                biz = {"name": "", "address": "", "phone": "", "website": "", "maps_url": url}

                # Name
                try:
                    biz["name"] = page.locator('h1').first.inner_text(timeout=3000).strip()
                except Exception:
                    pass

                # Address
                try:
                    addr = page.locator('[data-item-id="address"]').first
                    biz["address"] = addr.inner_text(timeout=3000).strip()
                except Exception:
                    pass

                # Phone
                try:
                    phone_el = page.locator('[data-tooltip="Copy phone number"]').first
                    biz["phone"] = phone_el.get_attribute("aria-label", timeout=3000) or ""
                    biz["phone"] = biz["phone"].replace("Phone:", "").strip()
                except Exception:
                    pass

                # Website
                try:
                    web_el = page.locator('a[data-item-id="authority"]').first
                    biz["website"] = web_el.get_attribute("href", timeout=3000) or ""
                except Exception:
                    pass

                if biz["name"]:
                    results.append(biz)

                time.sleep(random.uniform(0.8, 1.5))

            except PlaywrightTimeout:
                log.warning(f"  Timeout on listing {i}, skipping")
            except Exception as e:
                log.warning(f"  Error on listing {i}: {e}")

        browser.close()

    return results


# ── Main pipeline ──────────────────────────────────────────────────────────────
def run(query: str, location: str, limit: int):
    os.makedirs("output", exist_ok=True)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    slug = f"{query.replace(' ', '_')}_{location.replace(' ', '_').replace(',', '')}".lower()
    outfile = f"output/{slug}_{timestamp}.csv"

    log.info("=" * 60)
    log.info(f"Query    : {query}")
    log.info(f"Location : {location}")
    log.info(f"Limit    : {limit}")
    log.info("=" * 60)

    # Step 1: Scrape Google Maps
    businesses = scrape_google_maps(query, location, limit)
    log.info(f"\nScraped {len(businesses)} businesses from Google Maps")

    # Step 2: Visit websites and extract emails
    final = []
    for i, biz in enumerate(businesses, 1):
        website = biz.get("website", "")
        emails = []

        if website:
            log.info(f"[{i}/{len(businesses)}] Finding emails for: {biz['name']} ({website})")
            emails = extract_emails_from_url(website)
            if emails:
                log.info(f"  ✓ Found: {emails}")
            else:
                log.info(f"  ✗ No emails found")
            time.sleep(random.uniform(0.5, 1.2))
        else:
            log.info(f"[{i}/{len(businesses)}] No website for: {biz['name']}")

        row = {
            "name": biz["name"],
            "address": biz["address"],
            "phone": biz["phone"],
            "website": website,
            "email": pick_best_email(emails, location),
            "all_emails": "; ".join([e for e in emails if not is_junk_email(e)]) if emails else "",
            "email_count": len(emails),
            "query": query,
            "location": location,
            "maps_url": biz["maps_url"],
        }
        final.append(row)

    # Step 3: Save CSV
    fieldnames = ["name", "address", "phone", "website", "email", "all_emails", "email_count", "query", "location", "maps_url"]
    with open(outfile, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(final)

    # Summary
    with_emails = [r for r in final if r["email"]]
    log.info("\n" + "=" * 60)
    log.info(f"DONE")
    log.info(f"Total businesses scraped : {len(final)}")
    log.info(f"With email addresses     : {len(with_emails)}")
    log.info(f"Without emails           : {len(final) - len(with_emails)}")
    log.info(f"Output saved to          : {outfile}")
    log.info("=" * 60)

    return outfile


# ── CLI ────────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Scrape business emails from Google Maps",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  python gmaps_email_scraper.py --query "restaurants" --location "Kampala Uganda" --limit 50
  python gmaps_email_scraper.py --query "marketing agencies" --location "Nairobi Kenya" --limit 30
  python gmaps_email_scraper.py --query "hotels" --location "Dar es Salaam Tanzania" --limit 100
  python gmaps_email_scraper.py --query "pharmacies" --location "Lagos Nigeria" --limit 40
  python gmaps_email_scraper.py --query "supermarkets" --location "Accra Ghana" --limit 60
        """
    )
    parser.add_argument("--query",    required=True, help="Business type to search for")
    parser.add_argument("--location", required=True, help="City and country (e.g. 'Kampala Uganda')")
    parser.add_argument("--limit",    type=int, default=50, help="Max number of businesses to scrape (default: 50)")

    args = parser.parse_args()
    run(args.query, args.location, args.limit)
