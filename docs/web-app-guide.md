# OrganIQ web app guide

OrganIQ shows how a website performs in Google Search and how that performance compares with market demand. This guide uses the foundit workspace: the property `https://www.foundit.in/`, the brand foundit, the category Jobs in India, and the competitors Naukri and Indeed.

Open the dashboard, sign in with the workspace account, and choose **foundit** in the property selector. The left navigation has three groups: **Analytics**, **Workspace**, and **Growth**.

## Read the dates before the numbers

Every analytics page uses the dates in **Filters**.

- **Latest 7 days** is the current period. The cards also show the four-week weekday average for those same dates.
- The line above the metrics names the comparison, for example **Comparing 2026-11-06 – 2026-12-03 with 2026-10-09 – 2026-11-05**. The second range is the previous period of the same length.
- **vs comparison** is the current number minus the earlier number. For clicks and impressions, a minus is a loss. For average position, a plus means the result moved down the page, which is worse. Position 1 is the top result.
- **pp** means percentage points. A click-through rate change from 7.1% to 4.8% is −2.3 pp.
- To choose your own comparison, open **Filters**, set **Compare with** to **Custom dates**, enter **Compare from** and **Compare through**, and apply the filters.

OrganIQ shows Search Console data through yesterday. The newest two or three days are fresh, preliminary data: Google may still revise them, usually upward, until it finalizes them about three days later. Reports flag these days, and OrganIQ re-reads them until they are final. Alerts and the morning brief wait for finalized days. If you select dates that are not stored yet, OrganIQ asks Search Console for the missing days and saves them. Days Google has no data for yet stay blank. A dash means the measurement is missing, not that the value is zero.

The four headline numbers are for the whole property. On a recent 28-day window, foundit had about 262,000 organic clicks and 9.2 million impressions, a click-through rate near 2.8%, and an average position near 11. The comparison period had more clicks, more impressions, and a better average position.

## Analytics

### Executive overview

**What it means.** The weekly picture for the whole site: clicks, impressions, click-through rate, and average position, plus the actions that deserve attention first.

**foundit example.** The overview is where you see that foundit lost about 102,000 clicks against the previous 28 days, while impressions also fell and average position moved from about 7.6 to 11.2. That is a site-wide visibility decline, not a single broken page.

**How to use it.**

1. Read the comparison line so you know both date ranges.
2. Read the four metrics. Look at impressions and position before you explain a click loss. Fewer appearances, or appearances further down the page, usually explain fewer clicks.
3. Use **Recommended actions** for the first items to review. Open **Insights & alerts** for the full list.
4. **Business insights** can generate a written brief for the same dates. The brief is unreviewed model output. It stays stored with the evidence used to produce it.

### Keyword intelligence

**What it means.** One row per search query. It shows how often foundit appeared for that query, how often people clicked, the click-through rate, the average position, and the change versus the comparison period.

**foundit example.** The query `best job portals in india` sent 115 clicks to `https://www.foundit.in/` in the latest 28 days, down from 239 clicks in the previous 28 days. Impressions fell from 3,348 to 2,392, click-through rate fell from 7.1% to 4.8%, and average position moved from 2.7 to 4.7.

**How to use it.**

1. Sort your attention toward queries with a large click drop or a position that moved from the top of page one toward the middle.
2. Use **Query contains** in Filters when you want one theme, such as `naukri` or `foundit`.
3. Use **Branded** to see searches that contain the brand name, and **Non-branded** for the rest. `foundit` is branded. `best job portals in india` is non-branded.
4. Open a query and note its landing page before you recommend a content change.

### Content & pages

**What it means.** The same measures as Keyword intelligence, grouped by landing page instead of query.

**foundit example.** The homepage `https://www.foundit.in/` is the page that received the clicks for `best job portals in india`. Job detail URLs under `/job/` and search URLs under `/search/` are the two saved sections for the rest of the site.

**How to use it.**

1. Find pages that lost clicks or that rank just beyond the first page.
2. Check whether one page is the only URL earning clicks for an important query.
3. Use **Page URL contains**, for example `/job/`, to limit the table to one part of the site.
4. Treat this as the page list for a content review. The Opportunity centre turns the same evidence into recommended actions.

### Market demand

**What it means.** Share of search for the brand and its competitors. The numbers come from the planning service, not from foundit’s Search Console. They estimate how demand splits across brands. They are not Naukri’s or Indeed’s private click counts.

