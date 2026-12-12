"""Employer analytics from a synthetic, organization-scoped database projection."""
import asyncio
from datetime import date, timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Query, Response
from pydantic import BaseModel, ConfigDict, Field

from backend.employer_pdf import render_employer_report
from backend.repository import APIError

SurveyKey = Literal[
    "satisfied", "fatigue", "sleep", "concentration", "temperature", "stress", "activities", "flexible_hours",
    "cool_spaces", "rest_breaks", "care_navigation", "awareness_guides", "manager_workshops", "peer_sessions",
]
SURVEY_GROUPS = {
    "challenges": {
        "fatigue": "Fatigue", "sleep": "Sleep-related challenges", "concentration": "Concentration difficulties",
        "temperature": "Temperature discomfort", "stress": "Stress", "activities": "Impact on work activities",
    },
    "accommodations": {
        "flexible_hours": "Flexible hours", "cool_spaces": "Cooler workspaces", "rest_breaks": "Rest breaks",
        "care_navigation": "Help finding menopause care",
    },
    "resources": {
        "awareness_guides": "Employee awareness guides", "manager_workshops": "Manager workshops", "peer_sessions": "Peer sessions",
    },
}
RECOMMENDATIONS = (
    ("flexible_hours", "Flexible working", "Offer flexible start times or shift swaps where the role allows."),
    ("awareness_guides", "Menopause awareness", "Make a short awareness guide available to all staff."),
    ("cool_spaces", "Temperature comfort", "Make fans, water and cooler spaces easy to access."),
    ("manager_workshops", "Manager education", "Practise confidential, employee-led conversations and follow-up."),
    ("rest_breaks", "Rest breaks", "Plan cover so employees can take short breaks when needed."),
    ("care_navigation", "Access to menopause care", "Publish a private route to qualified healthcare resources."),
)


class Organization(BaseModel):
    id: UUID
    name: str
    quarters: list[date]


class QuarterQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    quarter: date


class Month(BaseModel):
    month_start: date
    eligible: int = Field(gt=0)
    enrolled: int | None
    engaged: int | None


class Survey(BaseModel):
    metric: SurveyKey
    respondents: int | None
    percent: float | None = Field(ge=0, le=100)


class AggregateProjection(BaseModel):
    organization: str
    quarter_start: date
    minimum_cohort: int
    enrollment_code: str
    term_start: date
    term_end: date
    months: list[Month] = Field(min_length=1, max_length=3)
    survey: list[Survey]


def percent(part, total):
    return round(part * 100 / total, 1) if part is not None and total else None


def employer_dashboard(raw):
    projection = AggregateProjection.model_validate(raw)
    start = projection.quarter_start
    end = date(start.year + (start.month == 10), (start.month + 2) % 12 + 1, 1) - timedelta(days=1)
    survey = {row.metric: row for row in projection.survey}

    def survey_value(metric):
        item = survey.get(metric)
        if item is None or item.percent is None:
            return {"percent": None, "respondents": None, "status": "unavailable" if item is None else "suppressed"}
        return {"percent": item.percent, "respondents": item.respondents, "status": "available"}

    trend = [{**month.model_dump(), "adoption": percent(month.enrolled, month.eligible),
              "engagement": percent(month.engaged, month.enrolled)} for month in projection.months]
    recommendations = [{"title": title, "action": action, "evidence": survey_value(metric)["percent"]}
                       for metric, title, action in RECOMMENDATIONS]
    recommendations.sort(key=lambda item: item["evidence"] if item["evidence"] is not None else -1, reverse=True)
    return {
        "synthetic": True, "organization": projection.organization, "quarter_start": start, "quarter_end": end,
        "minimum_cohort": projection.minimum_cohort, "metrics": trend[-1], "trend": trend,
        "satisfaction": survey_value("satisfied"),
        "survey": {group: [{"key": metric, "label": label, **survey_value(metric)} for metric, label in items.items()]
                   for group, items in SURVEY_GROUPS.items()},
        "recommendations": recommendations,
        "benefits": {"enrollment_code": projection.enrollment_code, "term_start": projection.term_start,
                     "term_end": projection.term_end},
    }


def mount_employer(app, User):
    async def snapshot(workspace, quarter, repo):
        await repo.require_role("employer")
        if quarter.day != 1 or quarter.month not in (1, 4, 7, 10):
            raise APIError(422, "employer_period", "Choose a calendar quarter from the dashboard.")
        try:
            raw = await repo.rows("rpc/hercircle_employer_report", method="POST",
                                  json={"p_workspace": str(workspace), "p_quarter": quarter.isoformat()})
        except APIError as exc:
            if exc.status == 404:
                raise APIError(404, "employer_report_unavailable", "This organization or reporting quarter is unavailable.") from None
            raise
        return employer_dashboard(raw)

    @app.get("/api/v1/employer", response_model=list[Organization])
    async def organizations(repo: User):
        await repo.require_role("employer")
        return await repo.rows("rpc/hercircle_employer_index", method="POST", json={})

    @app.get("/api/v1/employer/{workspace}")
    async def dashboard(workspace: UUID, query: Annotated[QuarterQuery, Query()], repo: User):
        return await snapshot(workspace, query.quarter, repo)

    @app.get("/api/v1/employer/{workspace}/report")
    async def report(workspace: UUID, query: Annotated[QuarterQuery, Query()], repo: User):
        data = await snapshot(workspace, query.quarter, repo)
        pdf = await asyncio.to_thread(render_employer_report, data)
        return Response(pdf, media_type="application/pdf", headers={
            "Content-Disposition": 'attachment; filename="hercircle-quarterly-wellness.pdf"',
            "Cache-Control": "no-store",
        })
