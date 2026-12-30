"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import DirectOutreachPanel from "./direct-outreach-panel";
import LeadConversationWorkspace from "./lead-conversation-workspace";
import OutreachBulkSection from "./outreach-bulk-section";
import OutreachTemplatesPanel from "./outreach-templates-panel";
import RecipientPicker from "./recipient-picker";
import ResearchFactPicker from "./research-fact-picker";
import UiIcon from "./ui-icon";

const API = "http://localhost:8000";
type Lead = { id: string; company_name: string; email: string | null };
type Campaign = { id: string; name: string; mode: "manual" | "automatic"; delays: number[]; status: string };
type Event = { event_type: string; event_time: string };
type Message = {
  id: string; step_number: number; subject: string; body: string; status: string;
  due_at: string | null; sent_at: string | null; approved_at: string | null;
  message_id: string; last_error: string | null; manual_reply: boolean; events: Event[];
};
type Reply = { id: string; sender: string | null; subject: string | null; body: string; classification: string | null };
type Enrollment = {
  id: string; lead_id: string; company_name: string; contact_id: string | null; contact_name: string | null;
  recipient: string; status: string; reply_blocked: boolean;
  messages: Message[]; replies: Reply[];
};
type Detail = Campaign & { sequence_approved_at: string | null; enrollments: Enrollment[] };
type Mailbox = { last_success_at: string | null; last_error: string | null };
type MailCapacity = {
  window_hours: number; configured_limit: number; attempts_counted: number;
  remaining_application_budget: number; sending_enabled: boolean; note: string;
  unsubscribe_enabled: boolean; tracking_enabled: boolean; tracking_configured: boolean; tracking_note: string;
};
type BedrockStatus = { configured: boolean; region: string | null; model_id: string | null; note: string };
type InferenceProfile = { id: string; arn: string; name: string; type: string; regions: string[] };
type ProfilePage = { profiles: InferenceProfile[]; next_token: string | null };
type SalesTask = { id: string; title: string; status: string };
type Analytics = {
  recipient_count: number; active_recipient_count: number; stopped_recipient_count: number;
  suppressed_recipient_count: number; replied_recipient_count: number;
  accepted_recipient_count: number; accepted_email_count: number;
  opened_recipient_count: number; clicked_recipient_count: number;
  reply_rate_percent: number | null; open_rate_percent: number | null; click_rate_percent: number | null;
  engagement_note: string;
};
type Attachment = { id: string; filename: string; size_bytes: number; mime_type: string; created_at: string };
type ReceivedReplyItem = {
  id: string;
  sender: string | null;
  recipient: string | null;
  company_name: string | null;
  contact_name: string | null;
  subject: string | null;
  body: string;
  body_snippet: string;
  classification: string;
  received_at: string;
  original_email_id: string | null;
  original_subject: string | null;
  original_step: number | null;
  enrollment_id: string | null;
};
type MailboxAnalytics = {
  mailbox_address: string;
  total_sent: number;
  total_received: number;
  total_matched_replies: number;
  reply_rate_percent: number;
  classification_counts: Record<string, number>;
  recent_received: ReceivedReplyItem[];
};

const DEFAULT_SOLWER_CONTEXT = `DENSO Solwer TWMS (Transport & Warehouse Management System). Digitizes inbound & outbound operations, vehicle selection, load optimization, route planning, real-time tracking, e-POD, and ERP integration (SAP). Delivers potential transport cost savings of up to 20-30%, urgent shipment reduction of 5-25%, and invoicing labor reduction of 10-30%.

Target ICP: PAN India manufacturers, ₹100 Cr+ revenue, 30+ employees, 2-3+ factories/warehouses/dispatch hubs.
Priority Industries: Automotive & Auto Components, Industrial Manufacturing & Engineering.
Decision Makers: Head/VP Supply Chain, Logistics, Operations, Plant Heads, CIO/IT.`;

