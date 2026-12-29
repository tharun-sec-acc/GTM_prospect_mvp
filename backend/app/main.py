import re
from collections import Counter
from datetime import datetime, timezone
from urllib.parse import urlsplit

from email_validator import EmailNotValidError, validate_email
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import apollo
from app.database import get_db
from app.imports import MAX_FILE_BYTES, validate_mapping, workbook_active_sheet_name, workbook_sheets
from app.models import (
    ApolloSearchResult, Batch, Campaign, CompanyDomain, Contact, EmailAttachment, EmailEvent, EmailMessage, EmailReply,
    Enrollment, ImportRow, Lead, Product, ProductLead, SalesTask, now,
)
from app.followup_api import router as followup_router
from app.public_tracking import router as public_router
from app.google_workspace import router as google_router
from app.microsoft_graph import router as microsoft_router
from app.company_intelligence.api import router as intelligence_router
from app.products import router as products_router
from app.email_templates import router as templates_router
from app.attachments import router as attachments_router
from app.product_research import router as product_research_router
from app.meetings import router as meetings_router
from app.meetings.service import meeting_service
from app.booking.routes import router as booking_router
from app.booking.models import Booking
from app.zoho.routes import router as zoho_router
from app.market_intelligence.routes import router as market_intelligence_router

app = FastAPI(title="DENSO Prospecting Pilot")
app.include_router(followup_router)
app.include_router(public_router)
app.include_router(google_router)
app.include_router(microsoft_router)
app.include_router(intelligence_router)
app.include_router(products_router)
app.include_router(templates_router)
app.include_router(attachments_router)
app.include_router(product_research_router)
app.include_router(meetings_router)
app.include_router(booking_router)
app.include_router(booking_router, prefix="/api")
app.include_router(zoho_router)
app.include_router(zoho_router, prefix="/api")
app.include_router(market_intelligence_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:9050", "http://127.0.0.1:9050", "http://localhost:8000", "http://127.0.0.1:8000"],
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def reject_cross_origin_mutations(request: Request, call_next):
    origin = request.headers.get("origin")
    if (request.method not in ("GET", "HEAD", "OPTIONS") and
        not request.url.path.startswith("/public/unsubscribe/") and origin and origin not in {
        "http://localhost:3000", "http://127.0.0.1:3000"
    }):
        return JSONResponse(status_code=403, content={"detail": "Origin not allowed."})
    return await call_next(request)


class MappingRequest(BaseModel):
    mapping: dict[str, object] = Field(default_factory=dict)


class DomainRequest(BaseModel):
    domain: str


class DomainCreateRequest(BaseModel):
    domain: str = Field(min_length=1, max_length=253)
    relationship_type: str = "primary_corporate"
    associated_brand_or_unit: str | None = None
    is_primary: bool = False
    auto_research: bool = True


class DomainUpdateRequest(BaseModel):
    relationship_type: str | None = None
    associated_brand_or_unit: str | None = None
    verification_status: str | None = None
    is_primary: bool | None = None
    is_excluded: bool | None = None


class EnrichRequest(BaseModel):
    apollo_id: str = Field(min_length=1, max_length=100)
    organization_confirmed: bool = False


class ContactCreate(BaseModel):
    name: str = Field(min_length=1, max_length=500)
    title: str | None = Field(default=None, max_length=500)
    email: str | None = Field(default=None, max_length=320)
    department: str | None = Field(default=None, max_length=255)
    seniority: str | None = Field(default=None, max_length=100)
    linkedin_url: str | None = Field(default=None, max_length=2048)
    location: str | None = Field(default=None, max_length=500)
    is_key_decision_maker: bool = False


class ContactUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=500)
    title: str | None = Field(default=None, max_length=500)
    email: str | None = Field(default=None, max_length=320)
    department: str | None = Field(default=None, max_length=255)
    seniority: str | None = Field(default=None, max_length=100)
    linkedin_url: str | None = Field(default=None, max_length=2048)
    location: str | None = Field(default=None, max_length=500)
    is_key_decision_maker: bool | None = None


def normalized_domain(value: object) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    parsed = urlsplit(raw if "://" in raw else f"//{raw}")
    host = (parsed.hostname or "").lower().rstrip(".")
    return host[4:] if host.startswith("www.") else host or None


def domain_matches(candidate: str | None, expected: str | None) -> bool:
    if not candidate or not expected:
        return False
    candidate, expected = candidate.lower().rstrip("."), expected.lower().rstrip(".")
    return candidate == expected or candidate.endswith(f".{expected}")


def contact_response(contact: Contact):
    return {
        "id": contact.id, "apollo_id": contact.apollo_id, "name": contact.name,
        "title": contact.title, "email": contact.email, "department": contact.department,
        "seniority": contact.seniority, "linkedin_url": contact.linkedin_url,
        "location": contact.location, "is_key_decision_maker": contact.is_key_decision_maker,
        "verification_status": contact.verification_status, "source": contact.source,
        "retrieved_at": contact.retrieved_at, "updated_at": contact.updated_at,
    }


