"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchProducts, type Product } from "../lib/products";
import {
  createTemplate,
  fetchTemplates,
  previewTemplate,
  TEMPLATE_VARIABLES,
  updateTemplate,
  type EmailTemplate,
  type TemplateType,
} from "../lib/templates";
import UiIcon from "./ui-icon";

const API = "http://localhost:8000";

type TemplateAttachment = {
  id: string;
  filename: string;
  size_bytes: number;
};

export type SequenceStepDef = {
  stepIndex: 0 | 1 | 2 | 3;
  key: string;
  label: string;
  intervalLabel: string;
  delayDays: number;
  type: TemplateType;
  canonicalName: string;
};

export const SEQUENCE_STEPS: SequenceStepDef[] = [
  {
    stepIndex: 0,
    key: "main",
    label: "Main Mail",
    intervalLabel: "Day 0 (Initial)",
    delayDays: 0,
    type: "initial",
    canonicalName: "Step 1: Main Mail (Day 0)",
  },
  {
    stepIndex: 1,
    key: "followup_1",
    label: "Follow-up 1",
    intervalLabel: "+1 Day",
    delayDays: 1,
    type: "followup",
    canonicalName: "Step 2: Follow-up 1 (+1 Day)",
  },
  {
    stepIndex: 2,
    key: "followup_2",
    label: "Follow-up 2",
    intervalLabel: "+3 Days",
    delayDays: 3,
    type: "followup",
    canonicalName: "Step 3: Follow-up 2 (+3 Days)",
  },
  {
    stepIndex: 3,
    key: "followup_3",
    label: "Follow-up 3",
    intervalLabel: "+5 Days",
    delayDays: 5,
    type: "followup",
    canonicalName: "Step 4: Follow-up 3 (+5 Days)",
  },
];

function buildDefaultDraft(product: Product, step: SequenceStepDef): { subject: string; body: string } {
  const pName = product.name;
  const pProp = product.value_proposition || `streamline operations and reduce manual overhead with ${pName}`;
  if (step.stepIndex === 0) {
    return {
      subject: `{{company_name}} — optimizing operations with ${pName}`,
      body: `Hi {{contact_first_name}},

I noticed {{company_name}}'s ongoing growth in {{company_industry}} and wanted to share how DENSO's ${pName} helps teams ${pProp}.

{{reviewed_research_facts}}

Would you be open to a quick 15-minute conversation this week to explore if ${pName} fits your current priorities?

Best regards,
{{sender_signature}}`,
    };
  }
  if (step.stepIndex === 1) {
    return {
      stepIndex: 1,
      subject: `Re: {{company_name}} — ${pName} quick follow-up`,
      body: `Hi {{contact_first_name}},

Just following up on my note from yesterday regarding ${pName} for {{company_name}}.

{{product_opportunity_summary}}

Let me know if you'd like me to send over a 2-minute overview or set up a brief call.

Best regards,
{{sender_signature}}`,
    } as { subject: string; body: string };
  }
  if (step.stepIndex === 2) {
    return {
      subject: `Quick idea for {{company_name}} (${pName})`,
      body: `Hi {{contact_first_name}},

Wanted to share one specific way teams similar to {{company_name}} use ${pName}: ${pProp}.

Even a short 10-minute intro call can help clarify whether this is relevant for your team right now. What does your calendar look like later this week?

Best regards,
{{sender_signature}}`,
    };
  }
  return {
    subject: `Closing the loop — ${pName} for {{company_name}}`,
    body: `Hi {{contact_first_name}},

I don't want to crowd your inbox, so this will be my last follow-up for now.

If {{company_name}} explores ${pName} in the coming quarter, feel free to reply anytime and I'll be glad to share tailored benchmarks.

Wishing you and the team a great week ahead,
{{sender_signature}}`,
  };
}

const LOCAL_SAMPLE_VALUES: Record<string, string> = {
  company_name: "Tata Motors Extended Care",
  company_domain: "tatamotors.com",
  company_industry: "Automotive & Mobility",
  contact_first_name: "Vijay",
  contact_last_name: "Sharma",
  contact_title: "VP of Operations",
  contact_department: "Operations",
  contact_seniority: "vp",
  product_name: "Solwer",
  product_value_proposition: "digitize workflows and cut turnaround delays by 25%",
  reviewed_research_facts: "Your team operates multi-hub regional depots across India.",
  product_opportunity_summary: "Strong fit for automating inspection and dispatch workflows.",
  sender_name: "DENSO Sales Team",
  sender_signature: "DENSO Sales Team\nSolwer GTM",
};

type StepDraftState = {
  templateId: string | null;
  version: number | null;
  subject: string;
  body: string;
  dirty: boolean;
};

