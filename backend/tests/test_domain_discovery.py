import pytest
from unittest.mock import MagicMock, patch
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import CompanyDomain, Lead, new_id
from app.company_intelligence.models import CompanyResearchProfile, ResearchJob
from app.company_intelligence.services.domain_discovery import (
    DomainCandidate,
    DomainDiscoveryService,
    clean_company_name,
    extract_core_brand_token,
    EXCLUDED_DOMAINS,
    FREE_EMAIL_DOMAINS,
)
from app.company_intelligence.sources.website import Page


from sqlalchemy.pool import StaticPool


@pytest.fixture
def memory_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    session = Session()
    yield session
    session.close()


def test_clean_company_name_and_token():
    assert clean_company_name("Navi Motor Insurance Private Limited") == "Navi"
    assert extract_core_brand_token("Navi Motor Insurance Private Limited") == "navi"

    assert clean_company_name("Transport Corporation of India Ltd.") == "Transport of"
    assert extract_core_brand_token("Transport Corporation of India Ltd.") == "transport"

    assert clean_company_name("Tata Motors Limited") == "Tata"
    assert extract_core_brand_token("Tata Motors Limited") == "tata"


def test_candidate_generation_and_denylist_filtering():
    service = DomainDiscoveryService()
    lead = Lead(
        id=new_id(),
        company_name="Navi Motor Insurance",
        company_key="navi-motor-insurance",
        email="contact@navimotorinsurance.com",
        industry="Insurance",
        location="Bengaluru, Karnataka",
    )

    candidates = service._generate_candidates(lead)
    candidate_domains = {c.normalized_domain for c in candidates}

    # Should include core token slug and email domain
    assert "navi.com" in candidate_domains or "navimotorinsurance.com" in candidate_domains
    assert "navimotorinsurance.com" in candidate_domains

    # Aggregators and social platforms must NEVER be candidates
    for excluded in EXCLUDED_DOMAINS:
        assert excluded not in candidate_domains
        assert f"www.{excluded}" not in candidate_domains

    # Free email domains must not be candidates
    for free_mail in FREE_EMAIL_DOMAINS:
        assert free_mail not in candidate_domains


def test_verification_scoring_high_confidence():
    service = DomainDiscoveryService()
    candidate = DomainCandidate(
        domain="navi.com",
        normalized_domain="navi.com",
        source_url="https://navi.com",
        discovery_source="heuristic_slug",
    )

    mock_page = Page(
        url="https://navi.com/",
        title="Navi - Seamless Health & Motor Insurance, Home Loans",
        text="Welcome to Navi. Navi offers digital motor insurance, health insurance, and personal loans. Copyright 2026 Navi Technologies Ltd. All rights reserved.",
        links=[],
        published_at=None,
        category="overview",
        content_hash="mock123",
        retrieval_method="playwright",
        external_links=["https://navimotorinsurance.com", "https://chaitanyaindia.in"],
    )

    with patch("app.company_intelligence.services.domain_discovery.fetch_public_page", return_value=mock_page):
        score, status, evidence = service._verify_candidate(
            candidate,
            company_name="Navi Motor Insurance",
            industry="Insurance",
            location="Bengaluru",
        )

        assert score >= 0.70
        assert status == "verified"
        assert evidence["name_in_title"] is True
        assert evidence["name_in_body"] is True
        assert evidence["domain_lexical_match"] is True


def test_verification_scoring_unrelated_aggregator_rejection():
    service = DomainDiscoveryService()
    candidate = DomainCandidate(
        domain="unrelatedportal.com",
        normalized_domain="unrelatedportal.com",
        source_url="https://unrelatedportal.com",
        discovery_source="heuristic_slug",
    )

    mock_page = Page(
        url="https://unrelatedportal.com/",
        title="Generic Shopping Portal",
        text="Buy clothes, shoes, and groceries online. Low prices on electronics and apparel.",
        links=[],
        published_at=None,
        category="overview",
        content_hash="mock456",
        retrieval_method="static",
    )

    with patch("app.company_intelligence.services.domain_discovery.fetch_public_page", return_value=mock_page):
        score, status, evidence = service._verify_candidate(
            candidate,
            company_name="Navi Motor Insurance",
            industry="Insurance",
            location="Bengaluru",
        )

        assert score < 0.45
        assert status == "rejected"
        assert evidence["name_in_title"] is False
        assert evidence["name_in_body"] is False


def test_cross_domain_discovery_from_verified_site():
    service = DomainDiscoveryService()
    primary_candidate = DomainCandidate(
        domain="navi.com",
        normalized_domain="navi.com",
        source_url="https://navi.com",
        discovery_source="heuristic_slug",
        confidence_score=0.95,
        verification_status="verified",
    )

    mock_page = Page(
        url="https://navi.com/",
        title="Navi Official Site",
        text="Navi corporate overview.",
        links=[],
        published_at=None,
        category="overview",
        content_hash="mock789",
        retrieval_method="static",
        external_links=[
            "https://navimotorinsurance.com/quote",
            "https://chaitanyaindia.in/microfinance",
            "https://policybazaar.com/insurance",  # Should be filtered out
            "https://linkedin.com/company/navi",   # Should be filtered out
        ],
    )

    with patch("app.company_intelligence.services.domain_discovery.fetch_public_page", return_value=mock_page):
        additional = service._discover_cross_domain_links(primary_candidate, "Navi Motor Insurance")
        add_domains = {c.normalized_domain: c for c in additional}

        assert "navimotorinsurance.com" in add_domains
        assert add_domains["navimotorinsurance.com"].relationship_type == "product"

        assert "chaitanyaindia.in" in add_domains

        # Blocked domains must not appear
        assert "policybazaar.com" not in add_domains
        assert "linkedin.com" not in add_domains


