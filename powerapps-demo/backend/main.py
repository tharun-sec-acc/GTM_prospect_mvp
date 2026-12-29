"""Sample backend for the Power Apps code-app demo.

Mirrors the shape of the GTM prospecting API (FastAPI + JSON REST) at a tiny
scale, so the code app can demonstrate calling a custom backend instead of
Dataverse. In a real deployment this would be the existing backend/app deployed
behind HTTPS with authentication and exposed to Power Apps as a custom connector
(its OpenAPI spec is served automatically at /openapi.json).

Run locally:
    python -m uvicorn main:app --port 8100
"""

from datetime import datetime, timezone
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="GTM Sample API", version="0.1.0")

# Power Apps code apps run inside an iframe on *.powerapps.com and call backends
# cross-origin. A deployed backend must restrict this list to the real tenant
# domains instead of "*". For local testing "*" keeps things simple.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class Company(BaseModel):
    id: str
    name: str
    domain: Optional[str] = None
    industry: Optional[str] = None
    country: Optional[str] = None
    employees: Optional[int] = None
    score: Optional[float] = None
    updated_at: datetime


# Synthetic demo data only — no real prospects.
_COMPANIES = [
    Company(id="c1", name="Acme Automotive", domain="acme-auto.example.com",
            industry="Automotive", country="Japan", employees=12400, score=87.5,
            updated_at=datetime(2026, 11, 20, tzinfo=timezone.utc)),
    Company(id="c2", name="Northwind Mobility", domain="northwind-mobility.example.com",
            industry="EV Manufacturing", country="Germany", employees=5300, score=74.0,
            updated_at=datetime(2026, 11, 22, tzinfo=timezone.utc)),
    Company(id="c3", name="Contoso Fleet Services", domain="contoso-fleet.example.com",
            industry="Fleet Management", country="United States", employees=980, score=61.2,
            updated_at=datetime(2026, 11, 25, tzinfo=timezone.utc)),
    Company(id="c4", name="Fabrikam Parts", domain="fabrikam-parts.example.com",
            industry="Tier-1 Supplier", country="India", employees=7600, score=55.8,
            updated_at=datetime(2026, 11, 27, tzinfo=timezone.utc)),
]


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "gtm-sample-api"}


@app.get("/companies", response_model=list[Company])
def list_companies(
    q: Optional[str] = Query(default=None, description="Name/domain substring filter"),
    limit: int = Query(default=50, ge=1, le=200),
) -> list[Company]:
    results = _COMPANIES
    if q:
        needle = q.lower()
        results = [
            c for c in results
            if needle in c.name.lower() or (c.domain and needle in c.domain)
        ]
    return sorted(results, key=lambda c: c.score or 0, reverse=True)[:limit]


@app.get("/companies/{company_id}", response_model=Company)
def get_company(company_id: str) -> Company:
    for company in _COMPANIES:
        if company.id == company_id:
            return company
    raise HTTPException(status_code=404, detail="company not found")
