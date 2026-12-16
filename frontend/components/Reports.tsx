"use client";
import { useState, type ReactNode } from "react";
import {
  ReferenceLine,
  AreaChart,
  Area,
  LineChart,
  Line,
  Legend,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  ChartNoAxesColumnIncreasing,
  Eye,
  MousePointer2,
  Percent,
  TrendingUp,
  Target,
} from "lucide-react";
import {
  num,
  stamp,
  type Report,
  type Measures,
  type Action,
  type Entity,
  type Filters,
} from "../lib/data";
import { Ga4Card, Ga4Table, useGa4 } from "./Ga4";

const cards = [
  {
    key: "clicks",
    title: "Organic clicks",
    Icon: MousePointer2,
    unit: "",
    note: "Visits from Google Search",
  },
  {
    key: "impressions",
    title: "Impressions",
    Icon: Eye,
    unit: "",
    note: "Appearances in search results",
  },
  {
    key: "ctr",
    title: "Click-through rate",
    Icon: Percent,
    unit: "%",
    note: "Clicks per 100 impressions",
  },
  {
    key: "position",
    title: "Average position",
    Icon: ChartNoAxesColumnIncreasing,
    unit: "",
    note: "Lower positions are better",
  },
] as const;
const sectionColors = ["#5456d7", "#0f9f6e", "#d97706", "#db3b6d"];

function tone(key: string, diff: number) {
  if (diff === 0) return "muted";
  return (key === "position" ? diff < 0 : diff > 0) ? "positive" : "negative";
}