**foundit example.** For Jobs in India, a stored national snapshot shows Naukri at about 62.9% share and 2.74 million estimated searches, Indeed at about 34.5% and 1.50 million, and foundit at about 2.6% and 113,000. The geography menu also has the city breakdowns that were requested, including Delhi and Mumbai.

**How to use it.**

1. Stay on **India** for the national picture, then switch the geography menu for a city.
2. Read share and estimated searches as market demand for the brand seed (`naukri`, `indeed`, `foundit`).
3. Do not subtract foundit’s Google clicks from those estimated searches and call the difference lost traffic. The two sources cover different things and different periods.
4. Use Keyword intelligence if you need foundit’s own clicks and position for a competitor query such as `naukri`.

## Workspace

### Sections

**What it means.** A saved set of URLs so you can measure one part of foundit instead of the whole property. Saving the same name again creates a new version. Older versions stay attached to past work.

**foundit example.** Two sections are already saved: **Job detail pages** for URLs beginning with `/job/`, and **Search landing pages** for URLs beginning with `/search/`. A launch list that must stay frozen is saved as a **Frozen tagged cohort**, one full URL per line.

**How to use it.**

1. Read **Section comparisons** for clicks, impressions, click-through rate, position, and click change in the dates you selected.
2. Click a section name to open the overview limited to those URLs.
3. To add a section, choose a membership rule:
   - **URL prefix** for everything under a path, such as `/job/`.
   - **Exact URL list** for specific URLs.
   - **URL regex** for a pattern.
   - **Frozen tagged cohort** for a launch list that must not change later.
4. Add a parent only when a page must match both the parent and the child.

### Initiatives

**What it means.** A dated record of what changed: a release, a sitemap submission, a content update, an experiment, a launch, or a note. A launch can name the section that changed and a comparison cohort that did not.

**foundit example.** The workspace has imported dated sitemap submissions from Search Console. A sitemap date is the day Google received the sitemap, in Pacific time. It is not automatically the day a feature launched. A real launch still needs the release date, the goal, the launched URLs, and a control list if one exists.

**How to use it.**

1. Click **Import GSC sitemap submissions** to add submission dates that are not already on the timeline.
2. Use **Add an event** for a release or content change. Set the Pacific source date, the type, the affected section, and, for a launch, the comparison cohort.
3. Open **Launch dashboard** to see the affected pages from that date forward. Open **Comparison cohort** for the control group.
4. After you have looked at the before-and-after clicks, record the outcome in your own words.

### Monitoring and brief

**What it means.** The morning list of what needs a person today, plus the rules that raise those alerts. A rule compares the site, or one section, with earlier matching weekdays. It can watch clicks, impressions, click-through rate, or position.

**foundit example.** The morning brief for the foundit workspace summarizes open issues, weekday movement, and the next action. A saved mobile view of job detail pages showed 960 reported clicks on 30 November, about 191 below the average of the four preceding Mondays.

**How to use it.**

1. Read the brief before you open individual alerts.
2. Assign an owner, snooze an alert with a reason and a return date, or dismiss it with a reason. A dismissal is a decision, not a deletion of the history.
3. Add a rule only after you know the normal size of a daily move. A threshold that is too sensitive will fire on ordinary weekday noise.
4. Use **Evaluate rules and refresh brief** after a data refresh if you need the list updated before the next scheduled run.

### Ask organIQ

**What it means.** A place to ask one question about the dates and section you have selected. The answer is built from the stored search evidence. You can keep the investigation local or explicitly send it to the model. The model path includes the question and the relevant page, query, and note text. It does not replace the measured numbers.

**foundit example.** A useful question is: “Why did mobile clicks on job detail pages fall on 30 November?” Choose the click-decline playbook, keep the section set to Job detail pages, and keep the device set to mobile. The result should name the comparison windows, the click change, and the queries or URLs that contributed.

**How to use it.**

1. Set the dates, device, and section before you ask. The question uses that scope.
2. Pick a playbook when you know the kind of problem: click decline, click-through-rate decline, ranking movement, a section launch, or discovery.
3. Read the measured change first. Then read the possible explanation and the next check.
4. Save the investigation if someone else needs to review the same evidence.

### Website Brain

**What it means.** The decision log. After an investigation, a person records what they concluded: the verdict, the cause, the action, the owner, and when to check whether it worked. Later questions can reuse the latest verdict for the same kind of issue.

**foundit example.** The traffic drop on `best job portals in india` is an investigation until someone writes a verdict. A completed entry would say whether the cause was weaker demand, a worse rank, or a page change, who will check the homepage title and internal links, and the date to measure the query again.