def validate_contact_email(value: str | None) -> str | None:
    if value is None or not value.strip():
        return None
    try:
        return validate_email(value.strip(), check_deliverability=False).normalized.lower()
    except EmailNotValidError as exc:
        raise HTTPException(400, "Invalid business email address.") from exc


def require_lead(session: Session, lead_id: str):
    lead = session.get(Lead, lead_id)
    if not lead:
        raise HTTPException(404, "Lead not found.")
    return lead


def batch_response(session: Session, batch: Batch):
    rows = session.scalars(
        select(ImportRow).where(ImportRow.batch_id == batch.id).order_by(
            ImportRow.sheet_name, ImportRow.row_number
        )
    ).all()
    return {
        "id": batch.id, "filename": batch.filename, "status": batch.status,
        "error": batch.error, "headers": batch.headers, "mapping": batch.mapping,
        "counts": dict(Counter(row.status for row in rows)),
        "rows": [{"sheet_name": r.sheet_name, "row_number": r.row_number, "status": r.status, "message": r.message,
                  "lead_id": r.lead_id, "original": r.original} for r in rows],
        "sheets": batch.sheet_headers or {},
    }


def lead_response(lead: Lead):
    return {
        "id": lead.id, "company_name": lead.company_name, "domain": lead.domain,
        "industry": lead.industry, "designation": lead.designation, "location": lead.location,
        "email": lead.email, "revenue": lead.revenue, "phone": lead.phone,
        "remarks": lead.remarks, "key_person_info": lead.key_person_info, "extra": lead.extra,
        "domain_discovery_status": lead.domain_discovery_status or ("verified" if lead.domain else "not_started"),
        "domain_confidence_score": lead.domain_confidence_score,
        "domain_source": lead.domain_source,
        "domain_discovered_at": lead.domain_discovered_at.isoformat() if lead.domain_discovered_at else None,
        "research_status": lead.research_status or "unresearched",
        "research_job_id": lead.research_job_id,
        "last_researched_at": lead.last_researched_at.isoformat() if lead.last_researched_at else None,
        "research_error": lead.research_error,
    }


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/batches", status_code=201)
async def upload_batch(file: UploadFile = File(...), product_id: str | None = Form(default=None),
                      session: Session = Depends(get_db)):
    if not file.filename or not file.filename.lower().endswith(".xlsx"):
        raise HTTPException(400, "Upload an .xlsx file.")
    if product_id:
        product = session.get(Product, product_id)
        if product is None:
            raise HTTPException(404, "Product not found.")
        if product.status != "active":
            raise HTTPException(422, "Product is archived and cannot receive imports.")
    content = await file.read(MAX_FILE_BYTES + 1)
    try:
        sheets = workbook_sheets(content)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    active_name = workbook_active_sheet_name(content)
    active = sheets.get(active_name) if active_name else None
    active = active or next((sheet for sheet in sheets.values() if sheet["headers"]), None)
    headers = active["headers"] if active else []
    batch = Batch(filename=file.filename[:255], content=content, headers=headers,
                  sheet_headers={name: sheet["headers"] for name, sheet in sheets.items()}, status="draft",
                  product_id=product_id)
    session.add(batch)
    session.commit()
    return {"id": batch.id, "headers": headers,
            "preview": [{"name": name, "headers": sheet["headers"], "row_count": len(sheet["rows"]),
                         "column_count": len(sheet["headers"]),
                         "preview": [row for _, row in sheet["rows"][:5]]}
                        for name, sheet in sheets.items()],
            "sheets": [{"name": name, "headers": sheet["headers"], "row_count": len(sheet["rows"]),
                        "column_count": len(sheet["headers"]),
                        "preview": [row for _, row in sheet["rows"][:5]]}
                       for name, sheet in sheets.items()],
            "row_count": sum(len(sheet["rows"]) for sheet in sheets.values())}


@app.post("/batches/{batch_id}/start")
def start_batch(batch_id: str, request: MappingRequest, session: Session = Depends(get_db)):
    batch = session.get(Batch, batch_id)
    if not batch:
        raise HTTPException(404, "Batch not found.")
    if batch.status != "draft":
        raise HTTPException(409, "Batch has already been started.")
    try:
        if request.mapping and all(key in ("company_name", "domain", "email", "revenue", "phone", "remarks",
                                           "key_person_info", "designation", "industry", "location")
                                   for key in request.mapping):
            validate_mapping(request.mapping, batch.headers)
        else:
            sheets = workbook_sheets(batch.content)
            if not request.mapping or any(name not in sheets for name in request.mapping):
                raise ValueError("Select at least one valid worksheet.")
            for name, mapping in request.mapping.items():
                if not isinstance(mapping, dict):
                    raise ValueError("Each selected worksheet requires its own column mapping.")
                validate_mapping(mapping, sheets[name]["headers"])
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    batch.mapping = request.mapping
    batch.status = "pending"
    session.commit()
    return batch_response(session, batch)


@app.post("/batches/{batch_id}/retry")
def retry_batch(batch_id: str, session: Session = Depends(get_db)):
    batch = session.get(Batch, batch_id)
    if not batch:
        raise HTTPException(404, "Batch not found.")
    if batch.status != "failed":
        raise HTTPException(409, "Only failed batches can be retried.")
    batch.status = "pending"
    batch.error = None
    session.commit()
    return batch_response(session, batch)


