from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.mailer import send_claimed
from app.models import Campaign, EmailMessage, EmailReply, Enrollment, Lead, now
from app.reply_actions import apply_classification, has_prospect_reply


@pytest.fixture()
def test_session_factory():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    def override_get_db():
        with TestingSessionLocal() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    yield TestingSessionLocal
    app.dependency_overrides.clear()
    Base.metadata.drop_all(engine)


def test_prospect_reply_cancels_pending_followups_and_blocks_send_now(test_session_factory):
    with test_session_factory.begin() as session:
        lead = Lead(company_name="VRL Logistics", company_key="vrl logistics", email="prospect@vrllogistics.in")
        session.add(lead)
        session.flush()

        campaign = Campaign(name="TWMS Sequence", mode="automatic", delays=[1, 3, 5], status="active")
        session.add(campaign)
        session.flush()

        enrollment = Enrollment(
            campaign_id=campaign.id,
            lead_id=lead.id,
            recipient="prospect@vrllogistics.in",
            status="active",
            reply_blocked=False,
            unsubscribe_token="test-unsub-token-123",
        )
        session.add(enrollment)
        session.flush()

        main_mail = EmailMessage(
            enrollment_id=enrollment.id,
            step_number=0,
            subject="VRL Logistics costs",
            body="Initial outreach",
            status="sent",
            sent_at=now() - timedelta(days=1),
            message_id="<main@test>",
            open_token="open-main",
            manual_reply=False,
        )
        followup_1 = EmailMessage(
            enrollment_id=enrollment.id,
            step_number=1,
            subject="Re: VRL Logistics costs",
            body="Follow-up 1",
            status="approved",
            approved_at=now() - timedelta(days=1),
            due_at=now() - timedelta(hours=1),
            message_id="<fu1@test>",
            open_token="open-fu1",
            manual_reply=False,
        )
        followup_2 = EmailMessage(
            enrollment_id=enrollment.id,
            step_number=2,
            subject="Re: VRL Logistics costs",
            body="Follow-up 2",
            status="draft",
            message_id="<fu2@test>",
            open_token="open-fu2",
            manual_reply=False,
        )
        session.add_all([main_mail, followup_1, followup_2])
        session.flush()

        reply = EmailReply(
            mailbox_uid="uid-123",
            enrollment_id=enrollment.id,
            original_email_id=main_mail.id,
            sender="prospect@vrllogistics.in",
            subject="Re: VRL Logistics costs",
            body="Hi, I am interested, what time shall we book?",
            classification="interested",
        )
        session.add(reply)
        session.flush()

        apply_classification(session, reply, "interested")
        session.flush()

        assert enrollment.reply_blocked is True
        assert has_prospect_reply(session, enrollment) is True
        assert followup_1.status == "cancelled"
        assert followup_1.due_at is None
        assert followup_2.status == "cancelled"
        assert followup_2.due_at is None
        fu1_id = followup_1.id
        enr_id = enrollment.id

    # Re-approving/sending via /send-now must be blocked with 409
    with _ApproveMessageCtx(test_session_factory, fu1_id):
        client = TestClient(app)
        resp = client.post(f"/messages/{fu1_id}/send-now", json={"simulate": True})
        assert resp.status_code == 409
        assert "stopped" in resp.json()["detail"].lower()

    # Manual reply on the same enrollment is still allowed (not blocked)
    with test_session_factory.begin() as session:
        enr = session.get(Enrollment, enr_id)
        manual = EmailMessage(
            enrollment_id=enr.id,
            step_number=99,
            subject="Re: VRL Logistics costs",
            body="Let's meet Thursday at 3 PM.",
            status="approved",
            approved_at=now(),
            message_id="<manual@test>",
            open_token="open-manual",
            manual_reply=True,
        )
        session.add(manual)
        session.flush()
        manual_id = manual.id

    client = TestClient(app)
    resp_manual = client.post(f"/messages/{manual_id}/send-now", json={"simulate": True})
    assert resp_manual.status_code == 200
    assert resp_manual.json()["status"] == "sent"


class _ApproveMessageCtx:
    def __init__(self, factory, msg_id: str):
        self.factory = factory
        self.msg_id = msg_id

    def __enter__(self):
        with self.factory.begin() as session:
            msg = session.get(EmailMessage, self.msg_id)
            msg.status = "approved"
            msg.approved_at = now()

    def __exit__(self, exc_type, exc, tb):
        return False
