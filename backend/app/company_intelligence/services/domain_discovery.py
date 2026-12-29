"""Autonomous Company Domain Discovery and Verification Service.

Discovers, verifies, and classifies official company domains and multi-domain ecosystems
(corporate, product, subsidiary, brand, regional) without requiring manual user entry.
"""

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import logging
import re
import time
from typing import Any, Optional
from urllib.parse import parse_qsl, quote_plus, urlencode, urljoin, urlsplit, urlunsplit

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.config import settings
from app.models import CompanyDomain, Lead, now
from app.company_intelligence.models import (
    CompanyResearchProfile, ResearchJob,
)
from app.company_intelligence.sources.website import (
    Page, SourceError, fetch_public_page, fetch_public_text, normalize_domain,
)

logger = logging.getLogger(__name__)

# Common public free mail providers whose domains must NOT be identified as company websites
FREE_EMAIL_DOMAINS = {
    "gmail.com", "yahoo.com", "yahoo.co.in", "hotmail.com", "outlook.com",
    "live.com", "icloud.com", "rediffmail.com", "protonmail.com", "zoho.com",
    "aol.com", "mail.com", "yandex.com", "gmx.com",
}

# Third-party aggregators, directories, social platforms, and app stores that must NEVER be official domains
EXCLUDED_DOMAINS = {
    # Social & Media
    "linkedin.com", "facebook.com", "instagram.com", "twitter.com", "x.com",
    "youtube.com", "pinterest.com", "reddit.com", "threads.net", "tiktok.com",
    "wikipedia.org", "wikidata.org", "medium.com", "quora.com",
    # Directories & Registrars
    "crunchbase.com", "zoominfo.com", "pitchbook.com", "apollo.io",
    "justdial.com", "indiamart.com", "tradeindia.com", "zaubacorp.com",
    "tofler.in", "instafinancials.com", "glassdoor.com", "indeed.com",
    "ambitionbox.com", "naukri.com", "moneycontrol.com", "economictimes.indiatimes.com",
    "bloomberg.com", "reuters.com", "livemint.com", "financialexpress.com",
    # Search engines
    "google.com", "google.co.in", "bing.com", "yahoo.com", "duckduckgo.com", "baidu.com",
    # App Stores
    "play.google.com", "apps.apple.com", "microsoft.com", "github.com",
    # Insurance & Financial Aggregators
    "policybazaar.com", "insurancedekho.com", "bankbazaar.com", "coverfox.com",
    "turtlemint.com", "paisabazaar.com", "renewbuy.com", "myinsuranceclub.com",
    "quickbima.com", "gromo.in",
}

GENERIC_LEGAL_TERMS = re.compile(
    r"\b(private|pvt|limited|ltd|inc|incorporated|corp|corporation|llc|co|company|group|holdings|enterprises|services|solutions|india|motor|motors|insurance)\b",
    re.IGNORECASE,
)

# Words that never identify a company on their own and are dropped from slug generation.
_SLUG_NOISE_WORDS = {
    "private", "pvt", "limited", "ltd", "llp", "inc", "incorporated", "corp",
    "corporation", "llc", "co", "company", "the", "and", "of", "for", "&",
}

# Words that are too generic to stand alone as a domain, but stay inside a multi-word
# slug: "Tata Motors Extended Care" -> "tatamotors", not just "tata".
_SLUG_ALONE_NOISE = {
    "india", "indian", "group", "holdings", "enterprises", "services", "solutions",
    "industries", "international", "global", "technologies", "systems", "ventures",
    "capital", "finance", "financial", "logistics", "insurance", "motor", "motors",
    "auto", "automotive", "care", "extended", "products", "product",
}

_AUTOMOTIVE_TERMS = re.compile(
    r"\b(motor|motors|auto|automotive|car|cars|vehicle|vehicles|truck|trucks|bus|"
    r"mobility|tyre|tires|dealer|dealership|fleet)\b",
    re.IGNORECASE,
)

# Bounded probe budget keeps a discovery run fast while covering the realistic guesses.
_MAX_HEURISTIC_SLUGS = 4
_MAX_SECOND_HOP_PAGES = 4
_VERIFY_WORKERS = 6

