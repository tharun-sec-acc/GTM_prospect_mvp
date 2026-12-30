"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import DirectOutreachPanel from "../../../components/direct-outreach-panel";
import IntelligenceWorkspace from "../../../components/intelligence-workspace";
import UnifiedMeetingsView from "../../../components/unified-meetings-view";
import UiIcon from "../../../components/ui-icon";
import { fetchOpportunities, type OpportunitySignalItem } from "../../../lib/market-intelligence";

const API = "http://localhost:8000";
type Contact = {
  id: string; name: string | null; title: string | null; email: string | null;
  source: string; verification_status: string; is_key_decision_maker: boolean;
};
type Email = {
  id: string; campaign_name: string | null; recipient: string; step_number: number;
  subject: string; body: string; status: string; due_at: string | null; sent_at: string | null;
  attachments?: { id: string; filename: string; size_bytes: number }[];
  events: { type: string; occurred_at: string; detail: string | null }[];
};
type Reply = {
  id: string; recipient: string | null; subject: string | null; body: string;
  classification: string | null; received_at: string;
};
type Activity = { type: string; occurred_at: string; summary: string; details: Record<string, unknown> };

type CompanyDomainItem = {
  id: string;
  domain: string;
  normalized_domain: string;
  relationship_type: string;
  associated_brand_or_unit: string | null;
  verification_status: string;
  confidence_score: number;
  discovery_source: string;
  supporting_evidence: Record<string, unknown>;
  research_status: string;
  last_researched_at: string | null;
  research_job_id: string | null;
  is_primary: boolean;
  is_excluded: boolean;
};

type Profile = {
  lead: {
    id: string; company_name: string; domain: string | null; industry: string | null;
    location: string | null; designation: string | null; revenue: string | null;
    email: string | null; phone: string | null; remarks: string | null;
    key_person_info: string | null; extra: Record<string, string>;
    domain_discovery_status?: string | null;
    domain_confidence_score?: number | null;
    domain_source?: string | null;
    domain_discovered_at?: string | null;
    research_status?: string | null;
    research_job_id?: string | null;
    last_researched_at?: string | null;
    research_error?: string | null;
  };
  domains?: CompanyDomainItem[];
  overview: { contact_count: number; email_count: number; reply_count: number; meeting_count: number; lifecycle_stage: string | null; owner: string | null };
  contacts: Contact[];
  email_history: Email[];
  replies: Reply[];
  meetings: { implemented: boolean; items: unknown[] };
  company_research: { implemented: boolean; items: unknown[] };
  commercial_lifecycle: { implemented: boolean; items: unknown[] };
  timeline: Activity[];
  timeline_limit: number;
};

async function loadProfile(leadId: string): Promise<Profile> {
  const response = await fetch(`${API}/leads/${encodeURIComponent(leadId)}/profile?limit=200`, { cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.detail === "string" ? body.detail : `Request failed (${response.status}).`);
  }
  return response.json() as Promise<Profile>;
}

function date(value: string | null) {
  return value ? new Date(value).toLocaleString() : "—";
}

