# FoundIt daily view acceptance report

**13 December 2026 · Local OrganIQ app · Signed-in FoundIt workspace**

**37 product checks. 11 passed, 11 partially matched and 15 were missing.**

OrganIQ can show how much search traffic changed, which URLs contributed, and the evidence behind a saved investigation. The biggest gap on Today is the weekly decision the mockup supports. A user must switch comparisons manually, sees two configured sections, and cannot compare lost traffic with applications or distinguish lower search demand from lower rankings.

## Test conditions

I compared the current working tree with all 10 pages of the [FoundIt mockup](../organIQ%20for%20FoundIt%20daily%20view%20mockup.pdf). Pages 9 and 10 form one Competitors view. I used the PDF's labels, calculations and user actions as acceptance criteria. Its example counts, client events and dates are illustrative.

I signed in through Chromium at a 1440 × 1000 desktop viewport, opened the views through the sidebar, changed the reporting period and comparison, drilled into a section, and reopened a saved investigation. The live workspace reported complete data for November 27–December 3. Record creation, outcome changes and alert closure were tested with isolated Django data. Live source imports, external AI generation, background delivery and production deployment were outside this run.

**Pass** means the specified check worked. **Partial** means a named part of the workflow worked and the observed result identifies the gap. **Missing** means the expected capability was unavailable on the tested screen or the behavior contradicted the mockup. Each row is one product check. The automated checks below exercise some of the same requirements at the API level.

## Today and site sections

| ID · PDF page | Test action and expected result | Result | Observed evidence |
|---|---|---|---|
| 01 · p1 | Sign in to FoundIt. Today should identify the selected property and open the daily dashboard. | Pass | The app opened Today with the FoundIt account and the foundit.in property selected. |
| 02 · p1 | Open Today with fresh browser state. It should start on the last seven complete days. | Missing | The default was “Latest 28 days”, November 6–December 3, with 28/28 days synced. |
| 03 · p1 | Select Filters → Trailing 7 days → Apply. Expect seven complete stored days and the preceding seven-day comparison. | Pass | The app showed November 27–December 3, 7/7 days, compared with November 20–26. |
| 04 · p1 | Read the seven-day clicks, impressions and CTR. Divide clicks by impressions and verify the displayed CTR and its change unit. | Pass | 60,460 ÷ 2,381,363 rounds to 2.54%. CTR change displayed as −0.28 percentage points. |
| 05 · p1 | Compare weekly clicks with both the previous week and the four-week weekday average on the same card. Expect two percentage changes. | Partial | Changing the filter switched the click delta from +2,804 to −9,307.75. The two baselines reverse the direction of the headline. The card shows one absolute delta at a time. |
| 06 · p1 | Check how current the figures are. Expect a visible source-through date and a warning for stale data. | Pass | Morning brief gave GSC through December 3, its preparation date, and a stale-source warning. The workspace also displayed a queue-unavailable message. |
| 07 · p1 | Open Today at desktop width. Expect a question field near the top and a KPI row before the trend chart, as in the mockup. | Partial | Sidebar navigation, KPI cards and chart are present. The first screen is dominated by filters, the morning brief and notices. Ask organIQ is in the sidebar, and average position occupies the applications card's slot. |
| 08 · pp1–2 | Read the last 90 days of clicks as three seven-day moving averages for listings, jobs and Career Guide, with event markers. | Partial | Search performance draws one daily metric over the selected window. Dated markers are supported and passed a fixture check. The simultaneous three-section, smoothed 90-day chart is absent. |
| 09 · p1 | Reconcile the weekly click change by section and by demand, rankings and CTR. | Partial | The app split +2,804 clicks into +9,020 from impressions and −6,216 from CTR. It also lists section deltas and warns that sections can overlap. The impression change has no separate demand/ranking attribution. |
| 10 · p1 | Inspect Biggest losses. Expect each affected cluster, click loss, likely cause and next check in the same row. | Partial | Biggest page movements lists individual URLs with click losses and switches to Top clicks. The loss list lacks cluster-level causes and next checks. |
| 11 · pp1–2 | Open Conversions (GA4). Expect applications and a section table comparing organic sessions with applications. | Missing | Today and Conversions explicitly say GA4 is disconnected. Neither surface supplies the requested counts or trends. |
| 12 · pp1–2 | Open Crawl & vitals. Expect Googlebot error rate and history, soft 404s, duplicate canonical counts and dated sitemap failures. | Missing | The screen explains the missing sources. Sitemap submission events can be logged elsewhere. The requested health counters and error trend are absent. |
| 13 · pp1–2 | Compare weekly mobile LCP, INP and CLS for listing, job and article templates. | Missing | The app says Chrome field data is disconnected. No template measurements or threshold states appeared. |
| 14 · p2 | Open Site sections and drill into Search landing pages. Verify the scoped totals match the section row. | Pass | The row showed 16,348 clicks and 259,457 impressions for November 6–December 3. The scoped report returned exactly those totals. |
| 15 · p2 | Switch among Search pages, Job pages and Career Guide and inspect listing-specific rank buckets, cluster verdicts and listing health. | Partial | Search landing pages and Job detail pages are configured. Career Guide was absent from this workspace. The section opens a filtered dashboard without the mockup's page-one/page-two distribution, cluster verdicts or listing health panel. |