_PRODUCT_HOST_HINTS = (
    "insurance", "motor", "lending", "mutualfund", "upi", "finserv", "commercial",
    "cars", "auto", "ev", "truck", "bus", "vehicle", "product", "shop", "store", "buy",
)
_SUBSIDIARY_HOST_HINTS = (
    "express", "coldchain", "logistics", "supplychain", "finance", "capital",
    "ventures", "holdings", "group", "steel", "power", "chemicals", "consultancy",
    "aig", "aia", "digital", "electronics", "communication", "foundation", "motorsb",
)
_SUPPORT_HOST_HINTS = ("support", "help", "care", "contact")
_IR_HOST_HINTS = ("investor", "ir.")
_REGIONAL_TLDS = (".co.uk", ".in", ".sg", ".ae", ".us", ".com.au")

# Canonical corporate TLDs win ties: a real brand portal is usually .com/.in, not a
# speculative gTLD guess that happens to answer with a matching page.
_TLD_PRIORITY = {
    ".com": 0, ".co.in": 1, ".in": 2, ".org": 3, ".net": 4,
    ".group": 5, ".global": 5, ".cars": 6, ".auto": 6,
}
# Public suffixes trusted for a corporate web presence. Anything else (for example an
# internal link host such as "edukaan.home.tatamotors") is not a real website.
_KNOWN_PUBLIC_TLDS = {
    "com", "org", "net", "info", "biz", "in", "io", "co", "ai", "app", "dev",
    "uk", "us", "ca", "au", "nz", "ae", "sg", "my", "hk", "cn", "jp", "kr",
    "de", "fr", "it", "es", "nl", "be", "se", "no", "dk", "fi", "ch", "at",
    "ie", "pt", "pl", "ru", "br", "mx", "ar", "cl", "za", "ng", "ke", "eg",
    "sa", "qa", "kw", "om", "bh", "tr", "il", "id", "th", "vn", "ph", "pk",
    "bd", "lk", "np", "eu", "tv", "me", "cc", "ws", "mobi", "asia", "travel",
    "global", "group", "cars", "auto", "tech", "digital", "cloud", "online",
    "site", "store", "shop", "xyz", "media", "news", "finance", "money",
    "insurance", "care", "health", "energy", "solutions", "services", "ventures",
    "holdings", "capital", "bank", "exchange", "live", "life", "world", "academy",
    "education", "foundation", "ltd", "pvt", "solar", "green", "network", "systems",
    "company", "business", "industries", "tools", "parts", "bike", "bikes", "taxi",
    "tours", "rentals", "properties", "estate", "build", "construction", "farm",
    "agro", "food", "cafe", "hotel", "clinic",
}

# Fetch failures that an http:// retry cannot fix; retrying only doubles the wait.
_NO_HTTP_RETRY_MARKERS = (
    "DNS lookup failed",
    "private, reserved",
    "anti-bot",
    "time budget",
)

_AUTO_DISCOVERY_SOURCES = {
    "heuristic_slug", "wikidata_p856", "wikipedia_external_links",
    "corporate_crosslink", "ecosystem_crosslink", "public_news_search",
    "tavily_search_accelerator", "serper_search_accelerator",
}
_PRIMARY_SOURCES = {
    "imported_data", "contact_email", "heuristic_slug", "wikidata_p856",
    "wikipedia_external_links", "manual_entry", "manual_override",
}


def _candidate_sort_key(candidate: "DomainCandidate") -> tuple:
    """Deterministic ranking: confidence first, then canonical domain shape."""
    domain = candidate.normalized_domain
    tld_rank = next((rank for tld, rank in _TLD_PRIORITY.items() if domain.endswith(tld)), 8)
    return (
        -candidate.confidence_score,
        0 if candidate.discovery_source in _PRIMARY_SOURCES else 1,
        0 if candidate.relationship_type == "primary_corporate" else 1,
        tld_rank,
        domain.count("."),
        len(domain),
        domain,
    )


def _has_public_tld(host: str) -> bool:
    """True only for hostnames ending in a trusted public suffix."""
    labels = [part for part in host.split(".") if part]
    return len(labels) >= 2 and labels[-1].isalpha() and labels[-1] in _KNOWN_PUBLIC_TLDS


def _registrable_domain(host: str) -> str:
    parts = [part for part in host.split(".") if part]
    return ".".join(parts[-2:]) if len(parts) >= 2 else host


def _host_matches_brand(host: str, company_name: str) -> bool:
    """True when a hostname label is a brand slug for this company (not just a namesake)."""
    keys = brand_slug_variants(company_name)
    if not keys:
        return False
    for label in (part for part in host.split(".") if part):
        if label in keys:
            return True
        if any(len(key) >= 6 and label.startswith(key) for key in keys):
            return True
    return False


