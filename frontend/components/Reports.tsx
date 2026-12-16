"use client";
import { useState } from "react";
import {
  ReferenceLine,
  AreaChart,
  Area,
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
} from "lucide-react";
import {
  num,
  type Report,
  type Measures,
  type Action,
  type Entity,
  type Filters,
} from "../lib/data";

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


export function Blank({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty-state">
      <Activity size={22} />
      <p>{children}</p>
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
}: {
  id: string;
  r: Report;
  options: Filters;
  update: (x: Filters) => void;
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
      {id === "forecast" ? (
        <Forecast r={r} options={options} update={update} />
      ) : (
        <>
          <article className="panel">
            <div className="panel-head">
              <h2>
                {
                  {
                    pages: "Landing pages",
                    alerts: "Detected signals",
                  }[id]
                }
              </h2>
              <span className="badge">{num(r.count)} results</span>
            </div>
            {id === "pages" ? (
              <Table rows={(r.rows || []) as Entity[]} page />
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
          {id === "pages" && (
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