export default function OutreachTemplatesPanel() {
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<string>("");
  const [activeStepIdx, setActiveStepIdx] = useState<0 | 1 | 2 | 3>(0);
  const [stepStates, setStepStates] = useState<Record<number, StepDraftState>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [previewData, setPreviewData] = useState<{ subject: string; body: string } | null>(null);
  const [attachmentsByStep, setAttachmentsByStep] = useState<Record<number, TemplateAttachment[]>>({});
  const [uploading, setUploading] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetchProducts()
      .then((list) => {
        const active = list.filter((p) => p.status === "active");
        const usable = active.length > 0 ? active : list;
        setProducts(usable);
        if (usable.length > 0) setSelectedProductId(usable[0].id);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId]
  );

  const loadProductTemplates = useCallback(async (product: Product) => {
    setError("");
    setNotice("");
    setPreviewData(null);
    try {
      const existing = await fetchTemplates(product.id);
      const next: Record<number, StepDraftState> = {};

      for (const step of SEQUENCE_STEPS) {
        const matched =
          existing.find((t) => t.name === step.canonicalName) ||
          existing.find((t) => t.name.toLowerCase().includes(step.label.toLowerCase())) ||
          (step.stepIndex === 0 ? existing.find((t) => t.type === "initial") : undefined);

        if (matched) {
          next[step.stepIndex] = {
            templateId: matched.id,
            version: matched.version,
            subject: matched.subject_template,
            body: matched.body_template,
            dirty: false,
          };
        } else {
          const def = buildDefaultDraft(product, step);
          next[step.stepIndex] = {
            templateId: null,
            version: null,
            subject: def.subject,
            body: def.body,
            dirty: false,
          };
        }
      }
      setStepStates(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load templates.");
    }
  }, []);

  useEffect(() => {
    if (selectedProduct) {
      void loadProductTemplates(selectedProduct);
    }
  }, [selectedProduct, loadProductTemplates]);

  const activeStep = SEQUENCE_STEPS[activeStepIdx];
  const currentState = stepStates[activeStepIdx] || {
    templateId: null,
    version: null,
    subject: "",
    body: "",
    dirty: false,
  };

  const updateCurrentField = (field: "subject" | "body", value: string) => {
    setPreviewData(null);
    setStepStates((prev) => ({
      ...prev,
      [activeStepIdx]: {
        ...(prev[activeStepIdx] || currentState),
        [field]: value,
        dirty: true,
      },
    }));
  };

  const insertVariable = (varName: string) => {
    const token = `{{${varName}}}`;
    const el = bodyRef.current;
    if (!el) {
      updateCurrentField("body", currentState.body + token);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const updated =
      currentState.body.substring(0, start) + token + currentState.body.substring(end);
    updateCurrentField("body", updated);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    }, 10);
  };

  const applyFormatting = (prefix: string, suffix: string = "", placeholder: string = "") => {
    const el = bodyRef.current;
    if (!el) {
      updateCurrentField("body", currentState.body + prefix + placeholder + suffix);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start !== end) {
      const selected = currentState.body.substring(start, end);
      const next =
        currentState.body.substring(0, start) +
        prefix +
        selected +
        suffix +
        currentState.body.substring(end);
      updateCurrentField("body", next);
      setTimeout(() => {
        el.focus();
        el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
      }, 10);
    } else {
      const next =
        currentState.body.substring(0, start) +
        prefix +
        placeholder +
        suffix +
        currentState.body.substring(end);
      updateCurrentField("body", next);
      setTimeout(() => {
        el.focus();
        const cursor = start + prefix.length;
        el.setSelectionRange(cursor, cursor + placeholder.length);
      }, 10);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${API}/attachments/upload`, { method: "POST", body: form });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.detail || "Attachment upload failed.");
      }
      const data = await res.json();
      setAttachmentsByStep((prev) => ({
        ...prev,
        [activeStepIdx]: [
          ...(prev[activeStepIdx] || []),
          { id: data.id, filename: data.filename_safe, size_bytes: data.size_bytes },
        ],
      }));
      setNotice(`Attached "${data.filename_safe}" to ${activeStep.label}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload attachment.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const activeAttachments = attachmentsByStep[activeStepIdx] || [];

  const saveStep = async (stepIdx: 0 | 1 | 2 | 3) => {
    if (!selectedProduct) return;
    const st = stepStates[stepIdx];
    const stepDef = SEQUENCE_STEPS[stepIdx];
    if (!st) return;

    let saved: EmailTemplate;
    if (st.templateId) {
      saved = await updateTemplate(st.templateId, {
        name: stepDef.canonicalName,
        type: stepDef.type,
        subject_template: st.subject,
        body_template: st.body,
      });
    } else {
      saved = await createTemplate({
        product_id: selectedProduct.id,
        name: stepDef.canonicalName,
        type: stepDef.type,
        subject_template: st.subject,
        body_template: st.body,
      });
    }
    setStepStates((prev) => ({
      ...prev,
      [stepIdx]: {
        templateId: saved.id,
        version: saved.version,
        subject: saved.subject_template,
        body: saved.body_template,
        dirty: false,
      },
    }));
    return saved;
  };

  const handleSaveCurrent = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = await saveStep(activeStepIdx);
      setNotice(`Saved "${activeStep.label}" for ${selectedProduct?.name} (v${saved?.version ?? 1}).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save template.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAllFour = async () => {
    if (!selectedProduct) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      for (const s of SEQUENCE_STEPS) {
        await saveStep(s.stepIndex);
      }
      setNotice(`Saved all 4 sequence templates (Main Mail + Day 1, 3, 5 Follow-ups) for ${selectedProduct.name}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save all templates.");
    } finally {
      setSaving(false);
    }
  };

  const handlePreview = async () => {
    setError("");
    if (previewData) {
      setPreviewData(null);
      return;
    }
    if (currentState.templateId) {
      try {
        const res = await previewTemplate(currentState.templateId, {
          subject_template: currentState.subject,
          body_template: currentState.body,
        });
        setPreviewData(res);
        return;
      } catch {
        // Fallback to local preview if needed
      }
    }
    const sub = (text: string) =>
      text.replace(/\{\{(\w+)\}\}/g, (_, k) => {
        if (k === "product_name" && selectedProduct) return selectedProduct.name;
        if (k === "product_value_proposition" && selectedProduct?.value_proposition) {
          return selectedProduct.value_proposition;
        }
        return LOCAL_SAMPLE_VALUES[k] || `[${k}]`;
      });
    setPreviewData({ subject: sub(currentState.subject), body: sub(currentState.body) });
  };

  if (loading) {
    return <p style={{ color: "#64748b" }}>Loading product templates…</p>;
  }

  return (
    <div>
      <div className="section-title" style={{ flexWrap: "wrap", gap: 12 }}>
        <div>
          <h2>Templates — 4-Step Sequence per Product</h2>
          <p style={{ margin: 0 }}>
            Configure 4 email templates for each product: <strong>Main Mail (Day 0)</strong> followed by <strong>3 follow-ups at 1, 3, and 5 day intervals</strong>.
          </p>
        </div>
        <button
          type="button"
          className="secondary"
          disabled={saving || !selectedProduct}
          onClick={handleSaveAllFour}
        >
          <UiIcon name="check" size={15} /> Save All 4 Steps
        </button>
      </div>

      {/* Product Selector Pills */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "16px 0" }}>
        {products.map((p) => {
          const isSelected = p.id === selectedProductId;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedProductId(p.id)}
              style={{
                padding: "7px 14px",
                borderRadius: 999,
                fontSize: 13,
                fontWeight: isSelected ? 700 : 500,
                border: isSelected ? "1.5px solid var(--red)" : "1px solid #cbd5e1",
                background: isSelected ? "#fff1f2" : "#ffffff",
                color: isSelected ? "var(--red)" : "#334155",
                boxShadow: "none",
              }}
            >
              {p.name}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="alert" style={{ background: "#fef2f2", color: "#991b1b", borderColor: "#fecaca" }}>
          {error}
        </div>
      )}
      {notice && (
        <div className="notice">
          <UiIcon name="check" size={16} /> {notice}
        </div>
      )}

      {/* 4 Sequence Step Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12, marginBottom: 20 }}>
        {SEQUENCE_STEPS.map((step) => {
          const st = stepStates[step.stepIndex];
          const isActive = activeStepIdx === step.stepIndex;
          return (
            <button
              key={step.key}
              type="button"
              onClick={() => {
                setActiveStepIdx(step.stepIndex);
                setPreviewData(null);
              }}
              style={{
                textAlign: "left",
                padding: "14px 16px",
                borderRadius: 10,
                border: isActive ? "2px solid var(--red)" : "1px solid #e2e8f0",
                background: isActive ? "#fff5f5" : "#ffffff",
                color: "#0f172a",
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 6,
                boxShadow: isActive ? "var(--shadow-md)" : "var(--shadow-sm)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center", gap: 6 }}>
                <span
                  className={`status-pill ${step.stepIndex === 0 ? "ai" : "neutral"}`}
                  style={{ fontSize: 11 }}
                >
                  {step.intervalLabel}
                </span>
                <span style={{ fontSize: 11, fontWeight: 600, color: st?.templateId ? "#059669" : "#d97706" }}>
                  {st?.templateId ? `v${st.version}` : "Default"}
                </span>
              </div>
              <strong style={{ fontSize: 15, color: "#0f172a" }}>{step.label}</strong>
              <span style={{ fontSize: 12, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", width: "100%" }}>
                {st?.subject || "Click to edit"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Active Step Editor */}
      {selectedProduct && (
        <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 12, padding: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <div>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--red)", textTransform: "uppercase", letterSpacing: 0.6 }}>
                {selectedProduct.name} · {activeStep.intervalLabel}
              </span>
              <h3 style={{ margin: "2px 0 0", fontSize: 18, color: "#0f172a" }}>{activeStep.label}</h3>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="secondary" onClick={handlePreview}>
                {previewData ? "Hide Preview" : "Preview Sample"}
              </button>
              <button type="button" disabled={saving} onClick={handleSaveCurrent}>
                {saving ? "Saving…" : `Save ${activeStep.label}`}
              </button>
            </div>
          </div>

          <label style={{ marginTop: 0 }}>
            Subject Line
            <input
              type="text"
              value={currentState.subject}
              onChange={(e) => updateCurrentField("subject", e.target.value)}
            />
          </label>

          <div style={{ marginTop: 12 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "#475569", display: "block", marginBottom: 6 }}>
              Insert Personalization Variable:
            </span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {TEMPLATE_VARIABLES.slice(0, 10).map((v) => (
                <button
                  key={v}
                  type="button"
                  className="secondary"
                  onClick={() => insertVariable(v)}
                  style={{ padding: "3px 8px", fontSize: 11, fontFamily: "monospace" }}
                >
                  {`{{${v}}}`}
                </button>
              ))}
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "#475569", display: "block", marginBottom: 6 }}>
              Email Body
            </span>
            <div className="composer-toolbar">
              <button
                type="button"
                className="toolbar-btn"
                onClick={() => applyFormatting("**", "**", "bold text")}
                title="Bold"
              >
                <strong>B</strong>
              </button>
              <button
                type="button"
                className="toolbar-btn"
                onClick={() => applyFormatting("*", "*", "italic text")}
                title="Italic"
              >
                <em>I</em>
              </button>
              <button
                type="button"
                className="toolbar-btn"
                onClick={() => applyFormatting("\n• ", "", "List item")}
                title="Bullet List"
              >
                • List
              </button>
              <button
                type="button"
                className="toolbar-btn"
                onClick={() => applyFormatting("\n1. ", "", "Numbered item")}
                title="Numbered List"
              >
                1. List
              </button>
              <button
                type="button"
                className="toolbar-btn"
                onClick={() => applyFormatting("[", "](https://example.com)", "link text")}
                title="Insert Link"
              >
                🔗 Link
              </button>
              <span className="toolbar-divider" />
              <button
                type="button"
                className="toolbar-btn"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                style={{ color: "#0284c7" }}
                title="Attach Collateral (PDF, Deck, Document)"
              >
                <UiIcon name="paperclip" size={14} /> {uploading ? "Uploading..." : "Attach File"}
              </button>
              <input
                type="file"
                ref={fileInputRef}
                style={{ display: "none" }}
                accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg"
                onChange={handleFileUpload}
              />
            </div>
            <textarea
              ref={bodyRef}
              className="composer-textarea"
              rows={10}
              value={currentState.body}
              onChange={(e) => updateCurrentField("body", e.target.value)}
              style={{ fontFamily: "inherit", lineHeight: "1.6", background: "#ffffff" }}
            />
          </div>

          {activeAttachments.length > 0 && (
            <div className="attachment-area">
              <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>
                Saved Attachments ({activeAttachments.length}):
              </span>
              {activeAttachments.map((att) => (
                <span key={att.id} className="attachment-pill">
                  <UiIcon name="file" size={12} />
                  <span>{att.filename}</span>
                  <span style={{ color: "#94a3b8", fontSize: 11 }}>
                    ({Math.round(att.size_bytes / 1024)} KB)
                  </span>
                  <button
                    type="button"
                    className="attachment-pill-remove"
                    title="Remove attachment"
                    onClick={() =>
                      setAttachmentsByStep((prev) => ({
                        ...prev,
                        [activeStepIdx]: (prev[activeStepIdx] || []).filter((x) => x.id !== att.id),
                      }))
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          {previewData && (
            <div style={{ marginTop: 16, padding: 16, background: "#ffffff", border: "1px solid #cbd5e1", borderRadius: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 6 }}>
                Rendered Preview
              </div>
              <div style={{ fontWeight: 700, color: "#0f172a", marginBottom: 8 }}>
                Subject: {previewData.subject}
              </div>
              <div style={{ whiteSpace: "pre-wrap", fontSize: 14, color: "#334155", lineHeight: 1.6 }}>
                {previewData.body}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