## Recommendations, Ask organIQ and Brain

| ID · PDF page | Test action and expected result | Result | Observed evidence |
|---|---|---|---|
| 16 · p3 | Log a dated initiative, identify changed and control pages, then reopen its impact and record an outcome. | Pass | The live tracker provides the form. In the isolated API test, changed-page clicks moved from 140 to 70, control clicks stayed at 35, and the saved outcome was returned on reread. |
| 17 · p3 | Inspect a recommendation's lifecycle. Expect shared/live dates, waiting-for-dev state, a verdict due after 28 days and an update-window flag. | Partial | Initiatives have a date, scope, optional control and manual outcome. Impact uses the available interval since launch. The tracker lacks the mockup's separate dates, automatic day-28 verdict and update-confounded verdict flag. The live workspace had 24 annotations and zero initiatives. |
| 18 · p3 | Open the tracker and look for worked/no-effect/hurt totals and patterns by recommendation type with a confidence warning. | Missing | The screen offers launches and annotations. It has no verdict scoreboard or pattern summary by type. |
| 19 · p4 | Open a saved investigation and inspect its evidence. Expect source, selected scope, comparison windows, affected pages and next check. | Pass | A saved mobile Job detail pages case opened with Google Search Console as source, four comparison dates, five affected pages and a next check. An existing isolated test also generated a scoped answer with a known −80 click change. |
| 20 · p4 | Ask why a section lost clicks. Expect quantified demand/rank/CTR shares, ranked causes, ruled-out causes and next checks. | Partial | A saved answer had measured changes, grouped evidence, a hypothesis, confidence, missing evidence and a next check. The answer format lacks a measured three-way cause split and a structured ruled-out list. |
| 21 · p4 | Act on an answer. Expect save investigation, create alert, add to report, teach a correction and contextual follow-ups. | Partial | Cases are saved and a specialist can review a case in Brain. The answer view lacks the create-alert, add-to-report and follow-up actions shown in the PDF. |
| 22 · p5 | Review a finding, correct the verdict and check what a later scoped investigation can retrieve. | Pass | The FoundIt Brain has a review form. The isolated workspace test saved a confirmed verdict, superseded it with a rejection, preserved the history and withheld the rejected cause from the later answer. |
| 23 · p5 | Teach Brain a free-text event or standing client rule. Preview the interpreted type, date and scope, edit, approve, then apply it across features. | Missing | Brain accepts reviews of investigations. There is no general teaching form, interpretation preview or standing-rule library with enforcement across charts, alerts and recommendations. |

## Keywords and alerts

| ID · PDF page | Test action and expected result | Result | Observed evidence |
|---|---|---|---|
| 24 · p6 | Open Keywords and inspect a tracked query's captured impressions, clicks and position. | Pass | The 28-day table contained 29,201 query results. “work from home jobs” showed 382 clicks, 12,207 impressions and position 6.7. The screen disclosed the detailed-row cap. |
| 25 · p6 | View 24 months of India Keyword Planner demand beside GSC impressions. Expect deduplicated clusters, visibility, click share, traffic value and city comparisons. | Missing | Keywords explicitly discloses the disconnected Google Ads source. The table is query-level GSC performance. There is no monthly cluster or city-level demand-versus-visibility view. |
| 26 · p6 | Check where paid ads overlap top organic rankings or convert while organic visibility is weak. | Missing | The Keywords screen has no paid-spend, paid conversions or paid/organic overlap report. |
| 27 · p7 | Create a scoped click-loss rule with persistence, minimum volume and severity. Trigger it on successive qualifying days. Expect a single alert with evidence. | Pass | The live form contains these controls. The isolated monitoring test rejected a low-volume signal and kept repeated qualifying days on one alert. |
| 28 · p7 | Resolve an alert without entering what happened. Expect closure to be rejected until a note is supplied. | Missing | In the isolated API, posting only the alert ID and resolved status returned HTTP 201. The stored alert was resolved with a zero-length reason. Dismissal does require a reason. |
| 29 · p7 | Inspect an overdue unacknowledged alert. Expect an acknowledgement deadline, reminders, escalation and median time to acknowledge. | Missing | Alert history supports status and owner. The rule and event forms have no acknowledgement deadline or escalation chain. The screen has no acknowledgement-time summary. |
| 30 · p7 | Describe a rule in plain language. Expect editable interpreted fields, a 90-day backtest, demand suppression and suggested rules to enable. | Missing | The creation form takes structured fields. No interpretation preview, historical firing dates, demand-suppression control or suggested-rule cards appeared. |

