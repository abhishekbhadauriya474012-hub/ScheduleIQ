import os

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="ScheduleIQ AI Service")


class Metric(BaseModel):
    key: str
    label: str
    value: float | int | str
    unit: str = ""


class SummaryRequest(BaseModel):
    project_name: str
    metrics: list[Metric] = Field(min_length=1)


class SummarySection(BaseModel):
    section: str
    # Placeholder-only text: `{{metric_key}}` slots; the backend renders real
    # values. The model must never emit digits itself (ARCHITECTURE §8).
    text: str


class SummaryResponse(BaseModel):
    summary: list[SummarySection]


@app.get("/health")
def health() -> dict:
    return {"ok": True}


@app.post("/summary", response_model=SummaryResponse)
def summary(req: SummaryRequest) -> SummaryResponse:
    # Phase 5: structured Gemini call. Until then the structured contract is
    # already exercised: this stub returns the exact response shape, no digits.
    stub = os.environ.get("GEMINI_API_KEY")
    if not stub:
        raise HTTPException(status_code=503, detail="GEMINI_API_KEY not configured")
    keys = {m.key for m in req.metrics}
    return SummaryResponse(
        summary=[
            SummarySection(
                section="overview",
                text=f"Project {req.project_name}: "
                + " ".join(f"{{{{{k}}}}}" for k in sorted(keys)),
            )
        ]
    )