@dataclass
class DomainCandidate:
    domain: str
    normalized_domain: str
    source_url: str
    discovery_source: str
    relationship_type: str = "primary_corporate"
    associated_brand_or_unit: Optional[str] = None
    confidence_score: float = 0.0
    verification_status: str = "pending_review"
    evidence: dict[str, Any] = field(default_factory=dict)


def clean_company_name(name: str) -> str:
    """Strips punctuation and standard corporate suffixes to extract the core brand name."""
    cleaned = GENERIC_LEGAL_TERMS.sub("", name)
    cleaned = re.sub(r"[^\w\s-]", "", cleaned)
    return " ".join(cleaned.split()).strip()


def extract_core_brand_token(name: str) -> str:
    """Extracts the primary brand keyword token (e.g. 'Navi Motor Insurance' -> 'navi')."""
    cleaned = clean_company_name(name).lower()
    tokens = cleaned.split()
    return tokens[0] if tokens else name.lower().split()[0]


def brand_name_tokens(name: str) -> list[str]:
    """Splits a company name into the words that actually identify its domain."""
    words = [w for w in re.split(r"[^\w]+", (name or "").lower()) if w]
    kept = [w for w in words if w not in _SLUG_NOISE_WORDS]
    return kept or words


def brand_slug_variants(name: str) -> list[str]:
    """Builds ordered domain-slug guesses that keep brand-significant words.

    "Tata Motors Extended Care" -> ["tatamotors", "tata", "tatamotorsextended", ...]
    "Navi Motor Insurance" -> ["navimotor", "navi", "navimotorinsurance"]
    """
    tokens = brand_name_tokens(name)
    if not tokens:
        return []

    variants: list[str] = []

    def push(value: str) -> None:
        slug = re.sub(r"[^a-z0-9]", "", (value or "").lower())
        if 3 <= len(slug) <= 40 and slug not in variants:
            variants.append(slug)

    # A two-word brand head is the most likely corporate domain.
    if len(tokens) > 1:
        push(tokens[0] + tokens[1])
    push(tokens[0])
    # A meaningful second/third word often identifies a division or product line.
    for token in tokens[1:3]:
        if token not in _SLUG_ALONE_NOISE:
            push(tokens[0] + token)
    if len(tokens) > 2:
        push("".join(tokens[:3]))
    push("".join(tokens))
    return variants


