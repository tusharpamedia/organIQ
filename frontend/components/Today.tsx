"use client";
import { type ReactNode } from "react";
import { askOrganiq, type Driver, type Report, type Site } from "../lib/data";
import { pace, useGa4 } from "./Ga4";
import { VitalCell, measuredPage, useVitals } from "./Vitals";
import { useResource, type Rec, type Sitemaps } from "./hooks";
import {
  Card,
  Chip,
  Empty,
  Kpi,
  Lbl,
  Legend,
  LineChart,
  Row,
  SERIES,
  SPLIT,
  SplitBar,
  compact,
  day,
  path,
  slug,
  pct,
  rolling,
  sign,
  signed,
  span,
  tone,
  whole,
  Page,
  type Marker,
  type Tone,
} from "./ui";

const STATUS: [string, Tone][] = [
  ["Sustained", "red"],
  ["Early", "amber"],
  ["Down", "orange"],
  ["Growing", "blue"],
];
export const statusTone = (status: string): Tone =>
  STATUS.find(([prefix]) => status.startsWith(prefix))?.[1] || "grey";
export const VERDICT: Record<string, [string, Tone]> = {
  worked: ["Worked", "green"],
  none: ["No effect", "grey"],
  hurt: ["Hurt", "red"],
  unmeasured: ["Not measurable", "grey"],
  measuring: ["Measuring", "blue"],
  waiting: ["Waiting for dev", "amber"],
  scheduled: ["Scheduled", "outline"],
};
const PARTS = [
  ["demand", "fewer searches", "more searches"],
  ["rankings", "lower rankings", "higher rankings"],
  ["ctr", "a lower CTR at the same rank", "a higher CTR at the same rank"],
] as const;

function mainCause(d: Driver) {
  if (!d.split || !d.change) return "";
  const direction = Math.sign(d.change);
  const aligned = PARTS.map(([key, down, up]) => ({
    value: d.split![key] * direction,
    text: direction < 0 ? down : up,
  })).sort((a, b) => b.value - a.value)[0];
  return aligned.value > 0 ? `, mostly from ${aligned.text}` : "";
}
const fraction = (value: number | null | undefined) =>
  value == null ? null : sign(value) + Math.abs(value * 100).toFixed(1) + "%";