**How to use it.**

1. Open the finding you reviewed.
2. Record the verdict in plain language. Do not leave the model’s suggestion as the decision.
3. Add the owner and the date you will look again.
4. When you return, record the outcome. The history keeps the earlier verdict.

### Saved views

**What it means.** A bookmark of the module, dates, filters, and metric order you use often. A shared link opens only for members of the same client.

**foundit example.** **Mobile job detail weekday comparison** opens the mobile report for the Job detail pages section and compares that day with the four preceding matching weekdays.

**How to use it.**

1. Set the filters on the report you want to keep.
2. Open **Saved views** and save the selection. Name it for the decision, not for the date alone.
3. Send the shared link to another foundit workspace member.
4. Open the view again after a data refresh. The dates stay as saved. Change them in Filters if you need a new window.

### Settings

**What it means.** The health of the data and the people who can see it. It shows the latest imported day, missing dates, days that hit the detail-row limit, and the recent import jobs. It also shows members and roles.

**foundit example.** If the latest imported day is 3 December, a report through 7 December will cover only the stored days. Settings is where you confirm that gap before you tell a manager the month is incomplete.

**How to use it.**

1. Check the latest source date before a meeting.
2. Read missing dates and job errors before you treat a dash as a real zero.
3. Admins invite a named user, change a role, or revoke access. Viewers can read. Analysts can work with the reports. Admins manage access and imports.
4. Use the audit history when you need to know who changed a rule, a section, or an invitation.

## Growth

### Opportunity centre

**What it means.** A prioritized list of things to do. Each card has a priority, a category, the evidence, a next action, an effort, and a confidence. Priority follows the size of the evidence. High means look at it before the medium and low cards. Effort and confidence describe the recommended action. They do not prove the cause.

**foundit example.** **Investigate a traffic decline** for `best job portals in india` and `https://www.foundit.in/` is High priority and Keyword. The evidence is the click loss versus the previous period. The next action is to check demand, ranking, and whether the homepage is still the page Google shows, before anyone rewrites the page. Effort and confidence are both Medium.

**How to use it.**

1. Filter to **High** priority when you only have time for a short review.
2. Read the evidence sentence before the next action. The action is a check, not an order to publish new copy.
3. Use the category to send the card to the right person: Keyword, Content, Overlap, or Market.
4. Open Keyword intelligence or Content & pages for the same dates if you need the full table behind one card.

### Traffic forecasting

**What it means.** A calculator for one change at a time. It estimates extra clicks if click-through rate improved, or if queries moved into a better position band. The seven-day figure is the recent weekly average of clicks. It assumes that average continues. It is not a promise of revenue.

**foundit example.** If the homepage query above moved back toward its earlier position, the ranking scenario estimates additional clicks from the impressions it already has. Leave the other scenario at zero so you do not mix two changes in one number.

**How to use it.**

1. Change only **CTR improvement** or only **Ranking improvement**.
2. Read the sentence under the number. It states the assumption.
3. Do not present the result as a target. Present it as the size of the opportunity if that one change happened and impressions stayed the same.

### Insights & alerts

**What it means.** The longer list of changes: click drops, click-through-rate drops, ranking moves, and growing queries. The same cards also appear, in shorter form, on the overview and in the Opportunity centre.

**foundit example.** The homepage query decline appears here with the same evidence you would quote in a meeting: fewer clicks than the comparison period, on one query, landing on the homepage.

**How to use it.**

1. Start with High priority.
2. For a decline, check three causes in this order: fewer searches, a worse position, and a different or missing landing page.
3. Pair the alert with an initiative if a release or content change happened in the same dates.
4. After the check, record the decision in Website Brain so the next brief does not treat an old conclusion as a new surprise.

## A weekly foundit review

1. In **Settings**, confirm the latest imported day.
2. On **Executive overview**, read both date ranges and the four metrics.
3. On **Opportunity centre**, take the High priority cards. For foundit, start with large non-branded losses such as `best job portals in india`.
4. On **Sections**, check Job detail pages and Search landing pages. Open a section before you judge the whole site by the homepage.
5. On **Initiatives**, see whether a launch or sitemap submission sits inside the comparison window.
6. On **Market demand**, note whether the conversation is about foundit’s Google clicks or about brand demand versus Naukri and Indeed. Keep those two stories separate.
7. Record any decision in **Website Brain**, and save the filter setup in **Saved views** if the same review will happen next week.