## Opportunities and competitors

| ID · PDF page | Test action and expected result | Result | Observed evidence |
|---|---|---|---|
| 31 · p8 | Open a low-CTR opportunity. Expect its measured CTR, a FoundIt benchmark, an action, effort, confidence and estimated gain. | Pass | A live card showed 1,538 impressions, 0.13% CTR, 21.75% for position-band peers, a snippet review action, low effort, medium confidence and an estimated 333 additional clicks for the selected period. |
| 32 · p8 | Inspect the opportunity ranking and return. Expect clicks at stake × confidence ÷ effort and monthly return ranges informed by demand and verdicts. | Partial | The app ranks actionable rows and exposes effort, priority and impact. Its score uses CTR gap, impressions and proximity to page one. The cards give period point estimates and do not supply the mockup's monthly return ranges or verdict-derived confidence. |
| 33 · p8 | Apply a client exclusion, inspect blocked opportunities and send an allowed play to Recommendations. | Missing | Opportunity cards offer evidence and next actions. They have no Brain rule check, blocked list or send-to-tracker control. |
| 34 · p8 | Inspect a build-out or seasonal play. Expect missing pages ranked by demand, evidence of cluster growth and a timing recommendation. | Missing | The filters offer Keyword, Content, Overlap and Market. The requested cluster expansion and seasonal dossiers are absent. |
| 35 · p9 | Open Competitors. Expect an India competitor comparison with calibrated traffic ranges and monthly checks against FoundIt's actuals. | Partial | The app showed an India Share of Search snapshot for Naukri, Indeed and FoundIt, with Delhi and Mumbai available. Semrush and Similarweb were marked disconnected. There were no calibrated traffic ranges or tool-accuracy checks. |
| 36 · pp9–10 | Inspect a competitor folder that gained rankings. Expect weekly page snapshots, changed content and the share of lost positions each rival took. | Missing | The market screen reports brand search shares. It has no folder snapshots, change attribution or lost-position ownership table. |
| 37 · pp9–10 | Inspect AI visibility. Expect per-engine mention shares, missed prompts/citations and AI referral visits. | Missing | The screen explicitly marked competitor AI answers and visits disconnected. No engine, prompt or referral breakdown appeared. |

## Automated verification

The [15 new Django tests](../backend/intelligence/test_foundit_mockup.py) use 35 complete synthetic days and exercise authenticated API endpoints. They cover seven-day coverage, property totals, weighted CTR, previous-week change, CTR percentage points, the four-week average, section scope, section contributions, page losses, keyword metrics, dated markers, launch controls, outcome persistence, source freshness and missing dates. All 15 passed. The fixtures deliberately give the four prior weeks different traffic so an implementation using only the previous week would fail.

Run the new checks from the repository root.

```sh
backend/.venv/bin/python backend/manage.py test intelligence.test_foundit_mockup
```

The combined run had **44 passes, one failure and six errors across 51 tests**. All seven unsuccessful tests reproduced in the pre-existing suite before the new tests were added (29 of 36 passed). Five period-insight tests stopped during setup because the overview response lacked `insight_signature`. The missing-day test received a response without `comparable`. The authenticated overview test expected HTTP 200 and received 503. The report endpoint attempts a Search Console fetch when requested dates are missing locally. These results leave the affected paths unverified under offline fixture conditions. The signed-in FoundIt browser run did return HTTP 200 for overview reports using stored dates.

Related implementation and fixture evidence is in [the report components](../frontend/components/Reports.tsx), [workspace screens](../frontend/components/Workspace.tsx), [report API](../backend/intelligence/api.py), [analytics calculations](../backend/intelligence/analytics.py), [workspace API](../backend/intelligence/workspace_api.py) and [workspace integration tests](../backend/intelligence/test_workspace.py).