class DomainDiscoveryService:
    """Autonomous company domain discovery, multi-domain resolution, and verification engine."""

    def __init__(self, request_timeout: float = 8.0):
        self.request_timeout = request_timeout

    def _deadline(self) -> float:
        return time.monotonic() + max(1.0, self.request_timeout)

    def discover_and_verify_domains(
        self,
        session: Session,
        lead: Lead,
        force_refresh: bool = False,
    ) -> list[CompanyDomain]:
        """
        Executes end-to-end domain discovery for a lead:
        1. Gathers candidate domains from knowledge graphs, search heuristics, email, and directory lookups.
        2. Filters out spam, social networks, and aggregators.
        3. Visits candidates to verify ownership using multi-signal heuristics.
        4. Cross-discovers product, brand, and subsidiary domains from verified sites (two hops).
        5. Persists all validated domains and updates Lead status.
        """
        lead_id = lead.id
        company_name = lead.company_name.strip()
        industry = lead.industry or ""
        location = lead.location or ""

        logger.info("Initiating autonomous domain discovery for '%s' (lead_id=%s)", company_name, lead_id)

        # 1. Check existing verified domains if not force refresh
        existing_domains = session.scalars(
            select(CompanyDomain).where(CompanyDomain.lead_id == lead_id)
        ).all()

        if existing_domains and not force_refresh:
            verified_primary = next((d for d in existing_domains if d.is_primary and d.verification_status == "verified"), None)
            if verified_primary:
                logger.info("Lead '%s' already has verified domain: %s", company_name, verified_primary.domain)
                lead.domain = verified_primary.normalized_domain
                lead.domain_discovery_status = "verified"
                lead.domain_confidence_score = verified_primary.confidence_score
                session.flush()
                return list(existing_domains)

        # Update lead status to discovering
        lead.domain_discovery_status = "discovering"
        session.flush()

        # 2. Gather candidates
        candidates = self._generate_candidates(lead)
        page_cache: dict[str, Optional[Page]] = {}

        # 3. Verify candidates concurrently so slow/dead hosts never serialize the run
        verified_candidates = self._verify_many(
            candidates, company_name, industry, location, page_cache
        )
        verified_candidates.sort(key=_candidate_sort_key)

        # 4. Explore the multi-domain ecosystem from the strongest match
        primary = next((c for c in verified_candidates if c.confidence_score >= 0.70), None)
        if primary:
            primary.relationship_type = "primary_corporate"
            seen = {c.normalized_domain for c in verified_candidates}
            hop_candidates = [
                c for c in self._discover_cross_domain_links(primary, company_name, page_cache)
                if c.normalized_domain not in seen
            ]
            seen.update(c.normalized_domain for c in hop_candidates)
            verified_candidates.extend(
                self._verify_many(hop_candidates, company_name, industry, location, page_cache)
            )

            # Second hop: brand/product portals link to sibling portals that the corporate
            # homepage never mentions (tata.cars -> ev.tata.cars, tatamotors.com -> trucks...).
            # Corporate and brand portals link to the widest ecosystem, so seed with them
            # first (one page per registrable domain) instead of the highest-scoring leaf.
            tier = {"primary_corporate": 0, "brand": 1, "product": 2, "subsidiary": 3, "regional": 4}
            portal_seeds = sorted(
                (c for c in verified_candidates
                 if c is not primary
                 and c.verification_status == "verified"
                 and c.relationship_type in tier),
                key=_candidate_sort_key,
            )
            seeds: list[DomainCandidate] = []
            seeded_roots: set[str] = set()
            for level in range(len(tier)):
                for cand in portal_seeds:
                    if len(seeds) >= _MAX_SECOND_HOP_PAGES:
                        break
                    if tier.get(cand.relationship_type) != level:
                        continue
                    root = _registrable_domain(cand.normalized_domain)
                    if root in seeded_roots:
                        continue
                    seeded_roots.add(root)
                    seeds.append(cand)
            second_hop: list[DomainCandidate] = []
            for seed in seeds:
                for cand in self._discover_cross_domain_links(
                    seed, company_name, page_cache, source="ecosystem_crosslink"
                ):
                    if cand.normalized_domain not in seen:
                        seen.add(cand.normalized_domain)
                        second_hop.append(cand)
            if second_hop:
                verified_candidates.extend(
                    self._verify_many(second_hop, company_name, industry, location, page_cache)
                )
            verified_candidates.sort(key=_candidate_sort_key)

        # 5. Persist candidates to CompanyDomain table
        persisted_records: list[CompanyDomain] = []
        # Older runs could persist internal link hosts (e.g. "edukaan.home.tatamotors");
        # prune auto-discovered rows that are not real public websites.
        for stale in session.scalars(
            select(CompanyDomain).where(CompanyDomain.lead_id == lead_id)
        ).all():
            if stale.discovery_source in _AUTO_DISCOVERY_SOURCES and not _has_public_tld(stale.normalized_domain):
                session.delete(stale)
        primary_candidates = [c for c in verified_candidates if c.relationship_type == "primary_corporate"]
        best_primary: Optional[DomainCandidate] = primary_candidates[0] if primary_candidates else None

        # A re-discovery must not leave the previous primary flagged alongside the new one.
        session.query(CompanyDomain).filter(CompanyDomain.lead_id == lead_id).update({"is_primary": False})

        for cand in verified_candidates:
            norm_dom = cand.normalized_domain
            # Avoid aggregator/blocked domains
            if any(norm_dom == b or norm_dom.endswith(f".{b}") for b in EXCLUDED_DOMAINS):
                continue

            existing = session.scalar(
                select(CompanyDomain).where(
                    CompanyDomain.lead_id == lead_id,
                    CompanyDomain.normalized_domain == norm_dom,
                )
            )

            is_prim = cand is best_primary

            if existing:
                existing.domain = cand.domain
                existing.verification_status = cand.verification_status
                existing.confidence_score = cand.confidence_score
                existing.discovery_source = cand.discovery_source
                existing.supporting_evidence = cand.evidence
                existing.relationship_type = cand.relationship_type
                existing.associated_brand_or_unit = cand.associated_brand_or_unit
                if is_prim:
                    existing.is_primary = True
                persisted_records.append(existing)
            else:
                new_dom = CompanyDomain(
                    lead_id=lead_id,
                    domain=cand.domain,
                    normalized_domain=norm_dom,
                    relationship_type=cand.relationship_type,
                    associated_brand_or_unit=cand.associated_brand_or_unit,
                    verification_status=cand.verification_status,
                    confidence_score=cand.confidence_score,
                    discovery_source=cand.discovery_source,
                    supporting_evidence=cand.evidence,
                    research_status="unresearched",
                    is_primary=is_prim,
                    is_excluded=False,
                )
                session.add(new_dom)
                persisted_records.append(new_dom)

        # 6. Update Lead state
        if best_primary and best_primary.confidence_score >= 0.70:
            lead.domain = best_primary.normalized_domain
            lead.domain_discovery_status = "verified"
            lead.domain_confidence_score = best_primary.confidence_score
            lead.domain_source = best_primary.discovery_source
            lead.domain_discovered_at = now()
        elif verified_candidates and any(c.confidence_score >= 0.45 for c in verified_candidates):
            top_cand = verified_candidates[0]
            lead.domain = top_cand.normalized_domain
            lead.domain_discovery_status = "confirmation_required"
            lead.domain_confidence_score = top_cand.confidence_score
            lead.domain_source = top_cand.discovery_source
            lead.domain_discovered_at = now()
        else:
            lead.domain_discovery_status = "failed"
            lead.domain_confidence_score = 0.0
            lead.domain_source = None
            lead.domain_discovered_at = now()

        session.flush()
        logger.info(
            "Domain discovery completed for '%s'. Status=%s, Primary Domain=%s, Total Discovered=%d",
            company_name,
            lead.domain_discovery_status,
            lead.domain,
            len(persisted_records),
        )
        return persisted_records

    def _generate_candidates(self, lead: Lead) -> list[DomainCandidate]:
        """Generates domain candidates using multi-source strategies."""
        candidates_dict: dict[str, DomainCandidate] = {}
        company_name = lead.company_name.strip()

        def add_candidate(domain_str: str, source: str, rel: str = "primary_corporate", unit: Optional[str] = None):
            try:
                norm = normalize_domain(domain_str)
            except Exception:
                return
            if not norm or not _has_public_tld(norm):
                return
            if any(norm == b or norm.endswith(f".{b}") for b in EXCLUDED_DOMAINS):
                return
            if norm not in candidates_dict:
                candidates_dict[norm] = DomainCandidate(
                    domain=norm,
                    normalized_domain=norm,
                    source_url=f"https://{norm}",
                    discovery_source=source,
                    relationship_type=rel,
                    associated_brand_or_unit=unit or company_name,
                )

        # Strategy 1: Existing lead domain if present
        if lead.domain:
            add_candidate(lead.domain, "imported_data", "primary_corporate")

        # Strategy 2: Lead email domain if non-free
        if lead.email and "@" in lead.email:
            email_domain = lead.email.split("@")[-1].strip().lower()
            if email_domain not in FREE_EMAIL_DOMAINS:
                add_candidate(email_domain, "contact_email", "primary_corporate")

        # Strategy 3: Deterministic domain slugs from the full company name.
        # "Tata Motors Extended Care" -> tatamotors.com, tata.com, tata.cars
        slugs = brand_slug_variants(company_name)
        extra_tlds = [".org", ".net", ".group", ".global"]
        if _AUTOMOTIVE_TERMS.search(company_name) or any(
            term in (lead.industry or "").lower() for term in ("automotive", "auto", "vehicle")
        ):
            # Brand gTLDs such as tata.cars / tata.auto are real corporate portals.
            extra_tlds.extend([".cars", ".auto"])

        for slug in slugs[:_MAX_HEURISTIC_SLUGS]:
            for tld in (".com", ".in", ".co.in"):
                add_candidate(f"{slug}{tld}", "heuristic_slug", "primary_corporate")
        for slug in slugs[:2]:
            for tld in dict.fromkeys(extra_tlds):
                add_candidate(f"{slug}{tld}", "heuristic_slug", "primary_corporate")

        # Strategy 4: Public Wikidata Knowledge Graph (P856 official website)
        try:
            self._query_wikidata_candidates(company_name, add_candidate)
        except Exception as exc:
            logger.debug("Wikidata candidate lookup notice: %s", exc)

        # Strategy 5: Wikipedia article external links (official + brand portals)
        try:
            self._query_wikipedia_candidates(company_name, add_candidate)
        except Exception as exc:
            logger.debug("Wikipedia candidate lookup notice: %s", exc)

        # Strategy 6: Search Accelerator (if Tavily/Serper enabled)
        try:
            self._query_search_accelerator(company_name, add_candidate)
        except Exception as exc:
            logger.debug("Search accelerator lookup notice: %s", exc)

        return list(candidates_dict.values())

    def _query_wikidata_candidates(self, company_name: str, add_fn):
        """Queries Wikidata public API for entity with official website property (P856)."""
        clean_name = clean_company_name(company_name)
        search_url = (
            f"https://www.wikidata.org/w/api.php?action=wbsearchentities&search={quote_plus(clean_name)}"
            "&language=en&format=json&limit=3"
        )
        text, _ = fetch_public_text(search_url, 200_000, deadline=self._deadline())
        data = json.loads(text)
        entities = data.get("search", [])
        for ent in entities[:2]:
            q_id = ent.get("id")
            if not q_id or not q_id.startswith("Q"):
                continue
            entity_url = f"https://www.wikidata.org/w/api.php?action=wbgetclaims&entity={q_id}&property=P856&format=json"
            ent_text, _ = fetch_public_text(entity_url, 200_000, deadline=self._deadline())
            claims = json.loads(ent_text).get("claims", {}).get("P856", [])
            for c in claims:
                mainsnak = c.get("mainsnak", {})
                datavalue = mainsnak.get("datavalue", {})
                val = datavalue.get("value")
                if isinstance(val, str) and "://" in val:
                    hostname = urlsplit(val).hostname
                    if hostname:
                        add_fn(hostname, "wikidata_p856", "primary_corporate", ent.get("label"))

    def _query_wikipedia_candidates(self, company_name: str, add_fn):
        """Reads a company's Wikipedia article links to find official and ecosystem portals.

        This replaces search-engine scraping with a public, stable API: the article for a
        real company lists its corporate site and often its brand/product domains too.
        """
        clean_name = clean_company_name(company_name) or company_name
        search_url = (
            "https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=3"
            f"&srsearch={quote_plus(clean_name)}"
        )
        text, _ = fetch_public_text(search_url, 300_000, deadline=self._deadline())
        titles = [
            item.get("title") for item in json.loads(text).get("query", {}).get("search", [])
            if item.get("title")
        ]
        if not titles:
            return

        for title in titles[:2]:
            parse_url = (
                "https://en.wikipedia.org/w/api.php?action=parse&format=json&redirects=1"
                "&prop=externallinks&page=" + quote_plus(title)
            )
            try:
                parse_text, _ = fetch_public_text(parse_url, 1_500_000, deadline=self._deadline())
                links = json.loads(parse_text).get("parse", {}).get("externallinks") or []
            except (SourceError, ValueError):
                continue
            for link in links:
                host = (urlsplit(link).hostname or "").lower().rstrip(".")
                if not host:
                    continue
                # Only brand-owned hosts: avoid namesakes such as Tata Steel for a
                # "Tata Motors Extended Care" lead.
                if not _host_matches_brand(host, company_name):
                    continue
                add_fn(host, "wikipedia_external_links", "primary_corporate", title)

    def _query_search_accelerator(self, company_name: str, add_fn):
        """Uses Tavily or Serper if configured in settings."""
        provider = (settings.research_search_provider or "").strip().lower()
        api_key = (settings.research_search_api_key or "").strip()
        if not provider or not api_key:
            return

        import httpx
        q = f"{company_name} official website"
        if provider == "tavily":
            resp = httpx.post(
                "https://api.tavily.com/search",
                json={"query": q, "search_depth": "basic", "max_results": 8, "api_key": api_key},
                timeout=10.0,
            )
            if resp.status_code == 200:
                for item in resp.json().get("results", []):
                    u = item.get("url")
                    if u:
                        host = urlsplit(u).hostname
                        if host:
                            add_fn(host, "tavily_search_accelerator", "primary_corporate", item.get("title"))
        elif provider == "serper":
            resp = httpx.post(
                "https://google.serper.dev/search",
                headers={"X-API-KEY": api_key, "Content-Type": "application/json"},
                json={"q": q, "num": 8},
                timeout=10.0,
            )
            if resp.status_code == 200:
                for item in resp.json().get("organic", []):
                    u = item.get("link")
                    if u:
                        host = urlsplit(u).hostname
                        if host:
                            add_fn(host, "serper_search_accelerator", "primary_corporate", item.get("title"))

    def _fetch_cached(
        self,
        domain: str,
        page_cache: Optional[dict[str, Optional[Page]]] = None,
        max_bytes: int = 400_000,
        evidence: Optional[dict[str, Any]] = None,
    ) -> Optional[Page]:
        """Fetches a homepage once per discovery run so cross-link hops never refetch it."""
        if page_cache is not None and domain in page_cache:
            page = page_cache[domain]
            if page is not None and evidence is not None:
                evidence["status_code"] = 200
                evidence["resolved_url"] = page.url
                evidence["title"] = page.title
            return page

        page: Optional[Page] = None
        for proto in ("https", "http"):
            url = f"{proto}://{domain}/"
            try:
                fetched = fetch_public_page(url, max_bytes=max_bytes, deadline=self._deadline())
                if fetched and fetched.text:
                    page = fetched
                    break
            except SourceError as exc:
                if evidence is not None:
                    evidence["fetch_error"] = str(exc)
                if any(marker in str(exc) for marker in _NO_HTTP_RETRY_MARKERS):
                    break
            except Exception as exc:
                if evidence is not None:
                    evidence["fetch_error"] = str(exc)

        if page_cache is not None:
            page_cache[domain] = page
        if page is not None and evidence is not None:
            evidence["status_code"] = 200
            evidence["resolved_url"] = page.url
            evidence["title"] = page.title
        return page

    def _verify_many(
        self,
        candidates: list[DomainCandidate],
        company_name: str,
        industry: str,
        location: str,
        page_cache: Optional[dict[str, Optional[Page]]] = None,
        max_workers: int = _VERIFY_WORKERS,
    ) -> list[DomainCandidate]:
        """Verifies candidates in parallel; one bad host must not stall the whole discovery."""
        if not candidates:
            return []
        results: list[DomainCandidate] = []
        workers = max(1, min(max_workers, len(candidates)))
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="domain-verify") as pool:
            futures = {
                pool.submit(self._verify_candidate, cand, company_name, industry, location, page_cache): cand
                for cand in candidates
            }
            for future in as_completed(futures):
                cand = futures[future]
                try:
                    score, status, evidence = future.result()
                except Exception as exc:
                    logger.debug("Candidate verification failed for %s: %s", cand.normalized_domain, exc)
                    score, status, evidence = 0.0, "failed", {
                        "domain": cand.normalized_domain, "error": str(exc)[:200],
                    }
                cand.confidence_score = score
                cand.verification_status = status
                cand.evidence = evidence
                if status in ("verified", "pending_review"):
                    results.append(cand)
        return results

    def _verify_candidate(
        self,
        candidate: DomainCandidate,
        company_name: str,
        industry: str,
        location: str,
        page_cache: Optional[dict[str, Optional[Page]]] = None,
    ) -> tuple[float, str, dict[str, Any]]:
        """
        Visits the candidate website and evaluates multiple verification signals:
        - Title & Branding match
        - Meta description & OpenGraph match
        - Copyright / footer corporate entity match
        - Industry & domain lexical match
        """
        evidence: dict[str, Any] = {"domain": candidate.domain}
        core_token = extract_core_brand_token(company_name).lower()
        clean_name = clean_company_name(company_name).lower()

        # Step 1: Lexical match of domain itself
        norm_dom = candidate.normalized_domain
        domain_labels = [label for label in norm_dom.split(".") if label]
        domain_without_tld = domain_labels[0] if domain_labels else norm_dom
        lexical_match = (
            core_token in domain_without_tld
            or domain_without_tld in core_token
            or any(core_token and core_token in label for label in domain_labels[1:-1])
        )
        evidence["domain_lexical_match"] = lexical_match

        # Step 2: Fetch homepage (shared cache avoids re-fetching for cross-links)
        page = self._fetch_cached(norm_dom, page_cache, max_bytes=350_000, evidence=evidence)

        if not page or not page.text:
            # Domain did not resolve or blocked
            score = 0.20 if lexical_match else 0.0
            return score, "failed", evidence

        text_lower = page.text.lower()
        title_lower = (page.title or "").lower()

        # Signal 1: Name in Title (weight 0.35)
        title_match = False
        if clean_name in title_lower or core_token in title_lower:
            title_match = True
        evidence["name_in_title"] = title_match

        # Signal 2: Name in Page Text / Body (weight 0.25)
        name_in_text = clean_name in text_lower or (core_token in text_lower and len(core_token) >= 3)
        evidence["name_in_body"] = name_in_text

        # Signal 3: Copyright / Corporate footer mention (weight 0.15)
        copyright_match = False
        if re.search(rf"(?:©|copyright|all rights reserved)[^.\n]{{0,60}}\b{re.escape(core_token)}\b", text_lower):
            copyright_match = True
        evidence["copyright_footer_match"] = copyright_match

        # Signal 4: Industry relevance (weight 0.15)
        industry_match = False
        ind_keywords = [
            "insurance", "motor", "vehicle", "car", "logistics", "freight",
            "transport", "supply chain", "warehouse", "manufacturing", "automotive",
        ]
        if industry:
            ind_keywords.extend([k.lower() for k in industry.split()])
        matched_ind = [k for k in ind_keywords if k in text_lower]
        if matched_ind:
            industry_match = True
            evidence["matched_industry_keywords"] = matched_ind[:5]

        # Calculate weighted confidence score
        score = 0.0
        if lexical_match:
            score += 0.20
        if title_match:
            score += 0.35
        if name_in_text:
            score += 0.20
        if copyright_match:
            score += 0.15
        if industry_match:
            score += 0.10

        score = min(1.0, max(0.0, score))
        evidence["final_score"] = round(score, 2)

        # Classification
        if score >= 0.70:
            status = "verified"
        elif score >= 0.45:
            status = "pending_review"
        else:
            status = "rejected"

        return score, status, evidence

    def _discover_cross_domain_links(
        self,
        primary_candidate: DomainCandidate,
        company_name: str,
        page_cache: Optional[dict[str, Optional[Page]]] = None,
        source: str = "corporate_crosslink",
    ) -> list[DomainCandidate]:
        """
        Discovers related product, subsidiary, regional, and brand domains by examining
        outgoing links and ecosystem anchors on a verified company website.
        """
        additional: list[DomainCandidate] = []
        primary_dom = primary_candidate.normalized_domain
        core_token = extract_core_brand_token(company_name).lower()
        brand_tokens = {core_token} | {key for key in brand_slug_variants(company_name) if len(key) >= 4}

        page = self._fetch_cached(primary_dom, page_cache, max_bytes=600_000)
        if not page or not page.external_links:
            return []

        seen_hosts: set[str] = {
            primary_dom, f"www.{primary_dom}",
            primary_candidate.domain, f"www.{primary_candidate.domain}",
        }

        for link in page.external_links[:200]:
            try:
                parsed = urlsplit(link)
                host = (parsed.hostname or "").lower().rstrip(".")
                if not host or host in seen_hosts:
                    continue
                seen_hosts.add(host)
                norm = normalize_domain(host)
            except Exception:
                continue

            # Exclude internal/non-public hosts and social/aggregators
            if not _has_public_tld(norm):
                continue
            if any(norm == b or norm.endswith(f".{b}") for b in EXCLUDED_DOMAINS):
                continue

            # Classify relationship
            rel_type = "other"
            brand_unit = company_name
            compact = norm.replace("-", "")
            brand_match = any(tok and tok in compact for tok in brand_tokens)

            if brand_match:
                if any(k in norm for k in _PRODUCT_HOST_HINTS):
                    rel_type = "product"
                    brand_unit = f"{company_name} Products"
                elif any(k in norm for k in ("express", "coldchain", "logistics", "supplychain", "finance")):
                    rel_type = "subsidiary"
                    brand_unit = f"{company_name} Subsidiary"
                elif any(norm.endswith(t) for t in _REGIONAL_TLDS) and not norm.endswith(".com"):
                    rel_type = "regional"
                    brand_unit = f"{company_name} Regional"
                else:
                    rel_type = "brand"
            elif any(k in norm for k in _IR_HOST_HINTS):
                rel_type = "investor_relations"
            elif any(k in norm for k in _SUPPORT_HOST_HINTS):
                rel_type = "support"
            elif any(k in norm for k in _SUBSIDIARY_HOST_HINTS) or any(
                k in norm for k in ("chaitanya", "express", "fin", "credit")
            ):
                rel_type = "subsidiary"
                brand_unit = f"{company_name} Group Entity"

            if rel_type != "other" or brand_match:
                additional.append(DomainCandidate(
                    domain=norm,
                    normalized_domain=norm,
                    source_url=f"https://{norm}",
                    discovery_source=source,
                    relationship_type=rel_type,
                    associated_brand_or_unit=brand_unit,
                ))

        return additional


domain_discovery_service = DomainDiscoveryService()
