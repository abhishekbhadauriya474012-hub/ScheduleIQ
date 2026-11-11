# Primavera P6 Compatibility Specification (Phase 5)

**Status: internal specification, NOT a validated P6-parity claim.**

This document states what ScheduleIQ's scheduling engine implements, which
behaviors are grounded in official Oracle documentation, which are internal
deterministic choices, and which are deliberately unsupported. Nothing here
has been validated against real Primavera P6 output (see §9).

Sources of truth used:

- [S1] Oracle P6 EPPM XER Import/Export Data Map Guide (Project), CALENDAR and
  TASK tables — docs.oracle.com/cd/F74771_01 and /F74773_01 (last published
  2023-03-28). Confirms column **names** and plain columns (`day_hr_cnt` =
  "Work Hours Per Day", `default_flag` = "Default", `clndr_data` = "Data",
  `cstr_type` = "Primary Constraint", `cstr_date` = "Primary Constraint Date").
- [S2] Standard critical path method (forward/backward pass semantics) —
  textbook-defined, deterministic, and independent of P6.

Everything else below is marked **assumption** or **unresolved** and must not
be presented as P6 behavior.

## 1. Time model (implemented — internal choice)

- Durations and lags are **continuous hours from time zero**. Early/late dates
  are network times in hours, not calendar dates.
- The canonical model is timezone-less by contract (parsers/model.ts); no date
  math uses wall-clock strings.
- **Assumption, not verified against P6**: P6 schedules along working-time
  calendars. Our continuous-hours model matches P6 only for a project run on a
  24h/day, 7-day calendar.

## 2. Relationship semantics (implemented per [S2])

| Type | Forward constraint | Backward constraint |
|---|---|---|
| FS | ES_succ ≥ EF_pred + lag | LF_pred ≤ LS_succ − lag |
| SS | ES_succ ≥ ES_pred + lag | LF_pred ≤ LF_succ − lag + dur_pred |
| FF | EF_succ ≥ EF_pred + lag (ES_succ = EF_succ − dur_succ) | LF_pred ≤ LF_succ − lag |
| SF | EF_succ ≥ ES_pred + lag | LF_pred ≤ LF_succ − lag + dur_pred |

- Positive and negative lags supported; lag unit is hours.
- Total float = LS − ES; free float per standard definition.
- **Unresolved**: whether P6 applies lag in the predecessor's or successor's
  calendar, and whether lag units can be days/weeks in XER/XML exports. Until
  verified, all lags are treated as hours and non-hour lag values would be a
  data problem to surface (none observed in the fixture set).

## 3. Calendars — captured, NOT applied

Verified from [S1] (column names only):

- XER `CALENDAR` rows carry `clndr_id`, `clndr_name`, `clndr_type`,
  `day_hr_cnt` (work hours/day), `default_flag`, `base_clndr_id` (parent
  calendar), and `clndr_data` ("Data").
- XER `TASK.clndr_id` references an activity's calendar.

Deliberately unsupported (never guessed):

- `clndr_data` — the actual workweek/holiday/exception structure — is a
  proprietary encoded field. Its presence is reported as a structured warning
  (`calendar_data_not_parsed`); its contents are **never parsed or
  approximated**.
- Consequences: working/non-working day math, holidays, calendar exceptions,
  hours-per-day scaling, per-activity calendars, and default-calendar
  fallback are **not implemented**. Calendars and activity calendar
  references are stored verbatim (migration 007) and surfaced per upload as a
  `calendars_not_applied` issue.
- XML: activity `<CalendarObjectId>` references are kept, but calendar
  **definitions** in P6 XML were not verified in structure, so none are
  captured (`schedule.calendars` is always empty for XML).

## 4. Constraints — captured raw, NOT applied

Verified from [S1]: XER TASK has `cstr_type` ("Primary Constraint"),
`cstr_date` ("Primary Constraint Date"), `cstr_type2` / `cstr_date2`
(secondary).

- The **semantic meaning of individual `cstr_type` codes is not verified**
  against official documentation, so the parser stores `cstr_type` / `cstr_date`
  verbatim (`constraint_type_raw`, `constraint_date`) with no interpretation.
- No constraint influences ES/EF/LS/LF. Uploads carrying constraints surface a
  `constraints_not_applied` issue.
- Secondary constraints and XML constraint elements are not captured (element
  structure unverified — no guesswork).

## 5. Data date and progress — captured, NOT applied

Available data (verified in parsers): XER `act_start_date`/`act_end_date`,
`remain_drtn_hr_cnt`; XML `<ActualStartDate>`/`<ActualFinishDate>`,
`<RemainingDuration>`; project `last_recalc_date` (XER) / `<DataDate>` (XML).

Implemented capture only:

- `remaining_duration` is stored **as declared**; it is never derived from
  planned duration or percent complete, and missing values are never inferred.
- The project data date is stored verbatim on `schedules`.

Not implemented (surfaced as `progress_not_applied` / `data_date_not_applied`
per upload):

- Status cutoff at the data date (activities starting after the data date must
  not schedule before it — this P6 rule is **known but unverified in detail**
  and is therefore not implemented).
- Actual-date anchoring of in-progress activities; percent-complete driven
  remaining work.
- **Retained logic vs progress override**: there is no reliable public
  documentation of the exact algorithm differences, so NEITHER is implemented
  and neither is claimed. Out-of-sequence progress is not detected.

## 6. Milestones and cycles (implemented per [S2])

- Zero-duration milestones participate in the network normally; XER `TT_Mile`
  cannot distinguish start vs finish milestones (documented parser
  limitation), XML type distinguishes them.
- Cycles are detected and reported as structured errors; the network is never
  silently reordered.

## 7. Unsupported / known differences summary

| Feature | State |
|---|---|
| Continuous-hours CPM (FS/SS/FF/SF, ±lags, floats, critical) | Implemented (internal deterministic) |
| Calendar-aware scheduling, holidays, exceptions | **Not implemented** — `clndr_data` proprietary |
| Multiple / per-activity calendars | Captured only, not applied |
| Constraints (all types) | Captured raw only, semantics unverified |
| Data-date cutoff, actual anchoring | Not implemented |
| Retained logic / progress override | Not implemented, not claimed |
| Non-hour lag units | Not verified; treated as hours only |
| Resource calendars, driving resources | Not implemented, no data captured |

## 8. Engine versioning

`CPM_ENGINE_VERSION` identifies the calculation semantics. The canonical
`schema_version` is 2 (Phase 5 additive capture fields). Both are stamped on
persistence and surfaced in API responses.

## 9. P6 parity validation — REQUIRED BEFORE ANY COMPATIBILITY CLAIM

No Primavera P6 installation is available in this environment. The following
reference cases must be generated **from real P6** before parity is claimed:

1. A 24h-calendar project and a 5×8h-calendar project with identical networks
   → compare ES/EF/LS/LF/TF per activity.
2. Each relationship type with positive, zero, and negative lag in both
   calendars.
3. Each constraint type (as exercised by real exports) on both passes.
4. In-progress projects at a data date with out-of-sequence progress
   (retained logic vs progress override).
5. Calendar exceptions/holidays crossing activity starts, finishes, and lags.

Until those comparisons exist, ScheduleIQ reports CPM output as
**internal deterministic scheduling results**, not P6-equivalent results.