@app.get("/batches")
def batches(product_id: str | None = Query(default=None), session: Session = Depends(get_db)):
    query = select(Batch).order_by(Batch.created_at.desc()).limit(100)
    if product_id:
        query = select(Batch).where(Batch.product_id == product_id).order_by(
            Batch.created_at.desc()
        ).limit(100)
    results = session.scalars(query).all()
    return [{"id": b.id, "filename": b.filename, "status": b.status, "error": b.error,
             "product_id": b.product_id} for b in results]


@app.get("/batches/{batch_id}")
def get_batch(batch_id: str, session: Session = Depends(get_db)):
    batch = session.get(Batch, batch_id)
    if not batch:
        raise HTTPException(404, "Batch not found.")
    return batch_response(session, batch)


@app.get("/batches/{batch_id}/preview")
def preview_batch(batch_id: str, session: Session = Depends(get_db)):
    batch = session.get(Batch, batch_id)
    if not batch:
        raise HTTPException(404, "Batch not found.")
    if batch.status != "draft":
        raise HTTPException(409, "Only draft batches can be mapped.")
    try:
        sheets = workbook_sheets(batch.content)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"id": batch.id, "headers": batch.headers,
            "sheets": [{"name": name, "headers": sheet["headers"], "row_count": len(sheet["rows"]),
                        "column_count": len(sheet["headers"]),
                        "preview": [row for _, row in sheet["rows"][:5]]}
                       for name, sheet in sheets.items()],
            "row_count": sum(len(sheet["rows"]) for sheet in sheets.values())}


@app.get("/leads")
def leads(session: Session = Depends(get_db)):
    return [lead_response(lead) for lead in session.scalars(
        select(Lead).order_by(Lead.created_at.desc()).limit(1000)
    ).all()]


