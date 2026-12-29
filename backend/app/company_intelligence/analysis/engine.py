"""Strategic Research Analysis Engine.

Synthesizes multi-agent company research facts into deep business understanding:
1. Business Model & Value Chain Analysis
2. Financial & Growth Analysis
3. Operational Complexity Analysis
4. Technology Maturity Assessment
5. Business Development Signals (dated sales triggers)
6. Grounded SWOT Analysis
7. Strategic Opportunity Areas
"""

from __future__ import annotations

import logging
from typing import Any

from app import bedrock
from app.company_intelligence.models import ResearchFact

logger = logging.getLogger(__name__)

NOT_DISCLOSED = "Not disclosed in retrieved public sources"


def _category_values(facts: list[ResearchFact], *categories: str, limit: int = 3) -> list[str]:
    for category in categories:
        values = [f"{f.field_name}: {f.value}".strip() for f in facts if f.category == category and (f.value or "").strip()]
        if values:
            return list(dict.fromkeys(values))[:limit]
    return []


def _first_category_values(facts: list[ResearchFact], *categories: str, limit: int = 3) -> list[str]:
    return _category_values(facts, *categories, limit=limit)


def generate_strategic_analysis(
    company_name: str,
    domain: str,
    facts: list[ResearchFact],
    profile_arn: str | None = None,
) -> dict[str, Any]:
    """Generate structured corporate analysis from verified evidence facts."""
    facts_summary = []
    for f in facts[:100]:
        val = f.value
        if f.unit:
            val += f" {f.unit}"
        if f.reporting_period:
            val += f" ({f.reporting_period})"
        facts_summary.append({
            "category": f.category,
            "field": f.field_name,
            "value": val,
        })

    prompt_instruction = (
        "You are an expert Corporate Research and Strategy Analyst. "
        "Analyze the provided verified facts for the company and generate a comprehensive corporate strategy report.\n\n"
        "Return ONLY a JSON object with the following exact keys:\n"
        "1. `business_model`: {`what_it_sells`, `customer_segments`, `industries_served`, `revenue_generation_model`, `key_business_divisions`, `geographic_presence`}\n"
        "2. `financial_analysis`: {`revenue_summary`, `profitability_trend`, `capital_expenditures`, `growth_trajectory`, `financial_health_rating`}\n"
        "3. `operational_analysis`: {`manufacturing_footprint`, `fleet_and_logistics_scale`, `warehousing_network`, `supply_chain_dependencies`, `operational_complexity_level`}\n"
        "4. `technology_maturity`: {`erp_systems_identified`, `cloud_and_digital_adoption`, `automation_level`, `telematics_or_iot`, `maturity_stage` (Emerging / Developing / Mature)}\n"
        "5. `business_development_signals`: array of objects {`signal`, `date_or_period`, `relevance_to_sales`, `implication`}\n"
        "6. `swot_analysis`: {`strengths`: list, `weaknesses`: list, `opportunities`: list, `threats`: list}\n"
        "7. `strategic_opportunities`: array of objects {`area`, `challenge_observed`, `recommended_intervention`}\n\n"
        "Rules:\n"
        "- Base all analysis strictly on facts provided. Never invent financial figures or customer names.\n"
        "- Clearly distinguish verified observations from strategic interpretations.\n"
        "- If a dimension is not publicly available, state 'Not disclosed in public records' rather than guessing."
    )

    payload = {
        "company_name": company_name,
        "domain": domain,
        "facts": facts_summary,
    }

    try:
        parsed = bedrock.converse_json(
            prompt_instruction,
            payload,
            model_id=profile_arn or None,
            max_tokens=5000,
        )
        if isinstance(parsed, dict) and "swot_analysis" in parsed and "business_model" in parsed:
            return parsed
    except Exception as exc:
        logger.warning("Strategic analysis LLM call failed: %s; falling back to deterministic template.", exc)

    # Deterministic fallback: every field is either an evidenced fact or an explicit
    # "not disclosed" marker. Nothing is invented when evidence is missing.
    identity = _first_category_values(facts, "company", "company_identity", limit=3)
    operations = _category_values(facts, "business_operations", limit=3)
    fleet = _category_values(facts, "fleet_transportation", limit=3)
    facilities = _category_values(facts, "manufacturing_infrastructure", limit=3)
    technology = _category_values(facts, "technology_digital", limit=2)
    financial = _category_values(facts, "financial", "financial_research", limit=3)
    industry = _category_values(facts, "industry_market", "competitors", limit=3)
    news = _category_values(facts, "news", "news_developments", limit=4)
    signals = _category_values(facts, "signals", "pain_points_opportunities", limit=4)

    return {
        "business_model": {
            "what_it_sells": "; ".join(identity) or NOT_DISCLOSED,
            "customer_segments": NOT_DISCLOSED,
            "industries_served": "; ".join(industry) or NOT_DISCLOSED,
            "revenue_generation_model": "; ".join(financial) or NOT_DISCLOSED,
            "key_business_divisions": operations[:3],
            "geographic_presence": "; ".join(facilities[:2]) or NOT_DISCLOSED,
        },
        "financial_analysis": {
            "revenue_summary": "; ".join(financial) or NOT_DISCLOSED,
            "profitability_trend": NOT_DISCLOSED,
            "capital_expenditures": NOT_DISCLOSED,
            "growth_trajectory": NOT_DISCLOSED,
            "financial_health_rating": NOT_DISCLOSED,
        },
        "operational_analysis": {
            "manufacturing_footprint": "; ".join(facilities) or NOT_DISCLOSED,
            "fleet_and_logistics_scale": "; ".join(fleet) or NOT_DISCLOSED,
            "warehousing_network": "; ".join(item for item in operations if "warehouse" in item.lower()) or NOT_DISCLOSED,
            "supply_chain_dependencies": NOT_DISCLOSED,
            "operational_complexity_level": NOT_DISCLOSED,
        },
        "technology_maturity": {
            "erp_systems_identified": "; ".join(technology) or NOT_DISCLOSED,
            "cloud_and_digital_adoption": NOT_DISCLOSED,
            "automation_level": NOT_DISCLOSED,
            "telematics_or_iot": NOT_DISCLOSED,
            "maturity_stage": NOT_DISCLOSED,
        },
        "business_development_signals": [
            {
                "signal": item,
                "date_or_period": "As reported",
                "relevance_to_sales": "Evidenced public development; confirm timing in discovery.",
                "implication": "Validate whether the change creates an operational requirement.",
            }
            for item in news
        ],
        "swot_analysis": {
            "strengths": operations[:3],
            "weaknesses": signals[:3],
            "opportunities": signals[:3],
            "threats": [],
        },
        "strategic_opportunities": [
            {
                "area": item.split(":", 1)[0].strip() or "Operational improvement",
                "challenge_observed": item,
                "recommended_intervention": "Validate the evidenced challenge on a discovery call before proposing a solution.",
            }
            for item in signals[:3]
        ],
    }
