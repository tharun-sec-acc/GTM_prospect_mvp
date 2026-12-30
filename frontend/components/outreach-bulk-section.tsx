"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import BulkOutreachModal, { type Recipient } from "./bulk-outreach-modal";
import UiIcon from "./ui-icon";

const API = "http://localhost:8000";

const BulkRecipientRow = memo(function BulkRecipientRow({
  r,
  isSelected,
  onToggle,
}: {
  r: Recipient;
  isSelected: boolean;
  onToggle: (id: string) => void;
}) {
  return (
    <tr
      onClick={() => !r.suppressed && onToggle(r.id)}
      style={{
        cursor: r.suppressed ? "not-allowed" : "pointer",
        background: isSelected ? "#fff1f2" : undefined,
        opacity: r.suppressed ? 0.6 : 1,
      }}
    >
      <td onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          disabled={r.suppressed}
          checked={isSelected}
          onChange={() => onToggle(r.id)}
          aria-label={`Select ${r.recipient_name}`}
        />
      </td>
      <td>
        <strong>{r.recipient_name || "Primary Contact"}</strong>
        {r.title && <small>{r.title}</small>}
      </td>
      <td style={{ maxWidth: 160, overflowWrap: "anywhere" }}>{r.company_name}</td>
      <td style={{ fontFamily: "monospace", fontSize: 12, maxWidth: 200, overflowWrap: "anywhere" }}>{r.email}</td>
      <td style={{ whiteSpace: "nowrap" }}>
        <span className={`status-pill ${r.source === "Saved Contact" ? "ai" : "neutral"}`}>
          {r.source === "Saved Contact" ? "Contact" : "Lead"}
        </span>
      </td>
      <td style={{ whiteSpace: "nowrap" }}>
        {r.suppressed ? (
          <span className="status-pill danger">Suppressed</span>
        ) : r.is_key_decision_maker ? (
          <span className="status-pill positive">Decision Maker</span>
        ) : (
          <span className="status-pill neutral">Ready</span>
        )}
      </td>
    </tr>
  );
});

export default function OutreachBulkSection({
  onSentSuccess,
}: {
  onSentSuccess?: () => void;
}) {
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "contact" | "lead">("all");
  const [page, setPage] = useState(1);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const PAGE_SIZE = 10;

  const loadRecipients = useCallback(() => {
    setLoading(true);
    setError("");
    fetch(`${API}/outreach/recipients`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Could not load contacts for bulk outreach.");
        const json = await res.json();
        setRecipients((json.recipients || []) as Recipient[]);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadRecipients();
  }, [loadRecipients]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const contactCount = useMemo(
    () => recipients.filter((r) => r.source === "Saved Contact").length,
    [recipients]
  );
  const leadCount = useMemo(
    () => recipients.filter((r) => r.source === "Company Lead").length,
    [recipients]
  );

  const filteredRecipients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recipients.filter((r) => {
      if (sourceFilter === "contact" && r.source !== "Saved Contact") return false;
      if (sourceFilter === "lead" && r.source !== "Company Lead") return false;
      if (!q) return true;
      return (
        r.company_name.toLowerCase().includes(q) ||
        r.recipient_name.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        (r.title || "").toLowerCase().includes(q)
      );
    });
  }, [recipients, search, sourceFilter]);

  const selectableFiltered = useMemo(
    () => filteredRecipients.filter((r) => !r.suppressed),
    [filteredRecipients]
  );

  const totalPages = Math.max(1, Math.ceil(filteredRecipients.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginatedRecipients = useMemo(
    () => filteredRecipients.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filteredRecipients, currentPage]
  );

  useEffect(() => {
    setPage(1);
  }, [search, sourceFilter]);

  const allVisibleSelected =
    selectableFiltered.length > 0 &&
    selectableFiltered.every((r) => selectedSet.has(r.id));

  const toggleSelectAllVisible = useCallback(() => {
    if (allVisibleSelected) {
      const visibleSet = new Set(selectableFiltered.map((r) => r.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        selectableFiltered.forEach((r) => next.add(r.id));
        return Array.from(next);
      });
    }
  }, [allVisibleSelected, selectableFiltered]);

  const toggleOne = useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
        <p style={{ margin: 0, color: "#64748b", fontSize: 14 }}>
          Select contacts or company leads below and launch a 1-on-1 personalized bulk email send with templates &amp; attachments.
        </p>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className="badge" style={{ background: "#f1f5f9", color: "#334155" }}>
            {selectedIds.length} selected
          </span>
          <button
            type="button"
            onClick={() => setShowBulkModal(true)}
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <UiIcon name="mail" size={15} />
            {selectedIds.length > 0
              ? `Compose & Send Bulk Email (${selectedIds.length})`
              : "Open Bulk Email Composer"}
          </button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 14 }}>
        <div className="report-search" style={{ flex: 1, minWidth: 240, margin: 0 }}>
          <UiIcon name="search" size={16} />
          <input
            type="search"
            aria-label="Search outreach contacts"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by contact name, email, company, or role..."
          />
        </div>
        <select
          aria-label="Filter outreach contact source"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as "all" | "contact" | "lead")}
          style={{ width: "auto", minWidth: 180, marginTop: 0 }}
        >
          <option value="all">All Sources ({recipients.length})</option>
          <option value="contact">Saved Contacts ({contactCount})</option>
          <option value="lead">Company Leads ({leadCount})</option>
        </select>
        <button
          type="button"
          className="secondary"
          onClick={toggleSelectAllVisible}
          disabled={selectableFiltered.length === 0}
        >
          {allVisibleSelected ? "Deselect Visible" : `Select Visible (${selectableFiltered.length})`}
        </button>
        {selectedIds.length > 0 && (
          <button type="button" className="secondary" onClick={() => setSelectedIds([])}>
            Clear
          </button>
        )}
      </div>

      {error && <div className="alert">{error}</div>}

      {loading ? (
        <p style={{ color: "#64748b" }}>Loading contacts…</p>
      ) : filteredRecipients.length === 0 ? (
        <div className="empty-state">
          <p>No contacts match your current search or filter.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ width: 42 }}>
                  <input
                    type="checkbox"
                    aria-label="Select all visible outreach contacts"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                  />
                </th>
                <th>Contact</th>
                <th>Company</th>
                <th>Email</th>
                <th>Source</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRecipients.map((r) => (
                <BulkRecipientRow
                  key={r.id}
                  r={r}
                  isSelected={selectedSet.has(r.id)}
                  onToggle={toggleOne}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!loading && filteredRecipients.length > 0 && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginTop: 12 }}>
          <span style={{ fontSize: 13, color: "#64748b" }}>
            Showing <strong>{(currentPage - 1) * PAGE_SIZE + 1}</strong>–<strong>{Math.min(currentPage * PAGE_SIZE, filteredRecipients.length)}</strong> of <strong>{filteredRecipients.length}</strong> contacts
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="secondary"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              style={{ padding: "5px 10px", fontSize: 12 }}
            >
              ← Prev
            </button>
            <span style={{ fontSize: 12, fontWeight: 600, color: "#334155", padding: "0 6px" }}>
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              className="secondary"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              style={{ padding: "5px 10px", fontSize: 12 }}
            >
              Next →
            </button>
          </div>
        </div>
      )}

      <BulkOutreachModal
        isOpen={showBulkModal}
        onClose={() => setShowBulkModal(false)}
        onSuccess={() => {
          setShowBulkModal(false);
          loadRecipients();
          onSentSuccess?.();
        }}
        initialSelectedIds={selectedIds.length > 0 ? selectedIds : undefined}
      />
    </div>
  );
}
