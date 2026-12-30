"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { fetchGlobalOverview, type GlobalOverview } from "../lib/products";
import BulkOutreachModal, { type Recipient } from "./bulk-outreach-modal";
import UiIcon from "./ui-icon";

const API = "http://localhost:8000";

const OverviewRecipientRow = memo(function OverviewRecipientRow({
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
      <td>{r.company_name}</td>
      <td style={{ fontFamily: "monospace", fontSize: 13 }}>{r.email}</td>
      <td>
        <span className={`status-pill ${r.source === "Saved Contact" ? "ai" : "neutral"}`}>
          {r.source}
        </span>
      </td>
      <td>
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

export default function GlobalOverviewPanel() {
  const [data, setData] = useState<GlobalOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Bulk Mail Contact Selection State
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [recipientsLoading, setRecipientsLoading] = useState(false);
  const [recipientsError, setRecipientsError] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "contact" | "lead">("all");
  const [showBulkModal, setShowBulkModal] = useState(false);

  const loadData = useCallback(() => {
    setLoading(true);
    fetchGlobalOverview()
      .then(setData)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));

    setRecipientsLoading(true);
    setRecipientsError("");
    fetch(`${API}/outreach/recipients`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Could not load contacts for bulk mail.");
        const json = await res.json();
        const list = (json.recipients || []) as Recipient[];
        setRecipients(list);
      })
      .catch((e: Error) => setRecipientsError(e.message))
      .finally(() => setRecipientsLoading(false));
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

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

  if (loading) return <div className="empty-state"><p>Loading global overview…</p></div>;
  if (error) return <div className="alert">{error}</div>;
  if (!data) return null;

  return (
    <div>
      <div className="page-heading">
        <div>
          <p className="eyebrow">GLOBAL OVERVIEW</p>
          <h1>All Products</h1>
          <p>Consolidated performance across all product workspaces.</p>
        </div>
        <div className="actions" style={{ margin: 0 }}>
          <button
            type="button"
            onClick={() => setShowBulkModal(true)}
            style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
          >
            <UiIcon name="mail" size={16} />
            {selectedIds.length > 0
              ? `Send Bulk Email (${selectedIds.length})`
              : "Bulk Mail Outreach"}
          </button>
        </div>
      </div>

      <div className="stats overview-stats-grid">
        <div>
          <strong>{data.unique_companies}</strong>
          <span>Master companies</span>
        </div>
        <div>
          <strong>{data.product_associations}</strong>
          <span>Product associations</span>
        </div>
        <div>
          <strong>{data.product_associated_companies}</strong>
          <span>Companies in a product</span>
        </div>
        <div>
          <strong>{data.unique_contacts}</strong>
          <span>Active contacts</span>
        </div>
        <div>
          <strong>{data.product_associated_contacts}</strong>
          <span>Product contacts</span>
        </div>
        <div>
          <strong>{data.total_campaigns}</strong>
          <span>Campaigns</span>
        </div>
        <div>
          <strong>{data.total_messages}</strong>
          <span>Messages</span>
        </div>
        <div>
          <strong>{data.total_replies}</strong>
          <span>Replies</span>
        </div>
      </div>

      {/* Bulk Mail & Contact Selection Section */}
      <section>
        <div className="section-title" style={{ alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <h2>Bulk Mail &amp; Contact Selection</h2>
            <p style={{ margin: 0 }}>
              Select contacts or company leads across your workspace and send personalized bulk email campaigns.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="badge" style={{ background: "#f1f5f9", color: "#334155" }}>
              {selectedIds.length} selected
            </span>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => setShowBulkModal(true)}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <UiIcon name="mail" size={15} />
              Compose &amp; Send Mail ({selectedIds.length})
            </button>
          </div>
        </div>

        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", margin: "16px 0" }}>
          <div className="report-search" style={{ flex: 1, minWidth: 240, margin: 0 }}>
            <UiIcon name="search" size={16} />
            <input
              type="search"
              aria-label="Search contacts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by contact name, email, company, or role..."
            />
          </div>
          <select
            aria-label="Filter contact source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as "all" | "contact" | "lead")}
            style={{ width: "auto", minWidth: 170, marginTop: 0 }}
          >
            <option value="all">All Sources ({recipients.length})</option>
            <option value="contact">Contacts Only ({contactCount})</option>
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
            <button
              type="button"
              className="secondary"
              onClick={() => setSelectedIds([])}
            >
              Clear Selection
            </button>
          )}
        </div>

        {recipientsError && <div className="alert">{recipientsError}</div>}

        {recipientsLoading ? (
          <p style={{ color: "#64748b" }}>Loading contacts…</p>
        ) : filteredRecipients.length === 0 ? (
          <div className="empty-state">
            <p>No contacts match your current search or filter.</p>
          </div>
        ) : (
          <div className="table-wrap" style={{ maxHeight: 380, overflowY: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 42 }}>
                    <input
                      type="checkbox"
                      aria-label="Select all visible contacts"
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
                {filteredRecipients.slice(0, 100).map((r) => (
                  <OverviewRecipientRow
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
        {filteredRecipients.length > 100 && (
          <small style={{ display: "block", marginTop: 8, color: "#64748b" }}>
            Showing first 100 of {filteredRecipients.length} matching contacts. Refine your search to narrow the list.
          </small>
        )}
      </section>

      <section>
        <div className="section-title" style={{ alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
          <h2>By Product</h2>
          <p style={{ margin: 0 }}>{data.metrics_note}</p>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Status</th>
                <th>Companies</th>
                <th>Contacts</th>
                <th>Campaigns</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.per_product.map((p) => (
                <tr key={p.product_id}>
                  <td><strong>{p.product_name}</strong></td>
                  <td>
                    <span className={`status-pill ${p.status === "active" ? "positive" : "neutral"}`}>
                      {p.status}
                    </span>
                  </td>
                  <td>{p.associated_companies}</td>
                  <td>{p.active_contacts}</td>
                  <td>{p.campaigns_count}</td>
                  <td style={{ textAlign: "right" }}>
                    {p.status === "active" && (
                      <Link href={`/products/${p.slug}`} className="text-link">Open workspace →</Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <BulkOutreachModal
        isOpen={showBulkModal}
        onClose={() => setShowBulkModal(false)}
        onSuccess={() => {
          setShowBulkModal(false);
          loadData();
        }}
        initialSelectedIds={selectedIds.length > 0 ? selectedIds : undefined}
      />
    </div>
  );
}