def utc_timestamp(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


@app.get("/leads/{lead_id}/profile")
def lead_profile(lead_id: str, limit: int = Query(default=200, ge=1, le=500),
                 session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    # Automatic company domain discovery trigger on initial lead profile opening
    if (not lead.domain_discovery_status or lead.domain_discovery_status == "not_started") and not lead.domain:
        lead.domain_discovery_status = "discovering"
        session.commit()
        try:
            from app.tasks import discover_company_domain_task
            discover_company_domain_task.delay(lead.id, auto_research=True)
        except Exception:
            pass
    contacts = session.scalars(select(Contact).where(
        Contact.lead_id == lead_id
    ).order_by(Contact.is_active.desc(), Contact.name).limit(limit)).all()
    contact_count = session.scalar(select(func.count(Contact.id)).where(
        Contact.lead_id == lead_id, Contact.is_active.is_(True)
    )) or 0
    search_results = session.scalars(select(ApolloSearchResult).where(
        ApolloSearchResult.lead_id == lead_id
    ).order_by(ApolloSearchResult.retrieved_at.desc()).limit(100)).all()
    imports = session.execute(select(ImportRow, Batch.created_at).join(
        Batch, ImportRow.batch_id == Batch.id
    ).where(
        ImportRow.lead_id == lead_id, ImportRow.status == "imported"
    ).order_by(Batch.created_at.desc()).limit(100)).all()
    enrollments = session.scalars(select(Enrollment).where(
        Enrollment.lead_id == lead_id
    ).order_by(Enrollment.created_at.desc()).limit(limit)).all()
    enrollment_by_id = {item.id: item for item in enrollments}
    campaigns = session.scalars(select(Campaign).where(
        Campaign.id.in_({item.campaign_id for item in enrollments})
    )).all() if enrollments else []
    campaign_by_id = {item.id: item for item in campaigns}
    messages = session.scalars(select(EmailMessage).where(
        EmailMessage.enrollment_id.in_(enrollment_by_id)
    ).order_by(EmailMessage.created_at.desc()).limit(limit)).all() if enrollments else []
    message_ids = [item.id for item in messages]
    events = session.scalars(select(EmailEvent).where(
        EmailEvent.email_id.in_(message_ids)
    ).order_by(EmailEvent.event_time.desc()).limit(limit * 5)).all() if message_ids else []
    events_by_email: dict[str, list[EmailEvent]] = {}
    for event in events:
        events_by_email.setdefault(event.email_id, []).append(event)
    attachments = session.scalars(select(EmailAttachment).where(
        EmailAttachment.message_id.in_(message_ids),
        EmailAttachment.upload_status == "complete",
    )).all() if message_ids else []
    attachments_by_message: dict[str, list[dict]] = {}
    for att in attachments:
        attachments_by_message.setdefault(att.message_id, []).append({
            "id": att.id,
            "filename": att.filename_safe,
            "size_bytes": att.size_bytes,
            "content_type": att.content_type,
        })
    replies = session.scalars(select(EmailReply).where(
        EmailReply.enrollment_id.in_(enrollment_by_id)
    ).order_by(EmailReply.received_at.desc()).limit(limit)).all() if enrollments else []
    reply_ids = [item.id for item in replies]
    tasks = session.scalars(select(SalesTask).where(
        SalesTask.reply_id.in_(reply_ids)
    ).order_by(SalesTask.created_at.desc()).limit(limit)).all() if reply_ids else []
    timeline = []

    def add_activity(kind: str, happened_at: datetime | None, entity_id: str, summary: str, details=None):
        if happened_at is not None:
            timeline.append({"type": kind, "occurred_at": happened_at, "entity_id": entity_id,
                             "summary": summary, "details": details or {}})

    for item, imported_at in imports:
        add_activity("lead_imported", imported_at, item.id,
                     f"Imported from {item.sheet_name or 'legacy worksheet'}",
                     {"sheet_name": item.sheet_name or None, "row_number": item.row_number})
    for contact in contacts:
        add_activity("contact_added" if contact.is_active else "contact_removed",
                     contact.retrieved_at, contact.id, contact.name or "Contact",
                     {"source": contact.source, "title": contact.title,
                      "verification_status": contact.verification_status})
    for person in search_results:
        add_activity("apollo_search_result", person.retrieved_at, person.id,
                     f"Apollo result: {person.name or person.apollo_id}",
                     {"organization": person.organization_name,
                      "organization_domain": person.organization_domain})
    email_history = []
    for message in messages:
        enrollment = enrollment_by_id[message.enrollment_id]
        campaign = campaign_by_id.get(enrollment.campaign_id)
        contact = session.get(Contact, enrollment.contact_id) if enrollment.contact_id else None
        events_for_message = events_by_email.get(message.id, [])
        email_history.append({
            "id": message.id, "campaign_id": enrollment.campaign_id,
            "campaign_name": campaign.name if campaign else None, "recipient": enrollment.recipient,
            "contact_id": enrollment.contact_id,
            "contact_name": contact.name if contact else None,
            "step_number": message.step_number, "subject": message.subject, "body": message.body,
            "status": message.status, "created_at": message.created_at, "approved_at": message.approved_at,
            "due_at": message.due_at, "sent_at": message.sent_at,
            "delivery_confirmed": False,
            "attachments": attachments_by_message.get(message.id, []),
            "events": [{"type": event.event_type, "occurred_at": event.event_time,
                        "detail": event.detail} for event in events_for_message],
        })
        add_activity("email_drafted", message.created_at, message.id, message.subject or "Email draft",
                     {"recipient": enrollment.recipient, "step_number": message.step_number})
        add_activity("email_approved", message.approved_at, message.id, message.subject or "Email approved",
                     {"recipient": enrollment.recipient})
        add_activity("followup_scheduled" if message.step_number else "email_scheduled",
                     message.due_at if message.step_number else None, message.id,
                     message.subject or "Follow-up scheduled", {"recipient": enrollment.recipient})
        add_activity("smtp_accepted", message.sent_at, message.id, message.subject or "SMTP accepted",
                     {"recipient": enrollment.recipient,
                      "delivery_confirmed": False})
        for event in events_for_message:
            if event.event_type not in ("smtp_accepted",):
                add_activity(f"email_{event.event_type}", event.event_time, message.id,
                             f"Email {event.event_type}", {"detail": event.detail})
    for reply in replies:
        add_activity("customer_reply", reply.received_at, reply.id, reply.subject or "Customer replied",
                     {"sender": reply.sender, "classification": reply.classification})
    for task in tasks:
        add_activity("sales_task_created", task.created_at, task.id, task.title, {"status": task.status})
        add_activity("sales_task_completed", task.completed_at, task.id, task.title, {"status": task.status})
    lead_meetings = meeting_service.list_meetings(session, lead_id=lead.id)
    for m in lead_meetings:
        add_activity(
            f"{m['provider']}_meeting",
            m.get("scheduled_start") or m.get("created_at"),
            m["id"],
            f"Meeting ({m['provider'].upper()}): {m['title']}",
            {"status": m["status"], "join_url": m["join_url"], "type": m["meeting_type"]},
        )
    lead_bookings = session.scalars(select(Booking).where(Booking.lead_id == lead.id)).all()
    for b in lead_bookings:
        add_activity(
            "public_booking",
            b.created_at,
            b.id,
            f"Public Booking ({b.status.capitalize()}): {b.customer_name}",
            {
                "status": b.status,
                "start_time": b.start_time.isoformat() if b.start_time else None,
                "end_time": b.end_time.isoformat() if b.end_time else None,
                "meet_uri": b.google_meet_uri,
                "customer_email": b.customer_email,
                "profile_slug": b.profile.public_slug if b.profile else None,
            },
        )
    company_domains = session.scalars(select(CompanyDomain).where(
        CompanyDomain.lead_id == lead.id
    ).order_by(CompanyDomain.is_primary.desc(), CompanyDomain.confidence_score.desc())).all()
    timeline.sort(key=lambda item: utc_timestamp(item["occurred_at"]), reverse=True)
    return {
        "lead": lead_response(lead),
        "domains": [{
            "id": d.id,
            "domain": d.domain,
            "normalized_domain": d.normalized_domain,
            "relationship_type": d.relationship_type,
            "associated_brand_or_unit": d.associated_brand_or_unit,
            "verification_status": d.verification_status,
            "confidence_score": d.confidence_score,
            "discovery_source": d.discovery_source,
            "supporting_evidence": d.supporting_evidence,
            "research_status": d.research_status,
            "last_researched_at": d.last_researched_at.isoformat() if d.last_researched_at else None,
            "research_job_id": d.research_job_id,
            "is_primary": d.is_primary,
            "is_excluded": d.is_excluded,
        } for d in company_domains],
        "overview": {
            "contact_count": contact_count,
            "email_count": len(messages),
            "reply_count": len(replies),
            "meeting_count": len(lead_meetings),
            "lifecycle_stage": (getattr(lead, "stage", None) or (lead.extra or {}).get("stage") or "Lead"),
            "owner": None,
        },
        "contacts": [contact_response(contact) for contact in contacts if contact.is_active],
        "removed_contacts": [contact_response(contact) for contact in contacts if not contact.is_active],
        "apollo_search_results": [{
            "apollo_id": person.apollo_id, "name": person.name, "title": person.title,
            "organization": person.organization_name, "organization_domain": person.organization_domain,
            "organization_matches": domain_matches(person.organization_domain, lead.domain),
            "retrieved_at": person.retrieved_at,
        } for person in search_results],
        "email_history": email_history,
        "replies": [{
            "id": reply.id, "recipient": reply.sender, "subject": reply.subject, "body": reply.body,
            "classification": reply.classification, "received_at": reply.received_at,
        } for reply in replies],
        "campaigns": [{
            "id": campaign.id, "name": campaign.name, "status": campaign.status,
        } for campaign in campaigns],
        "meetings": {"implemented": True, "items": lead_meetings},
        "company_research": {"implemented": False, "items": []},
        "commercial_lifecycle": {"implemented": False, "items": []},
        "timeline": timeline[:limit],
        "timeline_limit": limit,
    }


@app.put("/leads/{lead_id}/domain")
def set_domain(lead_id: str, request: DomainRequest, session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    raw = request.domain.strip()
    parsed = urlsplit(raw if "://" in raw else f"//{raw}")
    if parsed.scheme and parsed.scheme.lower() not in {"http", "https"}:
        raise HTTPException(400, "Enter a company domain or an http(s) website URL.")
    try:
        has_port = parsed.port is not None
    except ValueError as exc:
        raise HTTPException(400, "Enter a valid company domain or website URL.") from exc
    domain = (parsed.hostname or "").lower().rstrip(".")
    if domain.startswith("www."):
        domain = domain[4:]
    if (parsed.username or parsed.password or has_port or len(domain) > 253 or not re.fullmatch(
        r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", domain
    )):
        raise HTTPException(400, "Enter a company domain or an http(s) website URL.")

    lead.domain = domain
    lead.domain_discovery_status = "verified"
    lead.domain_confidence_score = 1.0
    lead.domain_source = "manual_override"
    lead.domain_discovered_at = now()

    # Mark other domains non-primary
    session.query(CompanyDomain).filter(CompanyDomain.lead_id == lead.id).update({"is_primary": False})
    existing = session.scalar(select(CompanyDomain).where(
        CompanyDomain.lead_id == lead.id,
        CompanyDomain.normalized_domain == domain,
    ))
    if existing:
        existing.is_primary = True
        existing.verification_status = "verified"
        existing.confidence_score = 1.0
        existing.is_excluded = False
    else:
        new_dom = CompanyDomain(
            lead_id=lead.id,
            domain=domain,
            normalized_domain=domain,
            relationship_type="primary_corporate",
            associated_brand_or_unit=lead.company_name,
            verification_status="verified",
            confidence_score=1.0,
            discovery_source="manual_override",
            is_primary=True,
            is_excluded=False,
            research_status="unresearched",
        )
        session.add(new_dom)

    session.commit()
    return lead_response(lead)


@app.post("/leads/{lead_id}/domains/discover")
def trigger_domain_discovery(lead_id: str, force_refresh: bool = Query(default=True),
                             auto_research: bool = Query(default=True),
                             session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    lead.domain_discovery_status = "discovering"
    session.commit()
    from app.tasks import discover_company_domain_task
    discover_company_domain_task.delay(lead.id, auto_research=auto_research, force_refresh=force_refresh)
    return {
        "status": "discovering",
        "lead_id": lead.id,
        "company_name": lead.company_name,
        "message": f"Autonomous domain discovery initiated for {lead.company_name}",
    }


@app.get("/leads/{lead_id}/domains")
def get_company_domains(lead_id: str, session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    domains = session.scalars(select(CompanyDomain).where(
        CompanyDomain.lead_id == lead.id
    ).order_by(CompanyDomain.is_primary.desc(), CompanyDomain.confidence_score.desc())).all()
    return {
        "lead_id": lead.id,
        "company_name": lead.company_name,
        "discovery_status": lead.domain_discovery_status,
        "confidence_score": lead.domain_confidence_score,
        "primary_domain": lead.domain,
        "items": [{
            "id": d.id,
            "domain": d.domain,
            "normalized_domain": d.normalized_domain,
            "relationship_type": d.relationship_type,
            "associated_brand_or_unit": d.associated_brand_or_unit,
            "verification_status": d.verification_status,
            "confidence_score": d.confidence_score,
            "discovery_source": d.discovery_source,
            "supporting_evidence": d.supporting_evidence,
            "research_status": d.research_status,
            "last_researched_at": d.last_researched_at.isoformat() if d.last_researched_at else None,
            "research_job_id": d.research_job_id,
            "is_primary": d.is_primary,
            "is_excluded": d.is_excluded,
        } for d in domains],
    }


@app.post("/leads/{lead_id}/domains", status_code=201)
def add_company_domain(lead_id: str, data: DomainCreateRequest, session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    from app.company_intelligence.sources.website import normalize_domain, SourceError
    try:
        norm = normalize_domain(data.domain)
    except SourceError as exc:
        raise HTTPException(400, f"Invalid domain: {exc}") from exc

    existing = session.scalar(select(CompanyDomain).where(
        CompanyDomain.lead_id == lead.id,
        CompanyDomain.normalized_domain == norm,
    ))

    is_primary = data.is_primary or (lead.domain is None)
    if is_primary:
        session.query(CompanyDomain).filter(CompanyDomain.lead_id == lead.id).update({"is_primary": False})
        lead.domain = norm
        lead.domain_discovery_status = "verified"
        lead.domain_confidence_score = 1.0
        lead.domain_source = "manual_entry"
        lead.domain_discovered_at = now()

    if existing:
        existing.domain = data.domain
        existing.relationship_type = data.relationship_type
        existing.associated_brand_or_unit = data.associated_brand_or_unit or existing.associated_brand_or_unit
        existing.verification_status = "verified"
        existing.confidence_score = 1.0
        existing.is_primary = is_primary
        existing.is_excluded = False
        target = existing
    else:
        target = CompanyDomain(
            lead_id=lead.id,
            domain=data.domain,
            normalized_domain=norm,
            relationship_type=data.relationship_type,
            associated_brand_or_unit=data.associated_brand_or_unit or lead.company_name,
            verification_status="verified",
            confidence_score=1.0,
            discovery_source="manual_entry",
            is_primary=is_primary,
            is_excluded=False,
            research_status="unresearched",
        )
        session.add(target)

    session.commit()

    if data.auto_research and is_primary:
        from app.tasks import discover_company_domain_task
        discover_company_domain_task.delay(lead.id, auto_research=True)

    return {
        "id": target.id,
        "domain": target.domain,
        "normalized_domain": target.normalized_domain,
        "relationship_type": target.relationship_type,
        "verification_status": target.verification_status,
        "confidence_score": target.confidence_score,
        "is_primary": target.is_primary,
    }


@app.patch("/leads/{lead_id}/domains/{domain_id}")
def update_company_domain(lead_id: str, domain_id: str, data: DomainUpdateRequest,
                          session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    target = session.get(CompanyDomain, domain_id)
    if not target or target.lead_id != lead.id:
        raise HTTPException(404, "Domain record not found.")

    if data.relationship_type is not None:
        target.relationship_type = data.relationship_type
    if data.associated_brand_or_unit is not None:
        target.associated_brand_or_unit = data.associated_brand_or_unit
    if data.verification_status is not None:
        target.verification_status = data.verification_status
    if data.is_excluded is not None:
        target.is_excluded = data.is_excluded
    if data.is_primary is not None:
        if data.is_primary:
            session.query(CompanyDomain).filter(CompanyDomain.lead_id == lead.id).update({"is_primary": False})
            target.is_primary = True
            lead.domain = target.normalized_domain
            lead.domain_discovery_status = "verified"
        else:
            target.is_primary = False
            if lead.domain == target.normalized_domain:
                lead.domain = None

    session.commit()
    return {"status": "updated", "id": target.id, "domain": target.domain}


@app.delete("/leads/{lead_id}/domains/{domain_id}", status_code=204)
def delete_company_domain(lead_id: str, domain_id: str, session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    target = session.get(CompanyDomain, domain_id)
    if not target or target.lead_id != lead.id:
        raise HTTPException(404, "Domain record not found.")

    if target.is_primary or lead.domain == target.normalized_domain:
        lead.domain = None
        lead.domain_discovery_status = "failed"

    session.delete(target)
    session.commit()


@app.post("/leads/{lead_id}/domains/{domain_id}/research")
def trigger_domain_research(lead_id: str, domain_id: str, force_refresh: bool = Query(default=True),
                            session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    target = session.get(CompanyDomain, domain_id)
    if not target or target.lead_id != lead.id:
        raise HTTPException(404, "Domain record not found.")

    from app.company_intelligence.models import CompanyResearchProfile, ResearchJob
    from app.company_intelligence.orchestrator import _add_agent_runs
    from app.tasks import run_company_research

    domain = target.normalized_domain
    name = target.associated_brand_or_unit or lead.company_name

    company = session.scalar(select(CompanyResearchProfile).where(
        CompanyResearchProfile.domain == domain
    ))
    if not company:
        company = CompanyResearchProfile(
            company_name=name, domain=domain, lead_id=lead.id,
            country=lead.location,
        )
        session.add(company)
        session.flush()

    job = ResearchJob(
        company_id=company.id, lead_id=lead.id,
        depth="quick", force_refresh=force_refresh,
        status="queued", stage="queued", progress=0,
    )
    session.add(job)
    session.flush()
    company.latest_job_id = job.id
    target.research_status = "queued"
    target.research_job_id = job.id
    _add_agent_runs(session, job.id)
    session.commit()

    run_company_research.delay(job.id)
    return {"status": "queued", "job_id": job.id, "domain": domain}


@app.post("/leads/{lead_id}/apollo/search")
def search_contacts(lead_id: str, session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    if not lead.domain:
        raise HTTPException(400, "Confirm the company domain before searching.")
    try:
        people = apollo.search_people(lead.domain)
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc
    if not isinstance(people, list):
        raise HTTPException(502, "Apollo returned an unexpected people list.")
    results = []
    for person in people:
        if not isinstance(person, dict) or not isinstance(person.get("id"), str):
            continue
        organization = person.get("organization")
        organization = organization if isinstance(organization, dict) else {}
        organization_domain = normalized_domain(
            organization.get("primary_domain")
            or organization.get("domain")
            or organization.get("website_url")
            or organization.get("raw_domain")
            or person.get("organization_domain")
        )
        if not organization_domain:
            org_name = (organization.get("name") or "").lower().strip()
            lead_name = (lead.company_name or "").lower().strip()
            if org_name and lead_name and (org_name in lead_name or lead_name in org_name):
                organization_domain = lead.domain
        retrieved = session.scalar(select(ApolloSearchResult).where(
            ApolloSearchResult.lead_id == lead.id, ApolloSearchResult.apollo_id == person["id"]
        ))
        if retrieved is None:
            retrieved = ApolloSearchResult(lead_id=lead.id, apollo_id=person["id"])
            session.add(retrieved)
        retrieved.name = person.get("name") or " ".join(
            part for part in (person.get("first_name"), person.get("last_name_obfuscated")) if part
        ) or None
        retrieved.title = person.get("title")
        departments = person.get("departments")
        retrieved.department = ", ".join(departments) if isinstance(departments, list) and all(
            isinstance(value, str) for value in departments
        ) else None
        retrieved.seniority = person.get("seniority")
        retrieved.organization_name = organization.get("name")
        retrieved.organization_domain = organization_domain
        retrieved.linkedin_url = person.get("linkedin_url")
        retrieved.has_email = person.get("has_email") if isinstance(person.get("has_email"), bool) else None
        retrieved.retrieved_at = now()
        results.append(retrieved)
    session.commit()
    return [{
        "id": person.apollo_id, "name": person.name, "title": person.title,
        "department": person.department, "seniority": person.seniority,
        "organization": person.organization_name, "organization_domain": person.organization_domain,
        "organization_matches": domain_matches(person.organization_domain, lead.domain),
        "linkedin_url": person.linkedin_url, "has_email": person.has_email,
        "retrieved_at": person.retrieved_at,
    } for person in results]


@app.get("/leads/{lead_id}/apollo/search-results")
def saved_search_results(lead_id: str, session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    results = session.scalars(select(ApolloSearchResult).where(
        ApolloSearchResult.lead_id == lead.id
    ).order_by(ApolloSearchResult.retrieved_at.desc()).limit(100)).all()
    return [{
        "id": person.apollo_id, "name": person.name, "title": person.title,
        "department": person.department, "seniority": person.seniority,
        "organization": person.organization_name, "organization_domain": person.organization_domain,
        "organization_matches": domain_matches(person.organization_domain, lead.domain),
        "linkedin_url": person.linkedin_url, "has_email": person.has_email,
        "retrieved_at": person.retrieved_at,
    } for person in results]


@app.post("/leads/{lead_id}/apollo/enrich")
def enrich_contact(lead_id: str, request: EnrichRequest, session: Session = Depends(get_db)):
    lead = require_lead(session, lead_id)
    if not lead.domain:
        raise HTTPException(400, "Confirm the company domain before enriching.")
    existing = session.scalar(select(Contact).where(
        Contact.lead_id == lead_id, Contact.apollo_id == request.apollo_id
    ))
    if existing and existing.is_active and existing.email:
        raise HTTPException(409, "This contact has already been enriched.")
    candidate = session.scalar(select(ApolloSearchResult).where(
        ApolloSearchResult.lead_id == lead_id, ApolloSearchResult.apollo_id == request.apollo_id
    ))
    if candidate is None:
        raise HTTPException(409, "Search for and review this person before enrichment.")
    if not domain_matches(candidate.organization_domain, lead.domain) and not request.organization_confirmed:
        raise HTTPException(409, "Confirm that this person currently belongs to the selected company before enrichment.")
    try:
        person = apollo.enrich_person(request.apollo_id)
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc
    if not isinstance(person, dict):
        raise HTTPException(404, "Apollo did not find an enrichable contact.")
    organization = person.get("organization")
    organization = organization if isinstance(organization, dict) else {}
    enriched_domain = normalized_domain(
        organization.get("primary_domain")
        or organization.get("domain")
        or organization.get("website_url")
        or organization.get("raw_domain")
    )
    org_name = (organization.get("name") or "").lower().strip()
    lead_name = (lead.company_name or "").lower().strip()
    name_matches = bool(org_name and lead_name and (org_name in lead_name or lead_name in org_name))
    candidate_matches = domain_matches(candidate.organization_domain, lead.domain)
    enriched_matches = domain_matches(enriched_domain, lead.domain)
    organization_matches = candidate_matches or enriched_matches or name_matches
    if not organization_matches and not request.organization_confirmed:
        raise HTTPException(409, "Confirm that this person currently belongs to the selected company before saving.")
    raw_email = (
        person.get("email")
        or person.get("corporate_email")
        or (person.get("personal_emails")[0] if isinstance(person.get("personal_emails"), list) and person.get("personal_emails") else None)
        or person.get("sanitized_email")
    )
    email = validate_contact_email(raw_email) if isinstance(raw_email, str) else None
    if email:
        email_domain = email.rsplit("@", 1)[-1].lower()
        if not organization_matches:
            # Person was found at a different organization. Only retain email if it is on the target lead's domain.
            if not domain_matches(email_domain, lead.domain):
                email = None
    departments = person.get("departments")
    dept_str = (
        ", ".join(departments)
        if isinstance(departments, list) and all(isinstance(value, str) for value in departments)
        else candidate.department
    )
    if existing is None:
        contact = Contact(lead_id=lead_id, apollo_id=request.apollo_id)
        session.add(contact)
    else:
        contact = existing
        contact.is_active = True

    contact.name = person.get("name") or candidate.name
    contact.title = person.get("title") or candidate.title
    contact.email = email
    contact.department = dept_str
    contact.seniority = person.get("seniority") or candidate.seniority
    contact.linkedin_url = person.get("linkedin_url") or candidate.linkedin_url
    contact.location = person.get("city") or person.get("location")
    contact.source = "Apollo"
    contact.verification_status = "organization_verified" if organization_matches else "manually_verified"
    contact.updated_at = now()
    if not contact.retrieved_at:
        contact.retrieved_at = now()
    session.commit()
    return contact_response(contact)


@app.get("/contacts")
def list_contacts(
    lead_id: str | None = None,
    product_id: str | None = None,
    limit: int = Query(default=500, ge=1, le=1000),
    session: Session = Depends(get_db)
):
    query = (
        select(Contact, Lead.company_name, Lead.email.label("lead_email"))
        .join(Lead, Contact.lead_id == Lead.id)
        .where(Contact.is_active.is_(True))
    )
    if lead_id:
        query = query.where(Contact.lead_id == lead_id)
    elif product_id:
        product_lead_ids = select(ProductLead.lead_id).where(ProductLead.product_id == product_id)
        query = query.where(Contact.lead_id.in_(product_lead_ids))
    rows = session.execute(query.order_by(Lead.company_name, Contact.name).limit(limit)).all()
    results = []
    for contact, company_name, lead_email in rows:
        data = contact_response(contact)
        data["company_name"] = company_name
        data["lead_email"] = lead_email
        data["lead_id"] = contact.lead_id
        results.append(data)
    return results


@app.get("/leads/{lead_id}/contacts")
def contacts(lead_id: str, session: Session = Depends(get_db)):
    require_lead(session, lead_id)
    results = session.scalars(select(Contact).where(
        Contact.lead_id == lead_id, Contact.is_active.is_(True)
    ).order_by(Contact.name)).all()
    return [contact_response(contact) for contact in results]


@app.post("/leads/{lead_id}/contacts", status_code=201)
def create_contact(lead_id: str, data: ContactCreate, session: Session = Depends(get_db)):
    require_lead(session, lead_id)
    contact = Contact(
        lead_id=lead_id, apollo_id=None, name=data.name.strip(), title=data.title,
        email=validate_contact_email(data.email), department=data.department, seniority=data.seniority,
        linkedin_url=data.linkedin_url, location=data.location,
        is_key_decision_maker=data.is_key_decision_maker, source="Manual",
        verification_status="unverified", retrieved_at=now(), updated_at=now(),
    )
    session.add(contact)
    session.commit()
    return contact_response(contact)


@app.put("/leads/{lead_id}/contacts/{contact_id}")
def update_contact(lead_id: str, contact_id: str, data: ContactUpdate,
                   session: Session = Depends(get_db)):
    contact = session.scalar(select(Contact).where(
        Contact.id == contact_id, Contact.lead_id == lead_id, Contact.is_active.is_(True)
    ))
    if contact is None:
        raise HTTPException(404, "Contact not found.")
    values = data.model_dump(exclude_unset=True)
    if "email" in values:
        values["email"] = validate_contact_email(values["email"])
    if "name" in values and values["name"] is not None:
        values["name"] = values["name"].strip()
    for key, value in values.items():
        setattr(contact, key, value)
    contact.updated_at = now()
    session.commit()
    return contact_response(contact)


@app.delete("/leads/{lead_id}/contacts/{contact_id}", status_code=204)
def remove_contact(lead_id: str, contact_id: str, session: Session = Depends(get_db)):
    contact = session.scalar(select(Contact).where(
        Contact.id == contact_id, Contact.lead_id == lead_id, Contact.is_active.is_(True)
    ))
    if contact is None:
        raise HTTPException(404, "Contact not found.")
    contact.is_active, contact.updated_at = False, now()
    session.commit()
