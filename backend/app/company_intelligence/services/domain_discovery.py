"""Autonomous Company Domain Discovery and Verification Service.

Discovers, verifies, and classifies official company domains and multi-domain ecosystems
(corporate, product, subsidiary, brand, regional) without requiring manual user entry.
"""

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


class DomainDiscoveryService:
    """Autonomous company domain discovery, multi-domain resolution, and verification engine."""

    def __init__(self, request_timeout: float = 12.0):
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
        4. Cross-discovers product, brand, and subsidiary domains from verified sites.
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

        # 3. Verify each candidate
        verified_candidates: list[DomainCandidate] = []
        for cand in candidates:
            score, status, evidence = self._verify_candidate(cand, company_name, industry, location)
            cand.confidence_score = score
            cand.verification_status = status
            cand.evidence = evidence
            if status in ("verified", "pending_review"):
                verified_candidates.append(cand)

        # Sort candidates by confidence descending
        verified_candidates.sort(key=lambda c: (-c.confidence_score, c.relationship_type != "primary_corporate"))

        # 4. If primary candidate verified, explore multi-domain cross-links
        primary = next((c for c in verified_candidates if c.confidence_score >= 0.70), None)
        if primary:
            primary.relationship_type = "primary_corporate"
            primary.is_primary = True
            # Cross-discover subsidiary and product domains from primary site
            additional = self._discover_cross_domain_links(primary, company_name)
            for add_cand in additional:
                if not any(v.normalized_domain == add_cand.normalized_domain for v in verified_candidates):
                    score, status, evidence = self._verify_candidate(add_cand, company_name, industry, location)
                    add_cand.confidence_score = score
                    add_cand.verification_status = status
                    add_cand.evidence = evidence
                    if status in ("verified", "pending_review"):
                        verified_candidates.append(add_cand)

        # 5. Persist candidates to CompanyDomain table
        persisted_records: list[CompanyDomain] = []
        best_primary: Optional[DomainCandidate] = None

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

            is_prim = bool(cand.relationship_type == "primary_corporate" and (best_primary is None or cand.confidence_score > best_primary.confidence_score))
            if is_prim:
                best_primary = cand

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
        core_token = extract_core_brand_token(company_name)
        clean_name = clean_company_name(company_name)

        def add_candidate(domain_str: str, source: str, rel: str = "primary_corporate", unit: Optional[str] = None):
            try:
                norm = normalize_domain(domain_str)
            except Exception:
                return
            if not norm or any(norm == b or norm.endswith(f".{b}") for b in EXCLUDED_DOMAINS):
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

        # Strategy 3: Deterministic domain slugs from company name
        # e.g. "Navi Motor Insurance" -> navi.com, navi.in, navimotorinsurance.com
        name_slug = re.sub(r"[^a-z0-9]", "", clean_name.lower())
        full_slug = re.sub(r"[^a-z0-9]", "", company_name.lower())

        slugs = [core_token]
        if name_slug and name_slug != core_token:
            slugs.append(name_slug)
        if full_slug and full_slug not in slugs:
            slugs.append(full_slug)

        # For logistics / motor / insurance specific compound slugs
        if "insurance" in company_name.lower() and f"{core_token}insurance" not in slugs:
            slugs.append(f"{core_token}insurance")
        if "logistics" in company_name.lower() and f"{core_token}logistics" not in slugs:
            slugs.append(f"{core_token}logistics")

        tlds = [".com", ".in", ".org", ".co.in", ".net"]
        for s in slugs[:4]:
            if len(s) >= 3:
                for tld in tlds[:3]:
                    add_candidate(f"{s}{tld}", "heuristic_slug", "primary_corporate")

        # Strategy 4: Public Wikidata Knowledge Graph (P856 official website)
        try:
            self._query_wikidata_candidates(company_name, add_candidate)
        except Exception as exc:
            logger.debug("Wikidata candidate lookup notice: %s", exc)

        # Strategy 5: Public Search / News RSS feeds
        try:
            self._query_public_feed_candidates(company_name, add_candidate)
        except Exception as exc:
            logger.debug("Public feed candidate lookup notice: %s", exc)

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

    def _query_public_feed_candidates(self, company_name: str, add_fn):
        """Uses Google News RSS search to find official web destination mentions."""
        clean_name = clean_company_name(company_name)
        feed_url = f"https://news.google.com/rss/search?q={quote_plus(clean_name + ' official website')}&hl=en-IN&gl=IN&ceid=IN:en"
        text, _ = fetch_public_text(feed_url, 300_000, deadline=self._deadline())
        # Scan text for URLs
        found_urls = re.findall(r"https?://[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}", text)
        for u in found_urls[:10]:
            host = urlsplit(u).hostname
            if host:
                add_fn(host, "public_news_search", "primary_corporate")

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
                json={"query": q, "search_depth": "basic", "max_results": 5, "api_key": api_key},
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
                json={"q": q, "num": 5},
                timeout=10.0,
            )
            if resp.status_code == 200:
                for item in resp.json().get("organic", []):
                    u = item.get("link")
                    if u:
                        host = urlsplit(u).hostname
                        if host:
                            add_fn(host, "serper_search_accelerator", "primary_corporate", item.get("title"))

    def _verify_candidate(
        self,
        candidate: DomainCandidate,
        company_name: str,
        industry: str,
        location: str,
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
        domain_without_tld = norm_dom.split(".")[0]
        lexical_match = core_token in domain_without_tld or domain_without_tld in core_token
        evidence["domain_lexical_match"] = lexical_match

        # Step 2: Fetch homepage
        page: Optional[Page] = None
        for proto in ("https", "http"):
            url = f"{proto}://{norm_dom}/"
            try:
                page = fetch_public_page(url, max_bytes=350_000, deadline=self._deadline())
                if page and page.text:
                    evidence["status_code"] = 200
                    evidence["resolved_url"] = page.url
                    evidence["title"] = page.title
                    break
            except SourceError as exc:
                evidence["fetch_error"] = str(exc)
            except Exception as exc:
                evidence["fetch_error"] = str(exc)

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
    ) -> list[DomainCandidate]:
        """
        Discovers related product, subsidiary, regional, and brand domains by examining
        outgoing links and ecosystem anchors on the verified primary website.
        """
        additional: list[DomainCandidate] = []
        primary_dom = primary_candidate.normalized_domain
        core_token = extract_core_brand_token(company_name).lower()

        try:
            page = fetch_public_page(f"https://{primary_dom}/", max_bytes=500_000, deadline=self._deadline())
        except Exception:
            return []

        if not page or not page.external_links:
            return []

        seen_hosts: set[str] = {primary_dom, f"www.{primary_dom}"}

        for link in page.external_links[:100]:
            try:
                parsed = urlsplit(link)
                host = (parsed.hostname or "").lower().rstrip(".")
                if not host or host in seen_hosts:
                    continue
                seen_hosts.add(host)
                norm = normalize_domain(host)
            except Exception:
                continue

            # Exclude social/aggregators
            if any(norm == b or norm.endswith(f".{b}") for b in EXCLUDED_DOMAINS):
                continue

            # Classify relationship
            rel_type = "other"
            brand_unit = company_name

            # Check if domain shares core brand
            if core_token in norm:
                if any(k in norm for k in ("insurance", "motor", "lending", "mutualfund", "upi", "finserv", "commercial")):
                    rel_type = "product"
                    brand_unit = f"{company_name} Products"
                elif any(k in norm for k in ("express", "coldchain", "logistics", "supplychain", "finance")):
                    rel_type = "subsidiary"
                    brand_unit = f"{company_name} Subsidiary"
                elif any(norm.endswith(t) for t in (".co.uk", ".in", ".sg", ".ae", ".us", ".com.au")) and not norm.endswith(".com"):
                    rel_type = "regional"
                    brand_unit = f"{company_name} Regional"
                else:
                    rel_type = "brand"
            elif any(k in norm for k in ("investor", "ir.")):
                rel_type = "investor_relations"
            elif any(k in norm for k in ("support", "help", "care")):
                rel_type = "support"
            elif any(k in norm for k in ("foundation", "group", "ventures", "capital", "holdings", "chaitanya", "express", "fin", "credit")):
                rel_type = "subsidiary"
                brand_unit = f"{company_name} Group Entity"

            if rel_type != "other" or core_token in norm:
                additional.append(DomainCandidate(
                    domain=norm,
                    normalized_domain=norm,
                    source_url=f"https://{norm}",
                    discovery_source="corporate_crosslink",
                    relationship_type=rel_type,
                    associated_brand_or_unit=brand_unit,
                ))

        return additional


domain_discovery_service = DomainDiscoveryService()