export default function LeadProfilePage() {
  const params = useParams<{ id: string }>();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactTitle, setContactTitle] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactError, setContactError] = useState("");
  const [savingContact, setSavingContact] = useState(false);
  const [domainInput, setDomainInput] = useState("");
  const [savingDomain, setSavingDomain] = useState(false);
  const [domainNotice, setDomainNotice] = useState("");
  const [marketSignals, setMarketSignals] = useState<OpportunitySignalItem[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [showAddDomain, setShowAddDomain] = useState(false);
  const [newDomainInput, setNewDomainInput] = useState("");
  const [newDomainRel, setNewDomainRel] = useState("primary_corporate");
  const [newDomainUnit, setNewDomainUnit] = useState("");
  const [makeNewPrimary, setMakeNewPrimary] = useState(false);
  const [addingDomain, setAddingDomain] = useState(false);
  const [actionNotice, setActionNotice] = useState("");
  const discoveryPollRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (discoveryPollRef.current !== null) window.clearInterval(discoveryPollRef.current);
  }, []);

  const reloadProfile = () => {
    loadProfile(params.id).then(setProfile).catch(() => {});
  };

  const handleTriggerDiscovery = async (force: boolean = true) => {
    setDiscovering(true);
    setActionNotice("");
    try {
      const res = await fetch(`${API}/leads/${encodeURIComponent(params.id)}/domains/discover?force_refresh=${force}`, {
        method: "POST"
      });
      if (res.ok) {
        setActionNotice("Autonomous discovery running across official sources...");
        if (discoveryPollRef.current !== null) window.clearInterval(discoveryPollRef.current);
        setTimeout(reloadProfile, 1200);
        // Discovery runs as a background job; refresh the ecosystem table until it lands.
        let remaining = 24;
        discoveryPollRef.current = window.setInterval(() => {
          remaining -= 1;
          reloadProfile();
          if (remaining <= 0 && discoveryPollRef.current !== null) {
            window.clearInterval(discoveryPollRef.current);
            discoveryPollRef.current = null;
          }
        }, 5000);
      }
    } catch {
      alert("Failed to initiate domain discovery.");
    } finally {
      setDiscovering(false);
    }
  };

  const handleConfirmDomain = async (domainToConfirm: string) => {
    try {
      const res = await fetch(`${API}/leads/${encodeURIComponent(params.id)}/domain`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: domainToConfirm })
      });
      if (res.ok) {
        setActionNotice(`Verified ${domainToConfirm} as official company website.`);
        reloadProfile();
      }
    } catch {
      alert("Failed to confirm domain.");
    }
  };

  const handleSetPrimaryDomain = async (domainId: string) => {
    try {
      await fetch(`${API}/leads/${encodeURIComponent(params.id)}/domains/${domainId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_primary: true })
      });
      reloadProfile();
    } catch {
      alert("Failed to set primary domain.");
    }
  };

  const handleToggleExclude = async (domainId: string, currentExcluded: boolean) => {
    try {
      await fetch(`${API}/leads/${encodeURIComponent(params.id)}/domains/${domainId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_excluded: !currentExcluded })
      });
      reloadProfile();
    } catch {
      alert("Failed to update domain exclusion.");
    }
  };

  const handleDeleteDomain = async (domainId: string) => {
    if (!confirm("Are you sure you want to remove this domain record?")) return;
    try {
      await fetch(`${API}/leads/${encodeURIComponent(params.id)}/domains/${domainId}`, {
        method: "DELETE"
      });
      reloadProfile();
    } catch {
      alert("Failed to delete domain.");
    }
  };

  const handleResearchDomain = async (domainId: string) => {
    try {
      const res = await fetch(`${API}/leads/${encodeURIComponent(params.id)}/domains/${domainId}/research`, {
        method: "POST"
      });
      if (res.ok) {
        setActionNotice("Research job enqueued for domain.");
        reloadProfile();
      }
    } catch {
      alert("Failed to trigger research for this domain.");
    }
  };

  const handleAddManualDomain = async () => {
    if (!newDomainInput.trim()) return;
    setAddingDomain(true);
    setActionNotice("");
    try {
      const res = await fetch(`${API}/leads/${encodeURIComponent(params.id)}/domains`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: newDomainInput.trim(),
          relationship_type: newDomainRel,
          associated_brand_or_unit: newDomainUnit.trim() || undefined,
          is_primary: makeNewPrimary,
          auto_research: true
        })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.detail || "Could not add domain.");
      }
      setNewDomainInput("");
      setNewDomainUnit("");
      setShowAddDomain(false);
      setActionNotice("Domain added and verified successfully.");
      reloadProfile();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to add domain.");
    } finally {
      setAddingDomain(false);
    }
  };

  useEffect(() => {
    if (!params.id) return;
    fetchOpportunities("all", "all", "all", undefined, params.id)
      .then((res) => {
        if (res.length > 0) {
          setMarketSignals(res);
        } else if (profile?.lead?.company_name) {
          fetchOpportunities("all", "all", "all", profile.lead.company_name)
            .then(setMarketSignals)
            .catch(() => {});
        }
      })
      .catch(() => {});
  }, [params.id, profile?.lead?.company_name]);

  useEffect(() => {
    let mounted = true;
    loadProfile(params.id)
      .then(p => {
        if (mounted) {
          setProfile(p);
          if (p?.lead?.domain) setDomainInput(p.lead.domain);
        }
      })
      .catch(reason => {
        if (mounted) setError(reason instanceof Error ? reason.message : "Could not load lead profile.");
      });
    const interval = setInterval(() => {
      loadProfile(params.id).then(p => {
        if (mounted) {
          setProfile(p);
          if (!domainInput && p?.lead?.domain) setDomainInput(p.lead.domain);
        }
      }).catch(() => {});
    }, 5000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [params.id]);

  const handleSaveDomain = async () => {
    if (!domainInput.trim()) return;
    setSavingDomain(true);
    setDomainNotice("");
    try {
      const res = await fetch(`http://localhost:8000/leads/${encodeURIComponent(params.id)}/domain`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: domainInput.trim() }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.detail || "Could not save domain.");
      }
      setDomainNotice("Domain saved successfully!");
      reloadProfile();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to save domain.");
    } finally {
      setSavingDomain(false);
    }
  };

  if (error) return <main><div role="alert" className="alert">{error}</div><a href="/">← Lead workspace</a></main>;
  if (!profile) return <main><p>Loading company profile…</p></main>;
  const { lead, overview } = profile;
  return <main>
    <header><div><p className="eyebrow">SOLWER GTM / LEAD 360</p><h1>{lead.company_name}</h1>
      <p>{lead.domain || "Domain not confirmed"} · Local pilot · no sign-in</p></div>
      <a href="/">← Lead workspace</a></header>
    <div className="actions">
      <a className="button-link" href="#research"><UiIcon name="spark" size={16} /> Research company</a>
      <a className="button-link secondary" href="#contacts"><UiIcon name="mail" size={16} /> Compose and send emails</a>
      <a className="button-link secondary" href="#contacts">Select people</a>
      <a className="button-link secondary" href={`/?lead=${encodeURIComponent(lead.id)}#companies`}><UiIcon name="search" size={16} /> Find people with Apollo</a>
      <button
        type="button"
        className="button-link secondary"
        onClick={async () => {
          try {
            const res = await fetch(`http://localhost:8000/zoho/sync/leads/${encodeURIComponent(lead.id)}`, { method: "POST" });
            const data = await res.json();
            if (res.ok) alert(`Synced to Zoho CRM! Account ID: ${data.zoho_account_id || "Updated"}`);
            else alert(data?.detail || "Sync to Zoho failed (check if Zoho CRM is connected).");
          } catch {
            alert("Error communicating with Zoho CRM sync endpoint.");
          }
        }}
        title="Sync this company & its contacts to Zoho CRM"
      >
        <UiIcon name="link" size={16} /> Sync to Zoho CRM
      </button>
      <a className="text-link" href="/zoho">Zoho CRM Settings <UiIcon name="arrow" size={15} /></a>
      <a className="text-link" href="/followups">Mailbox &amp; tracking <UiIcon name="arrow" size={15} /></a>
    </div>
    <div className="alert">This profile contains existing pilot data only. Empty or unimplemented sections are labeled; no CRM stage, meeting, research or commercial records are fabricated.</div>
    <div className="stats">
      <a href="#contacts" className="stat-card" title="Click to view & select contacts">
        <strong>{overview.contact_count}</strong>
        <span>Contacts</span>
        <small>Click to view &amp; select</small>
      </a>
      <a href="#emails" className="stat-card" title="Click to view email history">
        <strong>{overview.email_count}</strong>
        <span>Email records</span>
        <small>Click to view sent emails</small>
      </a>
      <a href="#replies-section" className="stat-card" title="Click to view inbound replies">
        <strong>{overview.reply_count}</strong>
        <span>Replies</span>
        <small>Click to view replies</small>
      </a>
      <a href="#meetings" className="stat-card" title="Click to view meetings">
        <strong>{overview.meeting_count}</strong>
        <span>Confirmed meetings</span>
        <small>Click to view meetings</small>
      </a>
    </div>
    <nav className="actions" aria-label="Lead profile sections">
      {[["overview", "Overview"], ["research", "Intelligence"], ["signals", "Market Signals"], ["contacts", "Contacts & Direct Outreach"],
        ["emails", "Email history"], ["meetings", "Meetings"], ["commercial", "Commercial"], ["timeline", "Timeline"]].map(([section, title]) =>
        <a key={section} href={`#${section}`}>{title}</a>)}
    </nav>
    <section id="overview"><h2>Overview</h2>
      {/* Autonomous Domain Discovery & Multi-Domain Ecosystem Card */}
      <div style={{ margin: "20px 0", padding: "20px", background: "#ffffff", borderRadius: "12px", border: "1px solid #e2e8f0", boxShadow: "0 1px 3px rgba(0,0,0,0.05)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px", marginBottom: "14px" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ fontSize: "18px" }}>🌐</span>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: "#0f172a" }}>
                Autonomous Company Domain Discovery &amp; Intelligence
              </h3>
            </div>
            <p style={{ margin: "4px 0 0 0", fontSize: "13px", color: "#64748b" }}>
              Automatically discovers, verifies, and crawls official websites and multi-domain ecosystems without manual search.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {/* Domain Discovery Status Badge */}
            {lead.domain_discovery_status === "discovering" ? (
              <span style={{ background: "#eff6ff", color: "#1d4ed8", border: "1px solid #bfdbfe", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#2563eb", display: "inline-block" }} />
                Discovering official website...
              </span>
            ) : lead.domain_discovery_status === "verified" || lead.domain ? (
              <span style={{ background: "#ecfdf5", color: "#047857", border: "1px solid #a7f3d0", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700 }}>
                ✓ Official Domain Verified
              </span>
            ) : lead.domain_discovery_status === "confirmation_required" ? (
              <span style={{ background: "#fffbeb", color: "#b45309", border: "1px solid #fde68a", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700 }}>
                ⚠️ Domain Confirmation Required
              </span>
            ) : lead.domain_discovery_status === "failed" ? (
              <span style={{ background: "#fef2f2", color: "#b91c1c", border: "1px solid #fecaca", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700 }}>
                ✕ Domain Discovery Failed
              </span>
            ) : (
              <span style={{ background: "#f1f5f9", color: "#475569", border: "1px solid #cbd5e1", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700 }}>
                Pending Discovery
              </span>
            )}

            {/* Research Status Badge */}
            {lead.research_status === "running" ? (
              <span style={{ background: "#eff6ff", color: "#1d4ed8", border: "1px solid #bfdbfe", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#2563eb", display: "inline-block" }} />
                Playwright Research in Progress
              </span>
            ) : lead.research_status === "completed" ? (
              <span style={{ background: "#ecfdf5", color: "#047857", border: "1px solid #a7f3d0", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700 }}>
                ✓ Intelligence Research Completed
              </span>
            ) : lead.research_status === "partial" ? (
              <span style={{ background: "#f8fafc", color: "#334155", border: "1px solid #cbd5e1", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700 }}>
                ℹ️ Research Partial
              </span>
            ) : lead.research_status === "queued" ? (
              <span style={{ background: "#fef3c7", color: "#92400e", border: "1px solid #fde68a", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700 }}>
                ⏳ Research Queued
              </span>
            ) : lead.research_status === "failed" ? (
              <span style={{ background: "#fef2f2", color: "#b91c1c", border: "1px solid #fecaca", padding: "4px 10px", borderRadius: "12px", fontSize: "12px", fontWeight: 700 }}>
                ✕ Research Incomplete
              </span>
            ) : null}
          </div>
        </div>

        {actionNotice && (
          <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#166534", padding: "8px 12px", borderRadius: "6px", fontSize: "13px", marginBottom: "12px", fontWeight: 500 }}>
            ✓ {actionNotice}
          </div>
        )}

        {/* Discovering State Card */}
        {lead.domain_discovery_status === "discovering" && (
          <div style={{ background: "#f8fafc", border: "1px dashed #3b82f6", borderRadius: "8px", padding: "16px", marginBottom: "16px" }}>
            <p style={{ margin: 0, fontSize: "14px", color: "#1e293b", fontWeight: 600 }}>
              Analyzing company identity across public registries, Wikidata, and corporate website heuristics...
            </p>
            <p style={{ margin: "4px 0 0 0", fontSize: "13px", color: "#64748b" }}>
              Evaluating domain ownership, SSL certificates, branding signals, and corporate copyright footers.
            </p>
          </div>
        )}

        {/* Confirmation Required Card */}
        {lead.domain_discovery_status === "confirmation_required" && lead.domain && (
          <div style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "8px", padding: "14px 16px", marginBottom: "16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
              <div>
                <p style={{ margin: 0, fontSize: "14px", color: "#92400e", fontWeight: 700 }}>
                  Potential Match Discovered: <a href={`https://${lead.domain}`} target="_blank" rel="noopener noreferrer" style={{ color: "#0284c7" }}>https://{lead.domain}</a>
                </p>
                <p style={{ margin: "4px 0 0 0", fontSize: "12px", color: "#78350f" }}>
                  Confidence: {Math.round((lead.domain_confidence_score || 0.5) * 100)}% · Please confirm this is the official corporate site for {lead.company_name}.
                </p>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  type="button"
                  style={{ padding: "6px 14px", fontSize: "13px", background: "#059669" }}
                  onClick={() => handleConfirmDomain(lead.domain!)}
                >
                  ✓ Confirm &amp; Research
                </button>
                <button
                  type="button"
                  className="secondary"
                  style={{ padding: "6px 14px", fontSize: "13px" }}
                  onClick={() => setShowAddDomain(true)}
                >
                  Override Domain
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Verified Official Domain Display */}
        {lead.domain && (
          <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "14px 16px", marginBottom: "16px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <span style={{ fontSize: "13px", fontWeight: 600, color: "#475569" }}>Official Website:</span>
                <a
                  href={`https://${lead.domain}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontSize: "16px", fontWeight: 700, color: "#0284c7", display: "inline-flex", alignItems: "center", gap: "4px" }}
                >
                  https://{lead.domain} <UiIcon name="arrow" size={14} />
                </a>
                {lead.domain_confidence_score !== undefined && lead.domain_confidence_score !== null && (
                  <span style={{ fontSize: "11px", background: "#ecfdf5", color: "#047857", border: "1px solid #a7f3d0", padding: "2px 8px", borderRadius: "10px", fontWeight: 700 }}>
                    {Math.round(lead.domain_confidence_score * 100)}% Confidence
                  </span>
                )}
                {lead.domain_source && (
                  <span style={{ fontSize: "12px", color: "#64748b" }}>
                    • Source: <strong>{lead.domain_source.replace(/_/g, " ")}</strong>
                  </span>
                )}
              </div>
              {lead.last_researched_at && (
                <span style={{ fontSize: "12px", color: "#64748b" }}>
                  Last Researched: <strong>{date(lead.last_researched_at)}</strong>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Discovery Failed Banner */}
        {lead.domain_discovery_status === "failed" && !lead.domain && (
          <div style={{ background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", padding: "14px 16px", marginBottom: "16px" }}>
            <p style={{ margin: 0, fontSize: "14px", color: "#991b1b", fontWeight: 600 }}>
              Automatic discovery could not identify an official website for {lead.company_name}.
            </p>
            <p style={{ margin: "4px 0 8px 0", fontSize: "12px", color: "#7f1d1d" }}>
              Public registries and search heuristics did not return a high-confidence match. You can manually enter the domain below.
            </p>
            <button
              type="button"
              className="secondary"
              style={{ padding: "6px 12px", fontSize: "13px" }}
              onClick={() => setShowAddDomain(true)}
            >
              Enter Official Domain Manually
            </button>
          </div>
        )}

        {/* Multi-Domain Ecosystem Table */}
        {profile.domains && profile.domains.length > 0 && (
          <div style={{ marginTop: "16px", marginBottom: "16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
              <span style={{ fontSize: "13px", fontWeight: 700, color: "#334155", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                Multi-Domain Company Ecosystem ({profile.domains.length})
              </span>
              <small style={{ color: "#64748b" }}>Corporate, Product, Subsidiary, and Brand Portals</small>
            </div>
            <div style={{ overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: "8px" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", textAlign: "left" }}>
                    <th style={{ padding: "8px 10px", color: "#475569", fontWeight: 600 }}>Domain</th>
                    <th style={{ padding: "8px 10px", color: "#475569", fontWeight: 600 }}>Relationship</th>
                    <th style={{ padding: "8px 10px", color: "#475569", fontWeight: 600 }}>Brand / Unit</th>
                    <th style={{ padding: "8px 10px", color: "#475569", fontWeight: 600 }}>Verification</th>
                    <th style={{ padding: "8px 10px", color: "#475569", fontWeight: 600 }}>Confidence</th>
                    <th style={{ padding: "8px 10px", color: "#475569", fontWeight: 600 }}>Research</th>
                    <th style={{ padding: "8px 10px", color: "#475569", fontWeight: 600, textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.domains.map(d => (
                    <tr key={d.id} style={{ borderBottom: "1px solid #f1f5f9", background: d.is_excluded ? "#f8fafc" : "#ffffff" }}>
                      <td style={{ padding: "8px 10px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <a href={`https://${d.domain}`} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600, color: d.is_excluded ? "#94a3b8" : "#0284c7" }}>
                            {d.domain}
                          </a>
                          {d.is_primary && (
                            <span style={{ background: "#dbeafe", color: "#1e40af", fontSize: "10px", padding: "1px 6px", borderRadius: "8px", fontWeight: 700 }}>
                              PRIMARY
                            </span>
                          )}
                          {d.is_excluded && (
                            <span style={{ background: "#fee2e2", color: "#991b1b", fontSize: "10px", padding: "1px 6px", borderRadius: "8px", fontWeight: 700 }}>
                              EXCLUDED
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        <span style={{ background: "#f1f5f9", color: "#334155", padding: "2px 8px", borderRadius: "6px", fontSize: "12px", fontWeight: 500, whiteSpace: "nowrap" }}>
                          {d.relationship_type.replace(/_/g, " ")}
                        </span>
                      </td>
                      <td style={{ padding: "8px 10px", color: "#64748b" }}>
                        {d.associated_brand_or_unit || "—"}
                      </td>
                      <td style={{ padding: "8px 10px", whiteSpace: "nowrap" }}>
                        <span style={{
                          color: d.verification_status === "verified" ? "#059669" : d.verification_status === "pending_review" ? "#d97706" : "#dc2626",
                          fontWeight: 600,
                          fontSize: "12px"
                        }}>
                          {d.verification_status === "verified" ? "✓ Verified" : d.verification_status === "pending_review" ? "Pending" : "Rejected"}
                        </span>
                      </td>
                      <td style={{ padding: "8px 10px", color: "#475569", whiteSpace: "nowrap" }}>
                        {Math.round(d.confidence_score * 100)}%
                      </td>
                      <td style={{ padding: "8px 10px", whiteSpace: "nowrap" }}>
                        <span style={{
                          fontSize: "11px",
                          padding: "2px 6px",
                          borderRadius: "4px",
                          fontWeight: 600,
                          background: d.research_status === "researched" ? "#dcfce7" : d.research_status === "queued" ? "#fef3c7" : "#f1f5f9",
                          color: d.research_status === "researched" ? "#15803d" : d.research_status === "queued" ? "#92400e" : "#64748b"
                        }}>
                          {d.research_status.toUpperCase()}
                        </span>
                      </td>
                      <td style={{ padding: "8px 10px", textAlign: "right" }}>
                        <div style={{ display: "inline-flex", gap: "4px", flexWrap: "wrap", justifyContent: "flex-end" }}>
                          {!d.is_primary && !d.is_excluded && (
                            <button
                              type="button"
                              className="secondary"
                              style={{ padding: "3px 8px", fontSize: "11px" }}
                              onClick={() => handleSetPrimaryDomain(d.id)}
                              title="Set as primary corporate domain"
                            >
                              Make Primary
                            </button>
                          )}
                          <button
                            type="button"
                            className="secondary"
                            style={{ padding: "3px 8px", fontSize: "11px" }}
                            onClick={() => handleResearchDomain(d.id)}
                            title="Run Playwright research on this specific domain"
                          >
                            Research
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            style={{ padding: "3px 8px", fontSize: "11px", color: d.is_excluded ? "#059669" : "#64748b" }}
                            onClick={() => handleToggleExclude(d.id, d.is_excluded)}
                            title={d.is_excluded ? "Include in research" : "Exclude from research"}
                          >
                            {d.is_excluded ? "Include" : "Exclude"}
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            style={{ padding: "3px 8px", fontSize: "11px", color: "#dc2626" }}
                            onClick={() => handleDeleteDomain(d.id)}
                            title="Delete this domain"
                          >
                            ✕
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Action Controls & Fallback Toolbar */}
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginTop: "12px" }}>
          <button
            type="button"
            className="secondary"
            disabled={discovering || lead.domain_discovery_status === "discovering"}
            onClick={() => handleTriggerDiscovery(true)}
            style={{ padding: "8px 14px", fontSize: "13px" }}
          >
            🔄 {discovering ? "Discovering..." : "Re-discover Domains"}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setShowAddDomain(!showAddDomain)}
            style={{ padding: "8px 14px", fontSize: "13px" }}
          >
            {showAddDomain ? "Close Form" : "➕ Add / Override Domain"}
          </button>
          <a
            href="#research"
            style={{
              padding: "8px 14px",
              fontSize: "13px",
              background: "#d20f32",
              color: "#ffffff",
              borderRadius: "6px",
              fontWeight: 600,
              textDecoration: "none",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px"
            }}
          >
            <UiIcon name="spark" size={14} /> View Company Intelligence Brief ↓
          </a>
        </div>

        {/* Manual Fallback / Add Domain Form */}
        {showAddDomain && (
          <div style={{ marginTop: "16px", padding: "16px", background: "#f8fafc", borderRadius: "8px", border: "1px solid #cbd5e1" }}>
            <h4 style={{ margin: "0 0 10px 0", fontSize: "14px", fontWeight: 700, color: "#0f172a" }}>
              Add Domain to Company Ecosystem (Manual Fallback)
            </h4>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "10px", marginBottom: "12px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#475569", marginBottom: "4px" }}>
                  Domain or Website URL *
                </label>
                <input
                  value={newDomainInput}
                  onChange={e => setNewDomainInput(e.target.value)}
                  placeholder="e.g. navi.com or tciexpress.in"
                  style={{ width: "100%", padding: "7px 32px 7px 10px", fontSize: "13px" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#475569", marginBottom: "4px" }}>
                  Relationship Type
                </label>
                <select
                  value={newDomainRel}
                  onChange={e => setNewDomainRel(e.target.value)}
                  style={{ width: "100%", padding: "7px 32px 7px 10px", fontSize: "13px" }}
                >
                  <option value="primary_corporate">Primary Corporate</option>
                  <option value="product">Product Portal</option>
                  <option value="subsidiary">Subsidiary Entity</option>
                  <option value="brand">Brand</option>
                  <option value="regional">Regional Division</option>
                  <option value="investor_relations">Investor Relations</option>
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#475569", marginBottom: "4px" }}>
                  Associated Brand / Business Unit
                </label>
                <input
                  value={newDomainUnit}
                  onChange={e => setNewDomainUnit(e.target.value)}
                  placeholder="e.g. Navi Motor Insurance"
                  style={{ width: "100%", padding: "7px 32px 7px 10px", fontSize: "13px" }}
                />
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "13px", color: "#334155", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={makeNewPrimary}
                  onChange={e => setMakeNewPrimary(e.target.checked)}
                />
                Set as Primary Corporate Website
              </label>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setShowAddDomain(false)}
                  style={{ padding: "6px 12px", fontSize: "13px" }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={addingDomain || !newDomainInput.trim()}
                  onClick={handleAddManualDomain}
                  style={{ padding: "6px 14px", fontSize: "13px" }}
                >
                  {addingDomain ? "Saving..." : "Save & Verify Domain"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <p><strong>Industry:</strong> {lead.industry || "Not recorded"} · <strong>Location:</strong> {lead.location || "Not recorded"}</p>
      <p><strong>Revenue:</strong> {lead.revenue || "Not recorded"} · <strong>Lead owner:</strong> {overview.owner || "Not implemented"}</p>
      <p><strong>Lifecycle stage:</strong> {overview.lifecycle_stage || "Not implemented"} · <strong>Domain:</strong> {lead.domain || "Not confirmed"}</p>
      <p><strong>Contact number:</strong> {lead.phone || "Not recorded"} · <strong>Remarks:</strong> {lead.remarks || "—"}</p>
      <p><strong>Key person information:</strong> {lead.key_person_info || "—"} · <strong>Designation:</strong> {lead.designation || "—"} director</p>
      {Object.keys(lead.extra || {}).length > 0 &&
        <details><summary>Additional imported data</summary><pre>{JSON.stringify(lead.extra, null, 2)}</pre></details>}
      {overview.meeting_count > 0 && (
        <div style={{ margin: "16px 0", padding: "16px 20px", background: "#f0fdf4", borderRadius: "10px", border: "1px solid #bbf7d0", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <span style={{ fontSize: 16 }}>📋</span>
              <strong style={{ fontSize: 14, color: "#166534" }}>Meeting Minutes (MoM) &amp; Intelligence Ready</strong>
              <span style={{ fontSize: 11, background: "#dcfce7", color: "#15803d", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>
                {overview.meeting_count} {overview.meeting_count === 1 ? "Meeting" : "Meetings"}
              </span>
            </div>
            <p style={{ margin: 0, fontSize: 13, color: "#14532d" }}>
              AI MoM, executive summary, customer requirements, pain points, and action items are automatically generated for {lead.company_name}.
            </p>
          </div>
          <a
            href="#meetings"
            style={{
              padding: "8px 16px",
              background: "#16a34a",
              color: "#ffffff",
              borderRadius: "6px",
              fontSize: "13px",
              fontWeight: 600,
              textDecoration: "none",
              whiteSpace: "nowrap",
            }}
          >
            View Meeting MoM ↓
          </a>
        </div>
      )}
      <p>Created date and next activity are not currently tracked as lifecycle fields.</p>
    </section>
    <section id="research" className="lead-intelligence-section">
      <IntelligenceWorkspace lead={{ id: lead.id, company_name: lead.company_name, domain: lead.domain }} />
    </section>
    <section id="contacts">
      <div id="outreach" />
      <h2>Contacts &amp; Direct Outreach</h2>
      <p style={{ color: "#64748b", marginTop: "-4px", marginBottom: "16px" }}>
        Select decision-makers below to send personalized 1-on-1 emails. Attach collaterals, review drafts, and send directly from your connected mailbox.
      </p>
      <DirectOutreachPanel
        leadId={lead.id}
        companyName={lead.company_name}
        contactVersion={profile.contacts.map(c => c.id).join(",")}
        onActivity={reloadProfile}
      />
    </section>
    <section id="emails"><h2>Email and follow-up history</h2>
      {profile.email_history.length ? profile.email_history.map(email => <details className="detail" key={email.id}>
        <summary style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
          <div>
            <strong>{email.subject || "Untitled email"}</strong> · To <span style={{ color: "#0284c7" }}>{email.recipient}</span>
          </div>
          <span className={`status-pill ${email.status === "sent" ? "positive" : "neutral"}`}>
            {email.status.toUpperCase()}
          </span>
        </summary>
        <p><strong>Recipient:</strong> {email.recipient} · <strong>Status:</strong> {email.status}</p>
        <p><strong>SMTP accepted:</strong> {date(email.sent_at)} {email.due_at ? `· Next scheduled: ${date(email.due_at)}` : ""}</p>
        {email.attachments && email.attachments.length > 0 && (
          <div style={{ margin: "10px 0", padding: "10px 14px", background: "#f8fafc", borderRadius: "6px", border: "1px solid #e2e8f0" }}>
            <span style={{ fontSize: "12px", fontWeight: 600, color: "#475569" }}>📎 Collateral attached ({email.attachments.length}):</span>
            <div style={{ display: "flex", gap: "8px", marginTop: "6px", flexWrap: "wrap" }}>
              {email.attachments.map(att => (
                <span key={att.id} style={{ display: "inline-flex", alignItems: "center", gap: "6px", background: "#ffffff", border: "1px solid #cbd5e1", borderRadius: "4px", padding: "4px 8px", fontSize: "12px", color: "#0f172a" }}>
                  📄 {att.filename} ({Math.round(att.size_bytes / 1024)} KB)
                </span>
              ))}
            </div>
          </div>
        )}
        <pre>{email.body}</pre>
        {email.events.map((event, index) => <p key={`${event.type}:${index}`}>{event.type} · {date(event.occurred_at)}
          {event.type === "open" || event.type === "click" ? " · approximate tracking signal" : ""}</p>)}
      </details>) : <p>No email history is recorded for this company.</p>}
      <h3 id="replies-section">Inbound Replies</h3>
      {profile.replies.length ? profile.replies.map(reply => <details className="detail" key={reply.id}>
        <summary>{reply.subject || "Customer reply"} · {reply.classification || "Unclassified"} · {date(reply.received_at)}</summary>
        <p>From: {reply.recipient || "Unknown"}</p><pre>{reply.body}</pre>
      </details>) : <p>No matched replies are recorded.</p>}
    </section>
    <section id="signals" style={{ padding: "16px 0" }}>
      <div style={{ background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "10px", padding: "20px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <span style={{ fontSize: 18 }}>📡</span>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#0f172a" }}>Autonomous Market Intelligence &amp; Opportunity Signals</h2>
            </div>
            <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
              Continuous Playwright web monitoring detects plant expansions, fleet acquisitions, tenders, and business developments for {profile.lead.company_name}.
            </p>
          </div>
          <a
            href={`/market-intelligence`}
            style={{
              padding: "8px 16px",
              background: "var(--red)",
              color: "#ffffff",
              borderRadius: "6px",
              fontSize: 13,
              fontWeight: 600,
              textDecoration: "none",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            Open Market Intelligence Radar <UiIcon name="arrow" size={14} />
          </a>
        </div>

        {marketSignals.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
            {marketSignals.map((sig) => (
              <div
                key={sig.id}
                style={{
                  background: sig.priority_level === "high" ? "#fffbfb" : "#f8fafc",
                  border: sig.priority_level === "high" ? "1.5px solid #fca5a5" : "1px solid #e2e8f0",
                  borderRadius: 8,
                  padding: "14px 16px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
                  <div>
                    <span style={{ fontSize: 11, fontWeight: 700, color: "var(--red)", textTransform: "uppercase" }}>
                      Matched Solwer Solution:
                    </span>
                    <strong style={{ fontSize: 15, color: "#0f172a", marginLeft: 6 }}>{sig.product_name}</strong>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span style={{ fontSize: 11, fontWeight: 700, background: sig.priority_level === "high" ? "#fee2e2" : "#fef3c7", color: sig.priority_level === "high" ? "var(--red)" : "#d97706", padding: "2px 8px", borderRadius: 6 }}>
                      {sig.priority_level.toUpperCase()}
                    </span>
                    <span style={{ fontSize: 12, fontWeight: 800, background: "#f0fdf4", color: "#166534", padding: "2px 8px", borderRadius: 6 }}>
                      Readiness: {sig.sales_readiness_score}/100
                    </span>
                  </div>
                </div>

                <div style={{ fontSize: 13, color: "#0f172a", fontWeight: 600, marginBottom: 4 }}>
                  📰 {sig.article_headline || sig.event_title}
                </div>

                <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 6, padding: "8px 12px", marginTop: 6 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#166534", textTransform: "uppercase" }}>
                    💡 Where Solwer Helps:
                  </div>
                  <div style={{ fontSize: 12, color: "#1e3a8a", marginTop: 2, fontWeight: 500 }}>
                    &quot;{sig.suggested_next_action}&quot;
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ padding: "14px 16px", background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0", marginTop: 12, fontSize: 13, color: "#64748b" }}>
            No active market signals recorded yet for {profile.lead.company_name}. Crawlers monitor 62 Indian websites to automatically detect upcoming announcements, tenders, and expansions.
          </div>
        )}
      </div>
    </section>
    <section id="meetings" style={{ padding: "16px 0" }}>
      <UnifiedMeetingsView
        leadId={profile.lead.id}
        title={`${profile.lead.company_name} — Meetings & Intelligence`}
        description={`Scheduled discussions, instant video meetings, recordings, transcripts, and AI analysis for ${profile.lead.company_name}.`}
      />
    </section>
    <section id="commercial"><h2>Proposals, contracts and customer lifecycle</h2>
      {profile.commercial_lifecycle.implemented ? <p>{profile.commercial_lifecycle.items.length} records.</p> :
        <p>Proposals, negotiations, contracts, approvals, handover, implementation and customer-success tracking are not implemented.</p>}
    </section>
    <section id="timeline"><h2>Activity timeline</h2>
      {profile.timeline.length ? profile.timeline.map((activity, index) => <div className="detail" key={`${activity.type}:${index}`}>
        <strong>{activity.summary}</strong>
        <p style={{ textTransform: "capitalize", fontSize: "13px", color: "#64748b", margin: "4px 0" }}>
          {activity.type.replace(/_/g, " ")} · {date(activity.occurred_at)}
        </p>
        {Object.keys(activity.details).length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "6px" }}>
            {Object.entries(activity.details).map(([k, v]) => (
              <span key={k} style={{ fontSize: "12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "6px", padding: "2px 8px", color: "#475569" }}>
                <strong style={{ color: "#334155" }}>{k.replace(/_/g, " ")}:</strong> {typeof v === "object" ? JSON.stringify(v) : String(v)}
              </span>
            ))}
          </div>
        )}
      </div>) : <p>No activity history is recorded.</p>}
      {profile.timeline.length >= profile.timeline_limit && <p>Showing the most recent {profile.timeline_limit} events.</p>}
    </section>
  </main>;
}