def test_discover_and_verify_domains_flow(memory_db):
    service = DomainDiscoveryService()
    lead = Lead(
        id=new_id(),
        company_name="Navi Motor Insurance",
        company_key="navi-motor-insurance",
        industry="Insurance",
        location="Bengaluru",
        domain_discovery_status="not_started",
    )
    memory_db.add(lead)
    memory_db.commit()

    mock_page_primary = Page(
        url="https://navi.com/",
        title="Navi - Digital Motor Insurance & Finance",
        text="Navi provides instant paperless motor insurance. © Navi Technologies Ltd.",
        links=[],
        published_at=None,
        category="overview",
        content_hash="hash_primary",
        retrieval_method="playwright",
        external_links=["https://navimotorinsurance.com"],
    )

    mock_page_product = Page(
        url="https://navimotorinsurance.com/",
        title="Navi Motor Insurance Products",
        text="Official vehicle insurance by Navi. Save up to 85% on car insurance.",
        links=[],
        published_at=None,
        category="overview",
        content_hash="hash_product",
        retrieval_method="playwright",
    )

    def mock_fetch(url, **kwargs):
        if "navimotorinsurance.com" in url:
            return mock_page_product
        return mock_page_primary

    with patch("app.company_intelligence.services.domain_discovery.fetch_public_page", side_effect=mock_fetch):
        domains = service.discover_and_verify_domains(memory_db, lead)

        assert len(domains) >= 1
        assert lead.domain_discovery_status == "verified"
        assert lead.domain == "navi.com"
        assert lead.domain_confidence_score is not None and lead.domain_confidence_score >= 0.70

        # Check records in CompanyDomain
        persisted = memory_db.scalars(
            select(CompanyDomain).where(CompanyDomain.lead_id == lead.id)
        ).all()
        assert len(persisted) >= 1
        primary = next(d for d in persisted if d.is_primary)
        assert primary.normalized_domain == "navi.com"
        assert primary.verification_status == "verified"


def test_api_domain_management(memory_db):
    from fastapi.testclient import TestClient
    from app.main import app
    from app.database import get_db

    app.dependency_overrides[get_db] = lambda: memory_db

    lead = Lead(
        id=new_id(),
        company_name="Transport Corporation of India",
        company_key="tci-test",
        industry="Logistics",
        location="Gurugram",
        domain=None,
    )
    memory_db.add(lead)
    memory_db.commit()

    client = TestClient(app)

    # 1. Add primary domain
    res = client.post(f"/leads/{lead.id}/domains", json={
        "domain": "tcil.com",
        "relationship_type": "primary_corporate",
        "is_primary": True,
        "auto_research": False,
    })
    assert res.status_code == 201
    created_id = res.json()["id"]

    # 2. Add secondary product domain
    res2 = client.post(f"/leads/{lead.id}/domains", json={
        "domain": "tciexpress.in",
        "relationship_type": "subsidiary",
        "associated_brand_or_unit": "TCI Express",
        "is_primary": False,
        "auto_research": False,
    })
    assert res2.status_code == 201
    sec_id = res2.json()["id"]

    # 3. List domains
    list_res = client.get(f"/leads/{lead.id}/domains")
    assert list_res.status_code == 200
    items = list_res.json()["items"]
    assert len(items) == 2
    domains_map = {item["domain"]: item for item in items}
    assert "tcil.com" in domains_map
    assert "tciexpress.in" in domains_map
    assert domains_map["tcil.com"]["is_primary"] is True
    assert domains_map["tciexpress.in"]["is_primary"] is False

    # 4. Patch secondary domain to exclude
    patch_res = client.patch(f"/leads/{lead.id}/domains/{sec_id}", json={
        "is_excluded": True,
    })
    assert patch_res.status_code == 200

    # 5. Delete primary domain
    del_res = client.delete(f"/leads/{lead.id}/domains/{created_id}")
    assert del_res.status_code == 204

    # Verify primary cleared on lead
    memory_db.refresh(lead)
    assert lead.domain is None

    app.dependency_overrides.clear()


def test_discover_company_domain_task_auto_research(memory_db):
    lead = Lead(
        id=new_id(),
        company_name="Navi Motor Insurance",
        company_key="navi-auto-test",
        industry="Insurance",
        location="Bengaluru",
        domain=None,
        domain_discovery_status="not_started",
    )
    memory_db.add(lead)
    memory_db.commit()

    from app.tasks import discover_company_domain_task

    mock_domains = [
        CompanyDomain(
            id=new_id(),
            lead_id=lead.id,
            domain="navi.com",
            normalized_domain="navi.com",
            relationship_type="primary_corporate",
            verification_status="verified",
            confidence_score=0.95,
            is_primary=True,
            is_excluded=False,
        )
    ]

    with patch("app.company_intelligence.services.domain_discovery.domain_discovery_service.discover_and_verify_domains", return_value=mock_domains), \
         patch("app.database.SessionLocal", return_value=memory_db), \
         patch("app.tasks.run_company_research.delay") as mock_delay:

        # Replace SessionLocal.begin context manager for test
        from contextlib import contextmanager
        @contextmanager
        def mock_begin():
            yield memory_db

        with patch("app.tasks.SessionLocal.begin", side_effect=mock_begin):
            result = discover_company_domain_task(lead.id, auto_research=True)

            assert result["status"] == "research_queued"
            assert result["domain"] == "navi.com"
            assert mock_delay.called
            assert lead.research_status == "queued"