function getSolwerDefaultCopy(step: number, companyName: string = "your company", contactName: string = "there") {
  const safeComp = companyName || "your company";
  const firstName = contactName ? contactName.split(" ")[0] : "there";
  if (step === 0) {
    return {
      subject: `${safeComp}’s logistics costs`,
      body: `Hi ${firstName},\n\nAre transport and warehouse costs increasing at ${safeComp}?\n\nFor manufacturers managing multiple plants, warehouses, and transporters, - manual coordination, limited shipment visibility, and poor vehicle utilization can increase operation costs.\n\nDENSO's Solwer TWMS helps digitize and optimize inbound and outbound operations, from raw material movement to finished goods delivery and e-POD.\n\nWith vehicle selection, load optimization, route planning, and real-time shipment visibility, the platform offers potential transport cost savings of up to 20–30%.\n\nBuilt on DENSO's 75+ years of manufacturing experience, Solwer can also be customized around your existing processes and ERP.\n\nWould you be open to a quick 15-minute discussion?`,
    };
  } else if (step === 1) {
    return {
      subject: `Re: ${safeComp}’s logistics costs`,
      body: `Hi ${firstName},\n\nDid you get a chance to go through my last email? If not, I'll keep it short.\n\nWe could help ${safeComp} reduce transportation costs.\n\nSolwer helps your team select the right vehicles, improve truck capacity utilization, and plan efficient delivery routes.\n\nSolwer gives you end-to-end visibility; this means fewer underutilized trucks, fewer trips, and better control over transportation costs.\n\nThe platform also supports both in-house fleets and third-party transporters.\n\nWould you be open to exploring how this could work for ${safeComp}?`,
    };
  } else if (step === 2) {
    return {
      subject: `Re: ${safeComp}’s logistics costs`,
      body: `Hi ${firstName},\n\nI understand you might be busy with your schedule. I'll keep it short.\n\nEven with SAP or another ERP in place, manufacturers can still have gaps in day-to-day warehouse and transport operations.\n\nSolwer can work alongside existing systems to help ${safeComp} digitize processes such as inventory movement, picking, dispatch, and delivery tracking.\n\nWe first understand your requirements and existing processes, then customize Solwer to fit your manufacturing and logistics operations.\n\nThis helps your team improve visibility without having to replace its ERP.\n\nWould a short conversation make sense?`,
    };
  } else {
    return {
      subject: `Re: ${safeComp}’s logistics costs`,
      body: `Hi ${firstName},\n\nFor manufacturers managing multiple locations, tracking deliveries and coordinating transporters can involve several teams and manual follow-ups.\n\nSolwer helps ${safeComp} manage these activities through a centralized platform.\n\nYour team can track vehicle movements, monitor consignments, receive safety alerts, and automate proof-of-delivery and invoice generation.\n\nAccording to DENSO's estimates, Solwer can potentially reduce urgent shipment costs by 5–25% through better planning and invoicing labour costs by 10–30% through automation.\n\nWould you be available for a quick 15-minute call to explore this for ${safeComp}?`,
    };
  }
}