export function Blank({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty-state">
      <Activity size={22} />
      <p>{children}</p>
    </div>
  );
}
function Metrics({ r, extra }: { r: Report; extra?: ReactNode }) {
  return (
    <div className="kpi-grid">
      {(r.kpis
        ? r.kpis.flatMap((k) => cards.filter((c) => c.key === k))
        : cards
      ).map(({ key, title, Icon, unit, note }, idx) => {
        const value = r.metrics[key],
          diff = r.changes[key];
        return (
          <article className={"kpi metric tone-" + idx} key={key}>
            <div className="metric-top">
              <span className="kpi-label">{title}</span>
              <span className="metric-icon">
                <Icon size={17} />
              </span>
            </div>
            <strong className="kpi-value">
              {num(value, key === "position" || key === "ctr" ? 2 : 0)}
              {value != null ? unit : ""}
            </strong>
            <div className="kpi-note">
              {r.baselines?.length ? (
                r.baselines.map((baseline) => {
                  const delta = baseline.comparable
                    ? baseline.changes[key]
                    : null;
                  return (
                    <div key={baseline.comparison}>
                      {delta == null ? (
                        <span className="muted">No {baseline.label}</span>
                      ) : (
                        <span className={tone(key, delta)}>
                          {delta > 0 ? "+" : ""}
                          {num(delta, 2)}
                          {key === "ctr" ? " pp" : ""}
                        </span>
                      )}{" "}
                      {baseline.label}
                    </div>
                  );
                })
              ) : diff == null ? (
                note
              ) : (
                <>
                  <span className={tone(key, diff)}>
                    {diff > 0 ? "+" : ""}
                    {num(diff, 2)}
                    {key === "ctr" ? " pp" : ""}
                  </span>{" "}
                  vs comparison
                </>
              )}
            </div>
          </article>
        );
      })}
      {extra}
    </div>
  );
}
function Chart({ r }: { r: Report }) {
  const [metric, setMetric] = useState<keyof Measures>("clicks");
  return (
    <article className="panel">
      <div className="panel-head">
        <div>
          <h2>Search performance</h2>
          <p>Daily activity · Google Search Console</p>
        </div>
        <select
          aria-label="Chart metric"
          value={metric}
          onChange={(e) => setMetric(e.target.value as keyof Measures)}
        >
          {cards.map((c) => (
            <option key={c.key} value={c.key}>
              {c.title}
            </option>
          ))}
        </select>
      </div>
      {r.coverage ? (
        <div className="chart-area">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={r.trend}
              margin={{ left: 0, right: 18, top: 12, bottom: 2 }}
            >
              <defs>
                <linearGradient id="clickFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6366f1" stopOpacity={0.27} />
                  <stop offset="100%" stopColor="#6366f1" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                stroke="#e6ebf2"
                vertical={false}
                strokeDasharray="3 5"
              />
              <XAxis
                dataKey="date"
                tickFormatter={(v) => String(v).slice(5)}
                minTickGap={35}
                tick={{ fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                width={52}
                reversed={metric === "position"}
                tick={{ fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip />
              {r.markers?.map((m) => (
                <ReferenceLine
                  key={m.id}
                  x={m.day}
                  stroke="#98602d"
                  strokeDasharray="4 3"
                  label={{
                    value: m.title,
                    position: "insideTopLeft",
                    fontSize: 11,
                  }}
                />
              ))}
              <Area
                name={cards.find((c) => c.key === metric)?.title}
                type="linear"
                dataKey={metric}
                stroke="#5456d7"
                fill="url(#clickFill)"
                strokeWidth={2.4}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <Blank>Sync this property to see daily search performance.</Blank>
      )}
    </article>
  );
}
function ActionCard({ a }: { a: Action }) {
  return (
    <article className="action-card">
      <div className="chips">
        {a.priority && (
          <span className={"badge priority-" + a.priority}>
            {a.priority} priority
          </span>
        )}
        {a.category && <span className="badge">{a.category}</span>}
      </div>
      <h3>{a.title}</h3>
      {(a.keyword || a.page) && (
        <p className="entity-name">
          {[a.keyword, a.page].filter(Boolean).join(" · ")}
        </p>
      )}
      <p>{a.evidence}</p>
      <p>
        <strong>Next action</strong> {a.action}
      </p>
      {a.effort && (
        <small>
          {a.effort} effort · {a.confidence} confidence
          {a.impact != null
            ? " · Estimated +" + num(a.impact) + " clicks in this period"
            : ""}
        </small>
      )}
    </article>
  );
}
function Table({ rows, page = false }: { rows: Entity[]; page?: boolean }) {
  return rows.length ? (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {[
              page ? "Landing page" : "Query",
              "Clicks",
              "Impressions",
              "CTR",
              "Position",
              "Click change",
              "Rank gain",
              "Score",
              "Est. extra clicks",
              ...(page ? [] : ["Inferred intent"]),
            ].map((t) => (
              <th key={t}>{t}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <th scope="row">{row.name}</th>
              <td>{num(row.clicks)}</td>
              <td>{num(row.impressions)}</td>
              <td>{num(row.ctr, 2)}%</td>
              <td>{num(row.position, 1)}</td>
              <td>{num(row.delta)}</td>
              <td>{num(row.rank_change, 1)}</td>
              <td>
                <b className="score">{row.score}</b>
              </td>
              <td>{num(row.gain)}</td>
              {!page && <td>{row.intent}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Blank>No reported rows match this selection.</Blank>
  );
}
function PageList({ r }: { r: Report }) {
  const [decline, setDecline] = useState(true);
  const rows = (decline ? r.declining_pages : r.top_pages) || [];
  return (
    <article className="panel">
      <div className="panel-head">
        <h2>Biggest page movements</h2>
        <select
          aria-label="Page performance"
          value={decline ? "declining" : "top"}
          onChange={(e) => setDecline(e.target.value === "declining")}
        >
          <option value="declining">Clicks lost</option>
          <option value="top">Top clicks</option>
        </select>
      </div>
      {rows.length ? (
        <div className="simple-list">
          {rows.map((p) => (
            <div key={p.name}>
              <span>{p.name}</span>
              <strong>{num(decline ? p.delta : p.clicks)} clicks</strong>
            </div>
          ))}
        </div>
      ) : (
        <Blank>
          {decline
            ? "No measured decline for this selection."
            : "No landing-page clicks in this period."}
        </Blank>
      )}
    </article>
  );
}
function ClickChange({
  r,
  navigate,
}: {
  r: Report;
  navigate: (s: string) => void;
}) {
  const { clicks, impressions } = r.metrics;
  const change = r.changes.clicks;
  const exposure = r.changes.impressions;
  if (
    !r.comparable ||
    clicks == null ||
    !impressions ||
    change == null ||
    exposure == null
  )
    return null;
  const previousImpressions = impressions - exposure;
  if (previousImpressions <= 0) return null;
  const previousCTR = (clicks - change) / previousImpressions;
  const currentCTR = clicks / impressions;
  const fromExposure = Math.round((exposure * (currentCTR + previousCTR)) / 2);
  const fromCTR = change - fromExposure;
  const visibilityFirst = Math.abs(fromExposure) >= Math.abs(fromCTR);
  const direction = (value: number) =>
    num(Math.abs(value)) + (value < 0 ? " fewer" : " more");
  return (
    <article className="panel change-analysis">
      <div className="panel-head">
        <h2>Where this period&apos;s change came from</h2>
      </div>
      <p>
        <strong>
          {num(Math.abs(change))} {change < 0 ? "fewer" : "additional"} clicks
        </strong>{" "}
        than the comparison period. Impression change accounts for{" "}
        {direction(fromExposure)} clicks. Click-through rate accounts for{" "}
        {direction(fromCTR)}. Search Console does not split fewer searches from
        lower rankings inside the impression change.
      </p>
      <button
        className="btn btn-quiet"
        onClick={() => navigate(visibilityFirst ? "pages" : "keywords")}
      >
        {visibilityFirst ? "Investigate page visibility" : "Review query CTR"}
      </button>
    </article>
  );
}
function SectionTrend({ r }: { r: Report }) {
  const series = r.section_trends || [];
  if (!series.length) return null;
  const byDate = new Map<string, Record<string, number | string | null>>();
  for (const section of series) {
    section.points.forEach((point, index) => {
      const window = section.points.slice(Math.max(0, index - 6), index + 1);
      const values = window
        .map((item) => item.clicks)
        .filter((value): value is number => value != null);
      const row = byDate.get(point.date) || { date: point.date };
      row[section.name] =
        values.length === 0
          ? null
          : values.reduce((sum, value) => sum + value, 0) / values.length;
      byDate.set(point.date, row);
    });
  }
  const rows = [...byDate.values()];
  return (
    <article className="panel">
      <div className="panel-head">
        <div>
          <h2>Section trends</h2>
          <p>Seven-day average clicks · last 90 days · Google Search Console</p>
        </div>
      </div>
      <div className="chart-area">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ left: 0, right: 18, top: 12, bottom: 2 }}>
            <CartesianGrid stroke="#e6ebf2" vertical={false} strokeDasharray="3 5" />
            <XAxis
              dataKey="date"
              tickFormatter={(v) => String(v).slice(5)}
              minTickGap={40}
              tick={{ fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis width={52} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
            <Tooltip />
            <Legend />
            {r.trend_markers?.map((marker) => (
              <ReferenceLine
                key={marker.id}
                x={marker.day}
                stroke="#98602d"
                strokeDasharray="4 3"
              />
            ))}
            {series.map((section, index) => (
              <Line
                key={section.id}
                name={section.name}
                type="monotone"
                dataKey={section.name}
                stroke={sectionColors[index % sectionColors.length]}
                strokeWidth={2.2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </article>
  );
}
function Overview({
  r,
  navigate,
  insights,
  siteId,
  filterParams,
}: {
  r: Report;
  insights: ReactNode;
  navigate: (s: string) => void;
  siteId: number;
  filterParams: string;
}) {
  const ga4 = useGa4(siteId, filterParams);
  const previous = r.baselines?.find((item) => item.comparison === "previous");
  const clickDelta = previous?.comparable ? previous.changes.clicks : r.changes.clicks;
  const clickBase =
    r.metrics.clicks != null && clickDelta != null
      ? r.metrics.clicks - clickDelta
      : null;
  const clickChange =
    clickBase && clickDelta != null ? clickDelta / clickBase : null;
  const compared = r.comparison_windows?.[0];
  return (
    <>
      <p className="daily-context">
        {r.start} – {r.end}
        {compared
          ? ` · compared with ${compared[0]} – ${compared[1]}`
          : " · no comparison selected"}
        . Each card shows the previous period and the 4-week weekday average
        together. Trailing 28 days is still available in Filters.
      </p>
      <Metrics
        r={r}
        extra={
          <Ga4Card
            report={ga4.data}
            loading={ga4.isLoading}
            error={ga4.error?.message}
            clickChange={clickChange}
          />
        }
      />
      <Ga4Table report={ga4.data} />
      <SectionTrend r={r} />
      <div className="columns">
        <Chart r={r} />
        <article className="panel opportunity-panel">
          <div className="panel-head">
            <h2>
              <Target size={19} /> Clicks at stake
            </h2>
          </div>
          <div className="panel-body">
            <span className="estimate-label">Estimated additional clicks</span>
            <strong className="potential">{num(r.estimated_clicks)}</strong>
            <p>
              If queries below the click-through rate of their position band
              reached that rate. This uses Search Console only.
            </p>
            <button className="btn" onClick={() => navigate("opportunities")}>
              Open opportunities
            </button>
          </div>
        </article>
      </div>
      <ClickChange r={r} navigate={navigate} />
      {insights}
      <div className="grid-two">
        <article className="panel">
          <div className="panel-head">
            <h2>Recommendations</h2>
            <span className="badge">{num(r.action_count)}</span>
          </div>
          {r.actions?.length ? (
            r.actions.slice(0, 3).map((a, i) => <ActionCard key={i} a={a} />)
          ) : (
            <Blank>No recommendations meet the evidence thresholds.</Blank>
          )}
          <button className="btn" onClick={() => navigate("initiatives")}>
            Log what went live
          </button>
        </article>
        <PageList r={r} />
      </div>
      <button className="btn" onClick={() => navigate("alerts")}>
        <Activity size={16} />
        {num(r.alert_count)} insights
      </button>
      <button className="btn" onClick={() => navigate("monitor")}>
        Open alerts
      </button>
      <div className="source-grid">
        {(
          [
            ["conversions", "Conversions (GA4)", "Organic sessions and applications."],
            ["health", "Crawl & indexing", "Server logs and sitemap errors are not connected."],
            ["health", "Core Web Vitals", "Chrome field data is not connected."],
            ["keywords", "Google Ads demand", "Keyword Planner volume is not connected."],
            ["market", "Competitor tools", "Semrush and Similarweb are not connected."],
          ] as const
        ).map(([target, title, detail]) => (
          <button
            className="source-gap"
            key={title}
            onClick={() => navigate(target)}
          >
            <strong>{title}</strong>
            <span>{detail}</span>
          </button>
        ))}
      </div>
    </>
  );
}
function MarketReport({ r }: { r: Report }) {
  const m = r.market;
  const [geo, setGeo] = useState("India");
  if (!m?.captured)
    return (
      <article className="panel">
        <div className="panel-head">
          <h2>Share of Search</h2>
        </div>
        <Blank>
          No market snapshot is available. Configure the property brand and
          product category, then refresh.
        </Blank>
      </article>
    );
  const region = m.regions.find((i) => i.name === geo) || m.regions[0];
  return (
    <article className="panel">
      <div className="panel-head">
        <div>
          <h2>Share of Search</h2>
          <p>
            {m.category} ·{" "}
            {m.period?.replaceAll("_", " ") || "Reporting period unavailable"} ·{" "}
            {m.status}
          </p>
        </div>
        <select
          aria-label="Market geography"
          value={region.name}
          onChange={(e) => setGeo(e.target.value)}
        >
          {m.regions.map((g) => (
            <option key={g.name}>{g.name}</option>
          ))}
        </select>
      </div>
      <div className="panel-body">
        <p className="muted">Latest market snapshot · {stamp(m.captured)}.</p>
        {region.entities.map((e) => (
          <div className="market-row" key={e.name}>
            <strong>{e.name}</strong>
            <span>
              {num(e.share_pct, 1)}% share · {num(e.tagged_volume)} estimated
              searches
            </span>
            <progress
              value={e.share_pct ?? undefined}
              max={100}
              aria-label={e.name + " share"}
            />
          </div>
        ))}
      </div>
    </article>
  );
}
function Forecast({
  r,
  options,
  update,
}: {
  r: Report;
  options: Filters;
  update: (x: Filters) => void;
}) {
  return (
    <>
      <article className="panel">
        <div className="panel-head">
          <div>
            <h2>Growth scenarios</h2>
            <p>Model one change at a time using observed impressions.</p>
          </div>
          <TrendingUp size={20} />
        </div>
        <div className="scenario-grid">
          <div>
            <label>
              CTR improvement
              <select
                value={options.lift || "1"}
                onChange={(e) => update({ ...options, lift: e.target.value })}
              >
                {[0, 0.25, 0.5, 1, 2, 3, 5, 10].map((v) => (
                  <option key={v} value={v}>
                    +{v} percentage points
                  </option>
                ))}
              </select>
            </label>
            <strong>{num(r.ctr_gain)}</strong>
            <p>
              Estimated additional clicks at constant impressions, capped at
              100% CTR.
            </p>
          </div>
          <div>
            <label>
              Ranking improvement
              <select
                value={options.ranks || "0"}
                onChange={(e) => update({ ...options, ranks: e.target.value })}
              >
                {[0, 1, 2, 3, 5, 10, 20].map((v) => (
                  <option key={v} value={v}>
                    {v} positions
                  </option>
                ))}
              </select>
            </label>
            <strong>{num(r.rank_gain)}</strong>
            <p>
              Estimated additional clicks across {r.rank_eligible} eligible
              queries reaching a higher position band with an observed CTR
              benchmark.
            </p>
          </div>
          <div>
            <span>Next seven days</span>
            <strong>{num(r.weekly_projection)}</strong>
            <p>
              Baseline forecast from four complete weeks of clicks. Assumes the
              recent weekly average holds.
            </p>
          </div>
        </div>
      </article>
      <Chart r={r} />
    </>
  );
}
export function Reports({
  id,
  r,
  options,
  update,
  navigate,
  insights,
  siteId,
  filterParams,
}: {
  id: string;
  r: Report;
  insights?: ReactNode;
  options: Filters;
  update: (x: Filters) => void;
  navigate: (s: string) => void;
  siteId: number;
  filterParams: string;
}) {
  return (
    <div className="reports">
      <div className="report-meta">
        <span>
          {r.start} – {r.end}
        </span>
        <span>
          {r.coverage}/{r.days} days synced
        </span>
        <span>{r.detail ? "Reported query/page rows" : "Property totals"}</span>
      </div>
      {r.comparison_windows?.length === 1 && (
        <p className="notice">
          Comparing {r.start} – {r.end} with {r.comparison_windows[0][0]} –{" "}
          {r.comparison_windows[0][1]}.
        </p>
      )}
      {r.comparison_windows && r.comparison_windows.length > 1 && (
        <p className="notice">
          Baseline is the mean of four weekday-aligned windows:{" "}
          {r.comparison_windows.map((w) => w.join(" – ")).join(" / ")}.
        </p>
      )}
      {r.baseline_coverage > 0 && !r.comparable && (
        <p className="notice">
          Period comparisons need complete coverage in both windows.
        </p>
      )}
      {!!r.preliminary_days?.length && (
        <p className="notice">
          {r.preliminary_days.length === 1
            ? `${r.preliminary_days[0]} is`
            : `${r.preliminary_days.length} days (${r.preliminary_days[0]} to ${
                r.preliminary_days[r.preliminary_days.length - 1]
              }) are`}{" "}
          fresh Search Console data. Google may still revise these numbers,
          usually upward, until they are finalized about three days later.
        </p>
      )}
      {r.truncated && (
        <p className="notice">
          At least one daily keyword breakdown reached the configured daily row
          limit; detailed reports cover the highest-click rows.
        </p>
      )}
      {id === "keywords" && (
        <p className="notice">
          These rows are Search Console queries. Monthly Google Ads search
          volume, visibility, and traffic value are not connected.
        </p>
      )}
      {id === "market" && (
        <p className="notice">
          Competitor visits, AI answers, and Semrush rankings are not
          connected. The figures below are Share of Search for the brands
          configured on this property.
        </p>
      )}
      {id === "overview" ? (
        <Overview
          r={r}
          navigate={navigate}
          insights={insights}
          siteId={siteId}
          filterParams={filterParams}
        />
      ) : id === "market" ? (
        <MarketReport r={r} />
      ) : id === "forecast" ? (
        <Forecast r={r} options={options} update={update} />
      ) : (
        <>
          {id === "opportunities" && (
            <div className="action-filters">
              {Object.entries({
                priority: ["High", "Medium", "Low"],
                category: ["Keyword", "Content", "Overlap", "Market"],
                effort: ["Low", "Medium", "High"],
                impact: ["1", "10", "100"],
              }).map(([k, opts]) => (
                <label key={k}>
                  {k}
                  <select
                    value={options[k] || ""}
                    onChange={(e) =>
                      update({ ...options, [k]: e.target.value, offset: "0" })
                    }
                  >
                    <option value="">All</option>
                    {opts.map((v) => (
                      <option key={v} value={v}>
                        {v}
                        {k === "impact" ? "+ clicks" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          <article className="panel">
            <div className="panel-head">
              <h2>
                {
                  {
                    keywords: "Search queries",
                    pages: "Landing pages",
                    opportunities: "Recommended actions",
                    alerts: "Detected signals",
                  }[id]
                }
              </h2>
              <span className="badge">{num(r.count)} results</span>
            </div>
            {id === "keywords" || id === "pages" ? (
              <Table rows={(r.rows || []) as Entity[]} page={id === "pages"} />
            ) : r.rows?.length ? (
              (r.rows as Action[]).map((a, i) => <ActionCard key={i} a={a} />)
            ) : (
              <Blank>
                No signals meet the thresholds for the selected filters.
              </Blank>
            )}
            {(r.count || 0) > 25 && (
              <div className="pagination">
                <button
                  className="btn"
                  disabled={!Number(options.offset)}
                  onClick={() =>
                    update({
                      ...options,
                      offset: String(
                        Math.max(0, Number(options.offset || 0) - 25),
                      ),
                    })
                  }
                >
                  Previous
                </button>
                <span>
                  Page {Math.floor(Number(options.offset || 0) / 25) + 1} of{" "}
                  {Math.ceil((r.count || 0) / 25)}
                </span>
                <button
                  className="btn"
                  disabled={Number(options.offset || 0) + 25 >= (r.count || 0)}
                  onClick={() =>
                    update({
                      ...options,
                      offset: String(Number(options.offset || 0) + 25),
                    })
                  }
                >
                  Next
                </button>
              </div>
            )}
          </article>
          {["keywords", "pages", "opportunities"].includes(id) && (
            <details className="panel methodology">
              <summary>How prioritisation works</summary>
              <p>{r.method}</p>
              <p>
                Estimated additional clicks equal impressions multiplied by the
                positive CTR gap. Rank gain measures the improvement in average
                position. Query intent uses English-language word cues.
              </p>
            </details>
          )}
        </>
      )}
      <p className="source-note">
        Search Console reports finalised organic activity. Missing measurements
        appear as a dash.
      </p>
    </div>
  );
}