export function Today({
  r,
  site,
  params,
  kpis,
  navigate,
  tools,
  notices,
  insights,
}: {
  r: Report;
  site: Site;
  params: string;
  kpis: string[];
  navigate: (id: string) => void;
  tools: ReactNode;
  notices?: ReactNode;
  insights?: ReactNode;
}) {
  const ga4 = useGa4(site.id, params);
  const vitals = useVitals(site.id);
  const maps = useResource<Sitemaps>(site.id, "sitemaps");
  const recs = useResource<Rec[]>(site.id, "recommendations");
  const previous = r.baselines?.find((b) => b.comparison === "previous");
  const weekday = r.baselines?.find((b) => b.comparison === "weekday");
  const n = r.days;
  const fresh = r.preliminary_days?.length || 0;

  const cards = (["clicks", "impressions", "ctr", "position"] as const)
    .filter((key) => kpis.includes(key))
    .map((key) => {
      const value = r.metrics[key];
      const a = previous?.comparable ? previous.changes[key] : null;
      const b = weekday?.comparable ? weekday.changes[key] : null;
      const lower = key === "position";
      if (key === "clicks" || key === "impressions")
        return (
          <Kpi
            key={key}
            label={`${key === "clicks" ? "Clicks" : "Impressions"} · ${n} days`}
            value={value}
            delta={
              a == null || value == null
                ? "No comparison period stored"
                : `${pct(a, value - a)} vs prev ${n} days`
            }
            deltaClass={tone(a)}
            note={
              b != null && value != null
                ? `${pct(b, value - b)} vs 4-week weekday avg`
                : undefined
            }
          />
        );
      const unit = key === "ctr" ? " pp" : "";
      const steady =
        a != null && value != null && Math.abs(a) < 0.05 * Math.abs(value - a);
      return (
        <Kpi
          key={key}
          label={key === "ctr" ? "Click-through rate" : "Average position"}
          value={value}
          format={(v) => (key === "ctr" ? v.toFixed(2) + "%" : v.toFixed(1))}
          delta={
            a == null
              ? "No comparison period stored"
              : `${signed(a, key === "ctr" ? 2 : 1)}${unit} vs prev ${n} days`
          }
          deltaClass={tone(a, lower)}
          note={
            steady
              ? "Within normal range"
              : b != null
                ? `${signed(b, key === "ctr" ? 2 : 1)}${unit} vs 4-week weekday avg`
                : undefined
          }
        />
      );
    });

  // 90-day trend: seven-day average of each section's daily clicks.
  const trends = [...(r.section_trends || [])].sort(
    (a, b) =>
      b.points.reduce((s, p) => s + (p.clicks || 0), 0) -
      a.points.reduce((s, p) => s + (p.clicks || 0), 0),
  );
  const dates = (trends[0]?.points || []).slice(-90).map((p) => p.date);
  const series = trends.map((t, i) => ({
    name: t.name,
    color: SERIES[i % SERIES.length],
    values: rolling(t.points.map((p) => p.clicks)).slice(-90),
  }));
  const markers: Marker[] = (r.trend_markers || [])
    .map((m) => ({ ...m, index: dates.indexOf(m.day) }))
    .filter((m) => m.index >= 0)
    .slice(-4)
    .map((m) =>
      m.kind === "update"
        ? {
            index: m.index,
            color: "#6D28D9",
            label: `${m.title} · ${day(m.day)} · from organIQ Brain`,
          }
        : m.kind === "sitemap"
          ? { index: m.index, color: "#4B5563", label: `Sitemap submitted · ${day(m.day)}` }
          : { index: m.index, color: "#1D4ED8", label: `Rec: ${m.title} · ${day(m.day)}` },
    );
  const story = series
    .map((s) => {
      const last = s.values[s.values.length - 1];
      const before = s.values[s.values.length - 29];
      if (!s.values.some((v) => v))
        return `${s.name} has no page rows in Search Console`;
      if (last == null || !before) return "";
      const move = (100 * (last - before)) / before;
      return Math.abs(move) < 5
        ? `${s.name} is flat over four weeks`
        : `${s.name} is ${move < 0 ? "down" : "up"} ${Math.abs(move).toFixed(0)}% over four weeks`;
    })
    .filter(Boolean)
    .join(". ");

  const drivers = r.drivers || [];
  const lead = drivers.find((d) => d.change);
  const net = previous?.comparable ? r.changes.clicks : null;
  const covered = drivers.reduce((s, d) => s + d.clicks, 0);
  const live = (recs.data || []).filter((x) => x.live && x.state !== "scheduled");
  const due = live.filter((x) => x.state === "measuring" && (x.live_days || 0) >= 21);
  const judged = live.find((x) => ["worked", "none", "hurt"].includes(x.state));
  const lossCols = "minmax(0,2fr) minmax(0,.8fr) minmax(0,1.6fr) minmax(0,2fr)";
  const driverCols = "minmax(0,2.2fr) minmax(0,1fr) minmax(0,1fr) minmax(0,2.4fr)";
  const maplist = maps.data?.sitemaps || [];
  const broken = maplist.filter((m) => Number(m.errors) > 0);
  const latestRead = [...maplist]
    .filter((m) => m.lastDownloaded)
    .sort((a, b) => b.lastDownloaded!.localeCompare(a.lastDownloaded!))[0];

  return (
    <Page
      title="Today"
      sub={
        <>
          Last {n} days: {span(r.start, r.end)} · vs previous {n} days and the
          4-week same-weekday average · GSC data through {day(r.end)} (Pacific
          time)
          {fresh ? ` · the latest ${fresh} ${fresh === 1 ? "day is" : "days are"} preliminary` : ""}
        </>
      }
      actions={tools}
      notices={notices}
    >
      {askOrganiq && (
        <form
          className="dq-ask dq-reveal"
          aria-label="Ask organIQ"
          onSubmit={(e) => {
            e.preventDefault();
            const q = String(new FormData(e.currentTarget).get("q") || "").trim();
            if (q) sessionStorage.setItem("organiq-ask", q);
            navigate("investigations");
          }}
        >
          <label htmlFor="ask-today">Ask organIQ</label>
          <input
            id="ask-today"
            name="q"
            type="text"
            placeholder={`Why did ${trends[0]?.name || "clicks"} change this week? Is it rankings?`}
          />
          <button className="dq-btn indigo">Ask</button>
        </form>
      )}

      <section aria-label="Headline numbers" className="dq-grid">
        {cards}
        <Kpi
          label="Organic applications (GA4)"
          value={ga4.data?.connected ? ga4.data.applications : null}
          format={whole}
          loading={ga4.isLoading}
          delta={
            ga4.data?.connected
              ? ga4.data.applications_change == null
                ? "No comparison period"
                : `${fraction(ga4.data.applications_change)} vs prev ${n} days`
              : ga4.isLoading
                ? undefined
                : "Google Analytics not available"
          }
          deltaClass={
            ga4.data?.connected ? tone(ga4.data.applications_change) : "dq-flat"
          }
          note={
            ga4.data?.connected
              ? pace(
                  ga4.data.applications_change,
                  net != null && r.metrics.clicks ? net / (r.metrics.clicks - net) : null,
                )
              : ga4.error?.message || ga4.data?.detail
          }
        />
      </section>

      <Card label="90-day trend">
        <div className="dq-between">
          <h2>Clicks, 7-day average, last 90 days</h2>
          <Legend line items={series.map((s) => [s.color, s.name])} />
        </div>
        <p className="dq-lede">
          {story
            ? story + "."
            : "Save site sections to compare their click trends here."}
        </p>
        {series.length ? (
          <LineChart
            series={series}
            labels={dates.map((d) => day(d))}
            markers={markers}
            label={"Line chart of daily clicks by site section. " + story}
          />
        ) : (
          <Empty>No saved sections yet.</Empty>
        )}
        {r.truncated && series.length > 0 && (
          <p className="dq-foot" style={{ margin: "8px 0 0" }}>
            Sections are built from the page rows Search Console reports, which
            are capped each day, so they add up to less than site clicks.
          </p>
        )}
      </Card>

      <Card label="Where the change came from">
        <h2>
          Where this {n === 7 ? "week" : "period"}’s change came from
        </h2>
        <p className="dq-lede" style={{ marginBottom: 4 }}>
          {net == null
            ? "A complete comparison period is not stored for these dates."
            : `Net ${signed(net)} clicks vs previous ${n} days.`}{" "}
          {lead &&
            `${lead.name} moved most (${signed(lead.change)})${mainCause(lead)}.`}{" "}
          {r.metrics.clicks && drivers.length
            ? `Sections with reported page rows cover ${((100 * covered) / r.metrics.clicks).toFixed(0)}% of site clicks.`
            : ""}
        </p>
        <div className="dq-rows">
          <Row head cols={driverCols}>
            <span>Section</span>
            <span>Clicks {n}d</span>
            <span>Change</span>
            <span>Why: demand · rankings · CTR</span>
          </Row>
          {drivers.map((d) => (
            <Row key={d.id} cols={driverCols} onClick={() => navigate("section-" + d.id)}>
              <span className="dq-strong">
                {d.name}{" "}
                <span style={{ marginLeft: 6 }}>
                  <Chip tone={statusTone(d.status)}>{d.status}</Chip>
                </span>
              </span>
              <span className="dq-num">{compact(d.clicks)}</span>
              <span className={"dq-num dq-strong " + tone(d.change)}>
                {signed(d.change)}
              </span>
              {d.split && d.split.matched ? (
                <SplitBar
                  title={`Search demand ${signed(d.split.demand)} · Rankings ${signed(d.split.rankings)} · CTR at same rank ${signed(d.split.ctr)} clicks, from ${whole(d.split.matched)} queries reported in both periods`}
                  parts={[
                    { value: d.split.demand, color: SPLIT.demand },
                    { value: d.split.rankings, color: SPLIT.rankings },
                    { value: d.split.ctr, color: SPLIT.ctr },
                  ]}
                />
              ) : (
                <span className="dq-note">No queries reported in both periods</span>
              )}
            </Row>
          ))}
        </div>
        {!drivers.length && <Empty>No saved sections to compare yet.</Empty>}
        <Legend
          items={[
            [SPLIT.demand, "Search demand"],
            [SPLIT.rankings, "Rankings"],
            [SPLIT.ctr, "CTR at same rank"],
          ]}
        />
      </Card>

      <Card label="Top losses">
        <h2 style={{ marginBottom: 4 }}>
          Biggest losses this {n === 7 ? "week" : "period"}
        </h2>
        <div className="dq-rows">
          <Row head cols={lossCols}>
            <span>Where</span>
            <span>Clicks lost</span>
            <span>Likely cause</span>
            <span>Next check</span>
          </Row>
          {(r.losses || []).map((l) => (
            <Row key={l.name} cols={lossCols}>
              <span title={l.name}>
                <b>
                  {l.section ? l.section + " · " : ""}
                  {slug(l.name)}
                </b>
                <span className="sub">
                  {l.query ? `Top query: ${l.query}` : path(l.name)}
                </span>
              </span>
              <span className="dq-num dq-strong dq-down">{signed(l.delta)}</span>
              <span>{l.cause}</span>
              <span>{l.check}</span>
            </Row>
          ))}
        </div>
        {!r.losses?.length && (
          <Empty>No page lost clicks against the comparison period.</Empty>
        )}
      </Card>

      <div className="dq-grid wide">
        <Card id="crawl" label="Crawl and indexing" lift>
          <Lbl>Crawl &amp; indexing</Lbl>
          {maps.isLoading ? (
            <div className="dq-kpi-value small">…</div>
          ) : maps.data?.connected ? (
            <>
              <div className="dq-kpi-value small">{whole(maplist.length)}</div>
              <div className="dq-note">
                sitemaps on file with Google (Search Console)
              </div>
              <div
                className={"dq-kpi-delta " + (broken.length ? "dq-crit" : "dq-up")}
              >
                {broken.length
                  ? `${broken.length} with errors`
                  : "None reporting errors"}
              </div>
              <div className="dq-stack dq-divide">
                {latestRead && (
                  <span>
                    Last read: {path(latestRead.path)} ·{" "}
                    {day(latestRead.lastDownloaded)}
                  </span>
                )}
                <span>
                  Pending: {maplist.filter((m) => m.isPending).length} ·
                  Warnings:{" "}
                  {whole(maplist.reduce((s, m) => s + Number(m.warnings || 0), 0))}
                </span>
                {broken.slice(0, 2).map((m) => (
                  <span key={m.path} className="dq-crit dq-strong">
                    {path(m.path)} · {m.errors} errors
                  </span>
                ))}
                <span className="dq-flat">
                  Googlebot 4xx/5xx rate needs server logs (not connected).
                </span>
              </div>
            </>
          ) : (
            <p className="dq-note" style={{ marginTop: 8 }}>
              {maps.error?.message || maps.data?.detail || "Search Console sitemaps are unavailable."}
            </p>
          )}
          <button className="dq-link" style={{ marginTop: 10 }} onClick={() => navigate("health")}>
            Open crawl &amp; indexing →
          </button>
        </Card>
        <Card id="cwv" label="Core Web Vitals" lift>
          <Lbl>Core Web Vitals · mobile, real users</Lbl>
          <div
            className="dq-mini"
            style={{ gridTemplateColumns: "minmax(0,1.4fr) repeat(3,minmax(0,1fr))" }}
          >
            <span className="h">Template</span>
            <span className="h">LCP</span>
            <span className="h">INP</span>
            <span className="h">CLS</span>
            {[
              { id: "site", name: "Whole site", data: vitals.data?.devices?.phone },
              ...trends.slice(0, 3).map((t) => ({
                id: String(t.id),
                name: t.name,
                data: measuredPage(
                  vitals.data?.sections?.find((s) => s.name === t.name),
                  "phone",
                )?.phone,
              })),
            ].flatMap((row) => [
              <span key={row.id}>{row.name}</span>,
              <VitalCell key={row.id + "l"} k="lcp" data={row.data} />,
              <VitalCell key={row.id + "i"} k="inp" data={row.data} />,
              <VitalCell key={row.id + "c"} k="cls" data={row.data} />,
            ])}
          </div>
          <div className="dq-note" style={{ marginTop: 10 }}>
            {vitals.isLoading
              ? "Loading the Chrome UX Report…"
              : vitals.data?.connected
                ? vitals.data.end
                  ? `75th percentile over the 28 days to ${day(vitals.data.end, true)}. Each section shows its most-clicked page.`
                  : vitals.data.detail
                : vitals.error?.message ||
                  vitals.data?.detail ||
                  "Chrome UX Report is not connected, so no field data is shown."}
          </div>
          <button className="dq-link" style={{ marginTop: 10 }} onClick={() => navigate("vitals")}>
            Open Core Web Vitals →
          </button>
        </Card>
        <Card id="conv" label="Conversions" lift>
          <Lbl>Traffic vs conversions · {n} days</Lbl>
          {ga4.data?.connected && ga4.data.sections?.length ? (
            <>
              <div
                className="dq-mini"
                style={{ gridTemplateColumns: "minmax(0,1.4fr) repeat(2,minmax(0,1fr))" }}
              >
                <span className="h">Section</span>
                <span className="h">Sessions</span>
                <span className="h">Applications</span>
                {ga4.data.sections.slice(0, 4).flatMap((s) => [
                  <span key={s.name}>{s.name}</span>,
                  <span key={s.name + "s"} className={tone(s.sessions_change)}>
                    {fraction(s.sessions_change) || "—"}
                  </span>,
                  <span key={s.name + "a"} className={tone(s.applications_change)}>
                    {fraction(s.applications_change) || "—"}
                  </span>,
                ])}
              </div>
              <div className="dq-note" style={{ marginTop: 10, color: "#374151" }}>
                {whole(ga4.data.sessions)} organic sessions (
                {fraction(ga4.data.sessions_change) || "no comparison"}) and{" "}
                {whole(ga4.data.applications)} applications (
                {fraction(ga4.data.applications_change) || "no comparison"}).
              </div>
            </>
          ) : (
            <p className="dq-note" style={{ marginTop: 8 }}>
              {ga4.isLoading
                ? "Loading Google Analytics…"
                : ga4.error?.message ||
                  ga4.data?.detail ||
                  "No saved section could be matched to a page path in Google Analytics."}
            </p>
          )}
          <button className="dq-link" style={{ marginTop: 10 }} onClick={() => navigate("conversions")}>
            Open conversions →
          </button>
        </Card>
      </div>

      <Card
        label="Recommendations"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 16,
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div>
          <Lbl>Recommendations</Lbl>
          <div style={{ fontSize: 15, marginTop: 6 }}>
            {recs.data?.length ? (
              <>
                <b>{live.length} live</b> · {due.length}{" "}
                {due.length === 1 ? "verdict" : "verdicts"} due this week
                {judged && (
                  <>
                    {" "}
                    · last verdict: “{judged.title}”{" "}
                    <Chip tone={VERDICT[judged.state][1]}>{VERDICT[judged.state][0]}</Chip>
                  </>
                )}
              </>
            ) : recs.isLoading ? (
              "Loading…"
            ) : (
              "Nothing logged yet. Log what ships and organIQ measures it 28 days after it goes live."
            )}
          </div>
        </div>
        <button className="dq-btn blue" onClick={() => navigate("initiatives")}>
          Open tracker →
        </button>
      </Card>
      {insights}
    </Page>
  );
}