async function request<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch(API + path, {
    method,
    ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.detail === "string" ? body.detail : `Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

function ComposerToolbar({
  onInsert,
  onAttachClick,
  uploading,
}: {
  onInsert: (text: string) => void;
  onAttachClick: () => void;
  uploading: boolean;
}) {
  return (
    <div className="composer-toolbar">
      <button type="button" className="toolbar-btn" onClick={() => onInsert("****")} title="Bold">
        <strong>B</strong>
      </button>
      <button type="button" className="toolbar-btn" onClick={() => onInsert("**")} title="Italic">
        <em>I</em>
      </button>
      <button type="button" className="toolbar-btn" onClick={() => onInsert("[Link](https://)")} title="Add Link">
        🔗 Link
      </button>
      <button type="button" className="toolbar-btn" onClick={() => onInsert("\n• ")} title="Bullet List">
        • List
      </button>
      <span className="toolbar-divider" />
      <button type="button" className="toolbar-btn" onClick={() => onInsert("{{company}}")} title="Insert Company Variable">
        {"{company}"}
      </button>
      <button type="button" className="toolbar-btn" onClick={() => onInsert("{{First Name}}")} title="Insert Contact Variable">
        {"{First Name}"}
      </button>
      <span className="toolbar-divider" />
      <button
        type="button"
        className="toolbar-btn"
        disabled={uploading}
        onClick={onAttachClick}
        style={{ color: "#0284c7" }}
        title="Attach File (PDF, DOCX, Deck)"
      >
        <UiIcon name="link" size={14} /> {uploading ? "Uploading..." : "Attach File"}
      </button>
    </div>
  );
}

function AttachmentList({
  attachments,
  onDelete,
  editable,
}: {
  attachments: Attachment[];
  onDelete: (id: string) => void;
  editable: boolean;
}) {
  if (attachments.length === 0) return null;
  return (
    <div className="attachment-area">
      <span style={{ fontSize: "12px", color: "#64748b", fontWeight: 600 }}>Attachments ({attachments.length}):</span>
      {attachments.map(att => (
        <span key={att.id} className="attachment-pill">
          <span>📄 {att.filename}</span>
          <span style={{ color: "#94a3b8", fontSize: "11px" }}>({Math.round(att.size_bytes / 1024)} KB)</span>
          {editable && (
            <button
              type="button"
              className="attachment-pill-remove"
              onClick={() => onDelete(att.id)}
              title="Remove attachment"
            >
              ×
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

function MasterDraftEditor({
  message,
  companyName,
  contactName,
  busy,
  act,
  onSendSuccess,
}: {
  message: Message;
  companyName?: string;
  contactName?: string | null;
  busy: boolean;
  act: (action: () => Promise<unknown>) => void;
  onSendSuccess: () => void;
}) {
  const fallback = getSolwerDefaultCopy(0, companyName, contactName || "there");
  const [subject, setSubject] = useState(message.subject || fallback.subject);
  const [body, setBody] = useState(message.body || fallback.body);
  const [link, setLink] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSubject(message.subject || fallback.subject);
    setBody(message.body || fallback.body);
  }, [message.subject, message.body, fallback.subject, fallback.body]);

  useEffect(() => {
    request<Attachment[]>(`/messages/${message.id}/attachments`)
      .then(setAttachments)
      .catch(() => {});
  }, [message.id]);

  const editable = ["draft", "approved", "failed", "rejected"].includes(message.status);
  const isDirty = subject !== message.subject || body !== message.body;

  async function handleFileUpload(file: File) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${API}/messages/${message.id}/attachments`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.detail || `Upload failed (${res.status})`);
      }
      const uploaded = (await res.json()) as Attachment;
      setAttachments(prev => [...prev, uploaded]);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to upload file.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function deleteAttachment(id: string) {
    try {
      const res = await fetch(`${API}/messages/${message.id}/attachments/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Delete failed");
      setAttachments(prev => prev.filter(a => a.id !== id));
    } catch {
      alert("Could not remove attachment.");
    }
  }

  return (
    <div className="master-draft-card">
      <div className="master-draft-header">
        <div className="master-draft-badge">
          <UiIcon name="spark" size={16} /> MASTER INITIAL OUTREACH (STEP 0)
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <span
            className={`status-pill ${
              message.status === "sent"
                ? "positive"
                : message.status === "approved"
                ? "positive"
                : message.status === "draft"
                ? "neutral"
                : "attention"
            }`}
          >
            {message.status.toUpperCase()}
          </span>
          {message.sent_at && (
            <span className="status-pill positive">
              ✓ Sent: {new Date(message.sent_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
        </div>
      </div>

      {message.last_error && <p className="error">{message.last_error}</p>}

      <label>
        Email Subject
        <input
          value={subject}
          disabled={!editable}
          onChange={event => setSubject(event.target.value)}
          placeholder="Cold outreach subject line..."
        />
      </label>

      <label style={{ marginTop: "12px" }}>
        Email Body
        {editable && (
          <ComposerToolbar
            uploading={uploading}
            onAttachClick={() => fileInputRef.current?.click()}
            onInsert={tag => setBody(prev => prev + tag)}
          />
        )}
        <input
          type="file"
          ref={fileInputRef}
          style={{ display: "none" }}
          onChange={e => {
            const f = e.target.files?.[0];
            if (f) handleFileUpload(f);
          }}
        />
        <textarea
          className={editable ? "composer-textarea" : ""}
          value={body}
          disabled={!editable}
          rows={9}
          onChange={event => setBody(event.target.value)}
          placeholder="Personalized initial outreach email..."
        />
      </label>

      <AttachmentList attachments={attachments} onDelete={deleteAttachment} editable={editable} />

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
          marginTop: "14px",
        }}
      >
        <p style={{ margin: 0, fontSize: "13px" }}>
          {!subject.trim() || !body.trim()
            ? "Subject and body required before approval."
            : isDirty
            ? "⚠️ Unsaved changes. Click 'Save draft' before approving."
            : message.status === "sent"
            ? "✓ Sent and accepted. Follow-up sequence is active."
            : message.status === "approved"
            ? "✓ Saved email is approved and ready to send."
            : "Review and approve this email to enable sending."}
        </p>

        <div className="actions" style={{ margin: 0 }}>
          {editable && isDirty && (
            <button
              className="secondary"
              disabled={busy || !subject.trim() || !body.trim()}
              onClick={() =>
                act(() =>
                  request(`/messages/${message.id}`, "PUT", { subject, body })
                )
              }
            >
              Save draft
            </button>
          )}

          {editable && message.status !== "approved" && !isDirty && (
            <button
              disabled={busy || !subject.trim() || !body.trim()}
              onClick={() =>
                act(() =>
                  request(`/messages/${message.id}/approve`, "POST", { subject, body })
                )
              }
            >
              <UiIcon name="check" size={16} /> Approve cold email
            </button>
          )}

          {message.status === "approved" && !isDirty && (
            <button
              className="btn-send"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await request(`/messages/${message.id}/send-now`, "POST");
                  onSendSuccess();
                })
              }
            >
              <UiIcon name="mail" size={16} /> Send email now
            </button>
          )}

          {editable && message.status !== "rejected" && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => act(() => request(`/messages/${message.id}/reject`, "POST"))}
            >
              Reject
            </button>
          )}
        </div>
      </div>

      {editable && (
        <details style={{ marginTop: "14px" }}>
          <summary>Add approved click-tracking link</summary>
          <label>
            HTTPS URL already present in saved draft
            <input value={link} onChange={event => setLink(event.target.value)} placeholder="https://..." />
          </label>
          <button
            className="secondary"
            disabled={busy || !link || isDirty}
            onClick={() =>
              act(async () => {
                await request(`/messages/${message.id}/tracking-links`, "POST", { destination: link });
                setLink("");
              })
            }
          >
            Add link & require reapproval
          </button>
        </details>
      )}

      {message.events.length > 0 && (
        <p style={{ fontSize: "12px", color: "#64748b", marginTop: "10px" }}>
          Delivery events: {message.events.map(event => event.event_type).join(" · ")}
        </p>
      )}
    </div>
  );
}

function FollowUpStepEditor({
  message,
  companyName,
  contactName,
  delayDays,
  busy,
  act,
}: {
  message: Message;
  companyName?: string;
  contactName?: string | null;
  delayDays?: number;
  busy: boolean;
  act: (action: () => Promise<unknown>) => void;
}) {
  const fallback = getSolwerDefaultCopy(message.step_number, companyName, contactName || "there");
  const [subject, setSubject] = useState(message.subject || fallback.subject);
  const [body, setBody] = useState(message.body || fallback.body);
  const [open, setOpen] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSubject(message.subject || fallback.subject);
    setBody(message.body || fallback.body);
  }, [message.subject, message.body, fallback.subject, fallback.body]);

  useEffect(() => {
    if (open) {
      request<Attachment[]>(`/messages/${message.id}/attachments`)
        .then(setAttachments)
        .catch(() => {});
    }
  }, [message.id, open]);

  const editable = ["draft", "approved", "failed", "rejected"].includes(message.status);
  const isDirty = subject !== message.subject || body !== message.body;

  async function handleFileUpload(file: File) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${API}/messages/${message.id}/attachments`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.detail || `Upload failed (${res.status})`);
      }
      const uploaded = (await res.json()) as Attachment;
      setAttachments(prev => [...prev, uploaded]);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to upload file.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function deleteAttachment(id: string) {
    try {
      const res = await fetch(`${API}/messages/${message.id}/attachments/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Delete failed");
      setAttachments(prev => prev.filter(a => a.id !== id));
    } catch {
      alert("Could not remove attachment.");
    }
  }

  return (
    <div className="sequence-step-card">
      <div className="sequence-step-indicator" />
      <div className="sequence-step-header">
        <div className="sequence-step-title">
          <span>Follow-up #{message.step_number}</span>
          {delayDays !== undefined && <span className="delay-tag">+{delayDays} days after previous</span>}
          <span
            className={`status-pill ${
              message.status === "sent"
                ? "positive"
                : message.status === "approved"
                ? "positive"
                : message.status === "draft"
                ? "neutral"
                : "attention"
            }`}
          >
            {message.status.toUpperCase()}
          </span>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          {message.due_at && (
            <small style={{ color: "#64748b" }}>Due: {new Date(message.due_at).toLocaleDateString()}</small>
          )}
          {message.sent_at && (
            <small style={{ color: "#059669", fontWeight: 600 }}>Sent: {new Date(message.sent_at).toLocaleDateString()}</small>
          )}
          <button
            type="button"
            className="secondary icon-button"
            onClick={() => setOpen(!open)}
            aria-label="Toggle editor"
          >
            <UiIcon name={open ? "arrow" : "spark"} size={14} />
          </button>
        </div>
      </div>

      {message.last_error && <p className="error">{message.last_error}</p>}

      {!open ? (
        <div
          onClick={() => setOpen(true)}
          style={{
            cursor: "pointer",
            background: "#f8fafc",
            padding: "10px 14px",
            borderRadius: "8px",
            border: "1px solid #e2e8f0",
          }}
        >
          <strong style={{ fontSize: "14px", color: "#1e293b", display: "block" }}>
            {subject || "(No subject drafted yet)"}
          </strong>
          <p
            style={{
              margin: "4px 0 0",
              fontSize: "13px",
              color: "#64748b",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {body || "Click to expand and edit this follow-up draft..."}
          </p>
        </div>
      ) : (
        <div>
          <label>
            Follow-up Subject
            <input value={subject} disabled={!editable} onChange={event => setSubject(event.target.value)} />
          </label>
          <label style={{ marginTop: "12px" }}>
            Follow-up Body
            {editable && (
              <ComposerToolbar
                uploading={uploading}
                onAttachClick={() => fileInputRef.current?.click()}
                onInsert={tag => setBody(prev => prev + tag)}
              />
            )}
            <input
              type="file"
              ref={fileInputRef}
              style={{ display: "none" }}
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) handleFileUpload(f);
              }}
            />
            <textarea
              className={editable ? "composer-textarea" : ""}
              value={body}
              disabled={!editable}
              rows={6}
              onChange={event => setBody(event.target.value)}
            />
          </label>

          <AttachmentList attachments={attachments} onDelete={deleteAttachment} editable={editable} />

          {editable && (
            <div className="actions">
              <button
                className="secondary"
                disabled={busy || !subject.trim() || !body.trim() || !isDirty}
                onClick={() =>
                  act(() =>
                    request(`/messages/${message.id}`, "PUT", { subject, body })
                  )
                }
              >
                Save draft
              </button>
              <button
                disabled={busy || message.status === "approved" || isDirty || !subject.trim() || !body.trim()}
                onClick={() =>
                  act(() =>
                    request(`/messages/${message.id}/approve`, "POST", { subject, body })
                  )
                }
              >
                Approve follow-up
              </button>
              {message.status === "approved" && (
                <button
                  className="btn-send"
                  disabled={busy}
                  onClick={() => act(() => request(`/messages/${message.id}/send-now`, "POST"))}
                >
                  Send follow-up now
                </button>
              )}
              <button
                className="secondary"
                disabled={busy || message.status === "rejected"}
                onClick={() => act(() => request(`/messages/${message.id}/reject`, "POST"))}
              >
                Reject
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function InboundMailAnalyticsCard({
  analytics,
  mailbox,
  syncing,
  onSync,
  busy,
  act,
}: {
  analytics: MailboxAnalytics | null;
  mailbox: Mailbox | null;
  syncing: boolean;
  onSync: () => void;
  busy: boolean;
  act: (action: () => Promise<unknown>) => void;
}) {
  const [filter, setFilter] = useState("all");
  const [expandedReplyId, setExpandedReplyId] = useState<string | null>(null);

  const replies = analytics?.recent_received || [];
  const filtered = filter === "all" ? replies : replies.filter(r => r.classification === filter);

  const lastSyncStr = mailbox?.last_success_at
    ? new Date(mailbox.last_success_at).toLocaleString()
    : "Connected (polling every 60s)";

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "16px" }}>
        <div>
          <span style={{ fontSize: "13px", color: "#64748b" }}>
            <span style={{ display: "inline-block", width: "8px", height: "8px", borderRadius: "50%", background: "#16a34a", marginRight: "6px" }} />
            Connected Mailbox: <strong style={{ color: "var(--red)" }}>{analytics?.mailbox_address || "tharunjs012003@gmail.com"}</strong> · Last checked {lastSyncStr}
          </span>
        </div>

        <button className="secondary" disabled={syncing || busy} onClick={onSync} style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          <UiIcon name="spark" size={16} /> {syncing ? "Syncing Gmail..." : "Sync / Check Inbox Now"}
        </button>
      </div>

      {/* 3-Panel Lead Conversation Workspace */}
      <LeadConversationWorkspace onRefreshStats={onSync} />

      {/* Collapsible Raw Email Audit Trail */}
      <details style={{ marginTop: "24px", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "12px 16px", background: "#f8fafc" }}>
        <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: "13px", color: "#64748b" }}>
          View Raw Inbound Delivery Audit Logs ({replies.length} items recorded)
        </summary>

        {/* Filter pills */}
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", margin: "16px 0 8px" }}>
        <button
          type="button"
          className={`status-pill ${filter === "all" ? "positive" : "neutral"}`}
          style={{ cursor: "pointer", border: "none" }}
          onClick={() => setFilter("all")}
        >
          All Received ({replies.length})
        </button>
        <button
          type="button"
          className={`status-pill ${filter === "meeting_requested" ? "positive" : "neutral"}`}
          style={{ cursor: "pointer", border: "none" }}
          onClick={() => setFilter("meeting_requested")}
        >
          Meetings ({analytics?.classification_counts?.meeting_requested ?? 0})
        </button>
        <button
          type="button"
          className={`status-pill ${filter === "interested" ? "ai" : "neutral"}`}
          style={{ cursor: "pointer", border: "none" }}
          onClick={() => setFilter("interested")}
        >
          Interested ({analytics?.classification_counts?.interested ?? 0})
        </button>
        <button
          type="button"
          className={`status-pill ${filter === "not_interested" ? "attention" : "neutral"}`}
          style={{ cursor: "pointer", border: "none" }}
          onClick={() => setFilter("not_interested")}
        >
          Not Interested ({analytics?.classification_counts?.not_interested ?? 0})
        </button>
      </div>

      {/* Received Mail Table */}
      {filtered.length === 0 ? (
        <p style={{ color: "#64748b", margin: "20px 0" }}>No inbound emails matching this filter.</p>
      ) : (
        <table className="inbound-feed-table">
          <thead>
            <tr>
              <th>Sender / Company</th>
              <th>Subject / Thread</th>
              <th>Sentiment & Intent</th>
              <th>Date & Time</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(r => (
              <tr key={r.id}>
                <td>
                  <strong>{r.contact_name || r.company_name || r.sender || "Unknown Sender"}</strong>
                  <small style={{ display: "block", color: "#64748b" }}>{r.sender}</small>
                  {r.company_name && <small style={{ display: "block", color: "var(--red)", fontWeight: 600 }}>{r.company_name}</small>}
                </td>
                <td>
                  <strong style={{ fontSize: "14px", color: "#1e293b" }}>{r.subject || "(No subject)"}</strong>
                  {r.original_subject && (
                    <small style={{ display: "block", color: "#64748b" }}>In reply to: {r.original_subject}</small>
                  )}
                  <p style={{ margin: "4px 0 0", color: "#475569", fontSize: "13px" }}>
                    {expandedReplyId === r.id ? r.body : r.body_snippet}
                  </p>
                  {r.body.length > 250 && (
                    <button
                      type="button"
                      className="secondary"
                      style={{ padding: "2px 6px", fontSize: "11px", marginTop: "4px" }}
                      onClick={() => setExpandedReplyId(expandedReplyId === r.id ? null : r.id)}
                    >
                      {expandedReplyId === r.id ? "Show less" : "Show full email"}
                    </button>
                  )}
                </td>
                <td>
                  <span
                    className={`status-pill ${
                      r.classification === "meeting_requested"
                        ? "positive"
                        : r.classification === "interested"
                        ? "ai"
                        : r.classification === "not_interested"
                        ? "attention"
                        : "neutral"
                    }`}
                  >
                    {r.classification.replace("_", " ").toUpperCase()}
                  </span>
                </td>
                <td>
                  <small style={{ color: "#64748b" }}>
                    {new Date(r.received_at).toLocaleDateString()}{" "}
                    {new Date(r.received_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </small>
                </td>
                <td>
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    <button
                      className="secondary"
                      style={{ padding: "4px 8px", fontSize: "12px" }}
                      disabled={busy}
                      onClick={() => act(() => request(`/replies/${r.id}/classify`, "POST"))}
                    >
                      Classify AI
                    </button>
                    {r.classification === "meeting_requested" && (
                      <Link className="button-link" href="/meetings" style={{ padding: "4px 8px", fontSize: "12px" }}>
                        View Meeting
                      </Link>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      </details>
    </div>
  );
}

function ReplyCard({ reply, busy, act }: { reply: Reply; busy: boolean; act: (action: () => Promise<unknown>) => void }) {
  const [subject, setSubject] = useState(`Re: ${reply.subject || ""}`);
  const [body, setBody] = useState("");
  return (
    <div className="detail" style={{ borderLeft: "4px solid #6366f1" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
        <p style={{ margin: 0 }}>
          <strong>{reply.sender || "Unknown sender"}</strong>
        </p>
        <span
          className={`status-pill ${
            reply.classification === "meeting_requested" ? "positive" : reply.classification === "interested" ? "ai" : "neutral"
          }`}
        >
          {reply.classification ? reply.classification.replace("_", " ").toUpperCase() : "UNCLASSIFIED"}
        </span>
      </div>
      <p style={{ fontWeight: 600, margin: "4px 0" }}>{reply.subject}</p>
      <pre>{reply.body}</pre>
      <div className="actions">
        <button className="secondary" disabled={busy} onClick={() => act(() => request(`/replies/${reply.id}/classify`, "POST"))}>
          <UiIcon name="spark" size={14} /> Classify with Bedrock
        </button>
      </div>
      <details>
        <summary>Draft response to prospect</summary>
        <label>
          Subject
          <input value={subject} onChange={event => setSubject(event.target.value)} />
        </label>
        <label>
          Body
          <textarea value={body} onChange={event => setBody(event.target.value)} />
        </label>
        <div className="actions">
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              act(async () => {
                const suggestion = await request<{ subject: string; body: string }>(
                  `/replies/${reply.id}/suggest-response`,
                  "POST"
                );
                setSubject(suggestion.subject);
                setBody(suggestion.body);
              })
            }
          >
            Suggest with Bedrock
          </button>
          <button
            disabled={busy || !subject.trim() || !body.trim()}
            onClick={() =>
              act(async () => {
                await request(`/replies/${reply.id}/draft-response`, "POST", { subject, body });
                setBody("");
              })
            }
          >
            Create response draft
          </button>
        </div>
      </details>
    </div>
  );
}

export default function OutreachWorkspace({
  leadId: fixedLeadId,
  contactVersion = "",
  onActivity,
}: {
  leadId?: string;
  contactVersion?: string;
  onActivity?: () => void;
}) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [mailbox, setMailbox] = useState<Mailbox | null>(null);
  const [mailboxAnalytics, setMailboxAnalytics] = useState<MailboxAnalytics | null>(null);
  const [syncingInbox, setSyncingInbox] = useState(false);
  const [capacity, setCapacity] = useState<MailCapacity | null>(null);
  const [bedrock, setBedrock] = useState<BedrockStatus | null>(null);
  const [profiles, setProfiles] = useState<InferenceProfile[]>([]);
  const [nextProfileToken, setNextProfileToken] = useState<string | null>(null);
  const [profileId, setProfileId] = useState("");
  const [profileError, setProfileError] = useState("");
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [unmatched, setUnmatched] = useState<Reply[]>([]);
  const [tasks, setTasks] = useState<SalesTask[]>([]);
  const [name, setName] = useState("");
  const [mode, setMode] = useState("manual");
  const [delays, setDelays] = useState("3,4,5");
  const [context, setContext] = useState(DEFAULT_SOLWER_CONTEXT);
  const [researchCompany, setResearchCompany] = useState("");
  const [researchFacts, setResearchFacts] = useState<Record<string, string[]>>({});
  const [suppression, setSuppression] = useState("");
  const [bounceRecipient, setBounceRecipient] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  // Simulation state
  const [simBody, setSimBody] = useState(
    "Hi, thank you for reaching out. We would be interested in learning more about Solwer TWMS. Can we schedule a meeting next week?"
  );
  const [simType, setSimType] = useState("meeting_requested");
  const [openSections, setOpenSections] = useState<{
    bulk: boolean;
    conversations: boolean;
    templates: boolean;
    tasks: boolean;
  }>({
    bulk: true,
    conversations: true,
    templates: true,
    tasks: true,
  });

  const toggleSection = (key: "bulk" | "conversations" | "templates" | "tasks") => {
    setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const refresh = useCallback(async () => {
    const [
      campaignData,
      leadData,
      mailboxData,
      capacityData,
      unmatchedData,
      taskData,
      analyticsData,
      bedrockData,
      mailboxAnalyticsData,
    ] = await Promise.all([
      request<Campaign[]>("/campaigns"),
      request<Lead[]>("/leads"),
      request<Mailbox>("/mailbox/status"),
      request<MailCapacity>("/mailbox/capacity"),
      request<Reply[]>("/replies/unmatched"),
      request<SalesTask[]>("/sales-tasks"),
      selected ? request<Analytics>(`/campaigns/${selected}/analytics`) : Promise.resolve(null),
      request<BedrockStatus>("/integrations/bedrock/status"),
      request<MailboxAnalytics>("/mailbox/analytics").catch(() => null),
    ]);
    setCampaigns(campaignData);
    setLeads(leadData);
    setMailbox(mailboxData);
    setCapacity(capacityData);
    setUnmatched(unmatchedData);
    setTasks(taskData);
    setAnalytics(analyticsData);
    setBedrock(bedrockData);
    if (mailboxAnalyticsData) setMailboxAnalytics(mailboxAnalyticsData);
    if (selected) setDetail(await request<Detail>(`/campaigns/${selected}`));
  }, [selected]);

  useEffect(() => {
    refresh().catch(reason => setError(reason instanceof Error ? reason.message : "Could not load."));
    const timer = setInterval(
      () => refresh().catch(reason => setError(reason instanceof Error ? reason.message : "Could not refresh.")),
      15000
    );
    return () => clearInterval(timer);
  }, [refresh]);

  function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    void action()
      .then(() => refresh())
      .catch(reason => setError(reason instanceof Error ? reason.message : "Request failed."))
      .finally(() => setBusy(false));
  }

  async function syncInbox() {
    setSyncingInbox(true);
    setError("");
    try {
      const res = await request<{ success: boolean; message: string }>("/mailbox/sync", "POST");
      if (res.success) {
        setNotice("Inbox synchronized with Gmail! Inbound messages retrieved and analyzed.");
      } else {
        setError(res.message || "Inbox sync failed.");
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sync failed.");
    } finally {
      setSyncingInbox(false);
    }
  }

  async function loadProfiles(nextToken?: string) {
    setLoadingProfiles(true);
    setProfileError("");
    try {
      const result = await request<ProfilePage>(
        "/integrations/bedrock/profiles" + (nextToken ? `?next_token=${encodeURIComponent(nextToken)}` : "")
      );
      setProfiles(current =>
        Array.from(new Map([...(nextToken ? current : []), ...result.profiles].map(profile => [profile.arn, profile])).values())
      );
      setNextProfileToken(result.next_token);
      if (!nextToken) setProfileId("");
      if (!result.profiles.length && !nextToken)
        setProfileError("AWS returned no active inference profiles in this region.");
    } catch (reason) {
      setProfileError(reason instanceof Error ? reason.message : "Could not load AWS inference profiles.");
    } finally {
      setLoadingProfiles(false);
    }
  }

  const enrollments = detail?.enrollments.filter(item => !fixedLeadId || item.lead_id === fixedLeadId) ?? [];
  const messages = enrollments.flatMap(item => item.messages);
  const campaignLeadIds = Array.from(new Set(enrollments.map(item => item.lead_id)));
  const researchLeadId =
    fixedLeadId ||
    (campaignLeadIds.includes(researchCompany) ? researchCompany : campaignLeadIds.length === 1 ? campaignLeadIds[0] : "");

  if (fixedLeadId) {
    const fixedLead = leads.find(item => item.id === fixedLeadId);
    return (
      <div className="outreach-workspace">
        <DirectOutreachPanel
          leadId={fixedLeadId}
          companyName={fixedLead?.company_name || ""}
          contactVersion={contactVersion}
          onActivity={onActivity}
        />
      </div>
    );
  }

  const openTasks = tasks.filter(task => task.status === "open");

  return (
    <div className="outreach-workspace">
      <header style={{ alignItems: "center", flexWrap: "wrap", gap: 16 }}>
        <div>
          <p className="eyebrow">SOLWER GTM / OUTREACH</p>
          <h1>Outreach &amp; Follow-Up Hub</h1>
          <p>
            Send personalized bulk outreach, click any conversation to inspect sent mails and replies, and edit your 4-step product templates.
          </p>
        </div>
        <div className="actions" style={{ margin: 0 }}>
          <button
            type="button"
            className="secondary"
            disabled={syncingInbox || busy}
            onClick={syncInbox}
          >
            <UiIcon name="refresh" size={15} /> {syncingInbox ? "Syncing Inbox..." : "Sync Inbox Now"}
          </button>
          <Link className="button-link secondary" href="/">
            <UiIcon name="companies" size={16} /> Company workspace
          </Link>
        </div>
      </header>

      {error && (
        <div role="alert" className="alert" style={{ background: "#fef2f2", color: "#991b1b", borderColor: "#fecaca" }}>
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="notice">
          <UiIcon name="check" size={18} />
          {notice}
        </div>
      )}

      {/* Summary KPI Row */}
      <div className="stats overview-stats-grid" style={{ marginTop: 18 }}>
        <div>
          <strong>{mailboxAnalytics?.total_sent ?? messages.filter(m => m.status === "sent").length}</strong>
          <span>Outreach sent</span>
        </div>
        <div>
          <strong>{mailboxAnalytics?.total_matched_replies ?? mailboxAnalytics?.total_received ?? 0}</strong>
          <span>Sales replies caught</span>
        </div>
        <div>
          <strong>{mailboxAnalytics?.reply_rate_percent ?? 0}%</strong>
          <span>Reply rate</span>
        </div>
        <div>
          <strong>
            {(mailboxAnalytics?.classification_counts?.meeting_requested ?? 0) +
              (mailboxAnalytics?.classification_counts?.demo_requested ?? 0)}
          </strong>
          <span>Meetings &amp; demos</span>
        </div>
      </div>

      {/* Section 1: Bulk Outreach */}
      <section>
        <div className="section-title" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="status-pill ai">1 · BULK OUTREACH</span>
            <h2 style={{ margin: 0, fontSize: 20 }}>Bulk Mail &amp; Contact Selection</h2>
          </div>
        </div>
        <OutreachBulkSection onSentSuccess={() => void refresh()} />
      </section>

      {/* Section 2: Sent Mails & Prospect Replies (Accordion — click any row to open/close) */}
      <section>
        <div className="section-title" style={{ marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="status-pill positive">2 · SENT MAILS &amp; REPLIES</span>
            <h2 style={{ margin: 0, fontSize: 20 }}>Conversations &amp; Reply Inspector</h2>
            <span style={{ fontSize: 13, color: "#64748b" }}>
              Click any outreach email to expand its sent mail, prospect reply, and quick reply box
            </span>
          </div>
        </div>
        <InboundMailAnalyticsCard
          analytics={mailboxAnalytics}
          mailbox={mailbox}
          syncing={syncingInbox}
          onSync={syncInbox}
          busy={busy}
          act={act}
        />
      </section>

      {/* Section 3: Product Email Templates (4-Step Sequence per Product) */}
      <section>
        <div className="section-title" style={{ marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="status-pill neutral">3 · TEMPLATES</span>
            <h2 style={{ margin: 0, fontSize: 20 }}>Product Sequence Templates (4 Steps)</h2>
            <span style={{ fontSize: 13, color: "#64748b" }}>
              Main Mail + 3 Follow-ups (1, 3, 5 days) per product
            </span>
          </div>
        </div>
        <OutreachTemplatesPanel />
      </section>

      {/* Section 4: Open Sales Tasks (shown when tasks exist) */}
      {openTasks.length > 0 && (
        <section>
          <button
            type="button"
            onClick={() => toggleSection("tasks")}
            aria-expanded={openSections.tasks}
            style={{
              width: "100%",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              background: "transparent",
              border: "none",
              padding: 0,
              color: "#0f172a",
              boxShadow: "none",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span className="status-pill attention">4 · ACTION ITEMS</span>
              <h2 style={{ margin: 0, fontSize: 20 }}>Sales Tasks &amp; Meeting Coordination ({openTasks.length})</h2>
            </div>
            <span style={{ fontSize: 13, fontWeight: 600, color: "#64748b" }}>
              {openSections.tasks ? "▲ Collapse" : "▼ Open section"}
            </span>
          </button>

          {openSections.tasks && (
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--border)" }}>
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
                <Link className="button-link secondary" href="/meetings">
                  <UiIcon name="calendar" size={16} /> Calendar Availability
                </Link>
              </div>
              {openTasks.map(task => (
                <div className="candidate" key={task.id}>
                  <div>
                    <strong style={{ fontSize: "15px", color: "#0f172a" }}>{task.title}</strong>
                    <small style={{ color: "#64748b", display: "block" }}>Action required: Schedule discovery meeting</small>
                  </div>
                  <button disabled={busy} onClick={() => act(() => request(`/sales-tasks/${task.id}/complete`, "POST"))}>
                    Mark completed
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
