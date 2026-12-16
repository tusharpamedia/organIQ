"use client";
import { useState, type ReactNode } from "react";
import {
  type Entity,
  type Filters,
  type KeywordSummary,
  type Phrase,
  type Report,
  type Site,
} from "../lib/data";
import {
  BarsOverLine,
  Card,
  Chip,
  Empty,
  Kpi,
  NotConnected,
  Page,
  Pager,
  Row,
  Sparkline,
  compact,
  day,
  pct,
  share,
  signed,
  tone,
  whole,
  type Tone,
} from "./ui";

const mean = (values: (number | null)[]) => {
  const known = values.filter((v): v is number => v != null);
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};
/** Change between the oldest four and the newest four windows (newest first). */
function drift(values: (number | null)[]) {
  const size = Math.min(4, Math.floor(values.length / 2));
  const now = mean(values.slice(0, size)),
    then = mean(values.slice(-size));
  return now == null || !then ? null : (now - then) / then;
}
function verdict(p: Phrase): [string, Tone] {
  const seen = drift(p.impressions),
    clicks = drift(p.clicks);
  const now = mean(p.position.slice(0, 4)),
    then = mean(p.position.slice(-4));
  const slip = now != null && then != null ? now - then : 0;
  if (seen == null) return ["Too little history", "grey"];
  if ((p.urls_per_query || 0) >= 2 && (clicks || 0) < -0.1) return ["Cannibalised", "red"];
  if (seen <= -0.15 && slip >= 1) return ["Losing visibility · rankings", "red"];
  if (seen <= -0.15) return ["Fewer impressions · rank steady", "amber"];
  if (seen >= 0.15 && (now || 0) > 10) return ["Rising · weak rank", "purple"];
  if (seen >= 0.15) return ["Growing", "blue"];
  return ["Holding", "grey"];
}
const percent = (value: number | null) =>
  value == null ? "—" : `${value < 0 ? "−" : "+"}${Math.abs(value * 100).toFixed(0)}%`;
const listCols = "minmax(0,2fr) minmax(0,1fr) minmax(0,1.6fr)";
const clusterCols =
  "minmax(0,1.5fr) minmax(0,.8fr) minmax(0,1.5fr) minmax(0,.9fr) minmax(0,.8fr) minmax(0,.8fr) minmax(0,.6fr) minmax(0,1.9fr)";
const queryCols =
  "minmax(0,2.6fr) repeat(4,minmax(0,.8fr)) minmax(0,.9fr) minmax(0,.8fr) minmax(0,1fr)";

export function Keywords({
  r,
  site,
  options,
  update,
  tools,
  notices,
}: {
  r: Report;
  site: Site;
  options: Filters;
  update: (f: Filters) => void;
  tools: ReactNode;
  notices?: ReactNode;
}) {
  const s = r.summary as KeywordSummary | undefined;
  const [picked, setPicked] = useState<string>("");
  const phrases = s?.phrases || [];
  const chosen = phrases.find((p) => p.label === picked);
  const weeks = s?.windows.length || 0;
  // Stored newest first; charts read oldest first.
  const oldestFirst = <T,>(values: T[]) => [...values].reverse();
  const clicks = chosen ? chosen.clicks : (s?.site || []).map((w) => w.clicks);
  const seen = chosen ? chosen.impressions : (s?.site || []).map((w) => w.impressions);
  const move = drift(seen);
  const positions = chosen?.position || [];
  const slip =
    positions.length && positions[0] != null && positions[positions.length - 1] != null
      ? positions[0]! - positions[positions.length - 1]!
      : null;
  const brand = site.brand || "this site";
  const offset = Number(options.offset || 0);
  const unit = r.days === 7 ? "week" : `${r.days} days`;
  return (
    <Page
      title="Keywords"
      sub={
        <>
          What {brand} captures in Google Search (Search Console).{" "}
          {r.days === 7 ? "Weekly" : `${r.days}-day`} view, last {weeks} periods,{" "}
          {whole(s?.queries)} reported queries in {phrases.length} phrase
          clusters. Market search volume needs Google Ads, which is not
          connected.
        </>
      }
      actions={
        <>
          <Chip tone="grey">Searches: Google Ads · not connected</Chip>
          <Chip tone="blue">Impressions, clicks: Search Console</Chip>
          {tools}
        </>
      }
      notices={notices}
    >
      <section aria-label="Demand numbers" className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))" }}>
        <Kpi
          label="Queries reported"
          value={s?.queries}
          format={whole}
          note={`with impressions, last ${r.days} days`}
          delta={
            s?.previous_queries
              ? `${pct(s.queries - s.previous_queries, s.previous_queries)} vs prev ${r.days} days`
              : undefined
          }
          deltaClass={tone(s?.previous_queries ? s.queries - s.previous_queries : 0)}
        />
        <Kpi
          label={`${brand} on page one`}
          value={s?.page_one}
          format={(v) => v.toFixed(0) + "%"}
          note="of impressions at position 1–10"
          delta={
            s?.page_one != null && s.previous_page_one != null
              ? `${signed(s.page_one - s.previous_page_one, 1)} pts vs prev ${r.days} days`
              : undefined
          }
          deltaClass={tone((s?.page_one || 0) - (s?.previous_page_one || 0))}
        />
        <Kpi
          label="Click-through rate"
          value={r.metrics.ctr}
          format={(v) => v.toFixed(2) + "%"}
          note="clicks ÷ impressions"
          delta={r.changes.ctr == null ? undefined : `${signed(r.changes.ctr, 2)} pp vs prev ${r.days} days`}
          deltaClass={tone(r.changes.ctr)}
        />
        <Kpi
          label="Non-brand share of clicks"
          value={s?.brand_share == null ? null : 100 - s.brand_share}
          format={(v) => v.toFixed(0) + "%"}
          note={`clicks from queries without “${brand}”`}
          delta="Reported query rows only"
        />
      </section>

      <Card label="Clicks and impressions over time">
        <div className="dq-between">
          <h2 style={{ textTransform: chosen ? "capitalize" : undefined }}>
            {chosen ? chosen.label : "All queries"}:{" "}
            <span style={{ textTransform: "none" }}>
              impressions {move == null ? "over time" : `${move < 0 ? "down" : "up"} ${Math.abs(move * 100).toFixed(0)}% across ${weeks} ${unit}s`}
            </span>
          </h2>
          <div className="dq-chips">
            {phrases.slice(0, 4).map((p) => (
              <Chip key={p.label} tone={picked === p.label ? "dark" : "outline"} onClick={() => setPicked(p.label)}>
                <span style={{ textTransform: "capitalize" }}>{p.label}</span>
              </Chip>
            ))}
            <Chip tone={chosen ? "outline" : "dark"} onClick={() => setPicked("")}>
              All queries
            </Chip>
          </div>
        </div>
        <p className="dq-lede" style={{ marginBottom: 14 }}>
          {seen.length && seen[seen.length - 1] != null && seen[0] != null
            ? `Impressions went from ${compact(seen[seen.length - 1])} to ${compact(seen[0])} a ${unit}. `
            : ""}
          {slip == null
            ? "Without Google Ads volumes, a fall can be fewer searches or lower rankings; open a cluster to see its position."
            : Math.abs(slip) >= 1
              ? `Average position moved ${positions[positions.length - 1]!.toFixed(1)} → ${positions[0]!.toFixed(1)}, so this looks like a ranking ${slip > 0 ? "loss" : "gain"}, not a change in demand.`
              : `Average position held near ${positions[0]!.toFixed(1)}, so this looks like a change in how much people search.`}
        </p>
        <BarsOverLine
          key={picked}
          bars={oldestFirst(clicks)}
          line={oldestFirst(seen)}
          labels={oldestFirst(s?.windows || []).map((w) => day(w[1]))}
          barTitle={`Clicks per ${unit} (Search Console)`}
          lineTitle={`${brand} impressions per ${unit} (Search Console)`}
          label={`Clicks and impressions per ${unit} for ${chosen ? chosen.label : "all queries"}`}
        />
      </Card>

      <Card label="Clusters">
        <div className="dq-between">
          <h2>Clusters: visibility and what’s driving the change</h2>
          <span className="dq-note">
            Showing {phrases.length} · sorted by impressions covered
          </span>
        </div>
        <div className="dq-rows" style={{ marginTop: 6 }}>
          <div style={{ minWidth: 1000 }}>
            <Row head cols={clusterCols}>
              <span>Cluster</span>
              <span>Queries</span>
              <span>{weeks}-{r.days === 7 ? "week" : "period"} impressions</span>
              <span>Impressions</span>
              <span>CTR</span>
              <span>Clicks</span>
              <span>Pos.</span>
              <span>Verdict</span>
            </Row>
            {phrases.map((p) => {
              const change = drift(p.impressions);
              const [text, color] = verdict(p);
              const stroke = change == null || Math.abs(change) < 0.05 ? "#64748B" : change > 0 ? "#1D4ED8" : "#B45309";
              return (
                <Row key={p.label} cols={clusterCols} onClick={() => setPicked(p.label)}>
                  <span className="dq-strong" style={{ textTransform: "capitalize" }}>{p.label}</span>
                  <span className="dq-num">{whole(p.queries)}</span>
                  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ width: 92, flex: "none" }}>
                      <Sparkline values={oldestFirst(p.impressions)} color={stroke} />
                    </span>
                    <span className="dq-strong" style={{ fontSize: 13, color: stroke === "#64748B" ? "#4B5563" : stroke }}>
                      {percent(change)}
                    </span>
                  </span>
                  <span className="dq-num">{compact(p.impressions[0])}</span>
                  <span className="dq-num">
                    {p.impressions[0] && p.clicks[0] != null ? share((100 * p.clicks[0]) / p.impressions[0]) : "—"}
                  </span>
                  <span className="dq-num">{compact(p.clicks[0])}</span>
                  <span className="dq-num">{p.position[0]?.toFixed(1) ?? "—"}</span>
                  <span>
                    <Chip tone={color}>{text}</Chip>
                  </span>
                </Row>
              );
            })}
          </div>
        </div>
        {!phrases.length && <Empty>Clusters appear once a complete period is stored.</Empty>}
      </Card>

      <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,420px),1fr))" }}>
        <Card label="Demand you are missing">
          <h2>Searched, but {brand} sits past page one</h2>
          <p className="dq-lede" style={{ color: "#4B5563", marginBottom: 6 }}>
            Queries with the most impressions where the average position is
            beyond 10. Check fit before building pages.
          </p>
          <Row head cols={listCols}>
            <span>Keyword</span>
            <span>Impressions</span>
            <span>{brand} today</span>
          </Row>
          {(s?.gaps || []).map((g) => (
            <Row key={g.name} cols={listCols}>
              <span className="dq-strong">{g.name}</span>
              <span className="dq-num">{compact(g.impressions)}</span>
              <span>
                Position {g.position.toFixed(0)} · {whole(g.clicks)} clicks
              </span>
            </Row>
          ))}
          {!s?.gaps.length && <Empty>No reported query sits beyond page one.</Empty>}
        </Card>
        <Card label="Rising and falling searches">
          <h2>Searches rising and falling fastest</h2>
          <p className="dq-lede" style={{ color: "#4B5563", marginBottom: 6 }}>
            Impressions vs the previous {r.days} days, queries with 200+
            impressions in either period.
          </p>
          <Row head cols={listCols}>
            <span>Keyword</span>
            <span>Change</span>
            <span>{brand} position</span>
          </Row>
          {[...(s?.rising || []).slice(0, 3), ...(s?.falling || []).slice(0, 2)].map((m) => (
            <Row key={m.name} cols={listCols}>
              <span className="dq-strong">{m.name}</span>
              <span className={"dq-num dq-strong " + tone(m.change)}>{percent(m.change)}</span>
              <span className="dq-num">{m.position?.toFixed(1) ?? "Not ranking"}</span>
            </Row>
          ))}
          {!s?.rising.length && !s?.falling.length && (
            <Empty>A complete comparison period is needed.</Empty>
          )}
        </Card>
      </div>

      <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,420px),1fr))" }}>
        <Card label="By device">
          <h2>By device: impressions and click-through rate</h2>
          <p className="dq-lede" style={{ color: "#4B5563" }}>
            Reported query rows for the last {r.days} days. City-level demand
            needs Google Ads.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "96px minmax(0,1fr) 64px", gap: "8px 12px", alignItems: "center", fontSize: 13 }}>
            <span />
            <span className="dq-flat">Impressions</span>
            <span className="dq-flat">CTR</span>
            {(s?.devices || []).flatMap((d) => {
              const top = Math.max(...(s?.devices || []).map((x) => x.impressions || 0)) || 1;
              return [
                <span key={d.device} className="dq-strong" style={{ textTransform: "capitalize" }}>{d.device.toLowerCase()}</span>,
                <span key={d.device + "b"} className="dq-bar" style={{ height: 12, borderRadius: 3, background: "transparent" }} title={whole(d.impressions) + " impressions"}>
                  <span style={{ width: (100 * (d.impressions || 0)) / top + "%", background: "#CBD5E1", borderRadius: 3 }} />
                </span>,
                <span key={d.device + "c"} className="dq-num">{share(d.ctr)}</span>,
              ];
            })}
          </div>
        </Card>
        <Card label="Paid and organic" style={{ borderColor: "#DDD6FE" }}>
          <h2>Paid and organic together</h2>
          <p className="dq-lede" style={{ color: "#4B5563" }}>
            Needs read access to {brand}’s Google Ads account.
          </p>
          <NotConnected source="Google Ads">
            Once connected, this shows the keywords you pay for where you
            already rank in the top 3, and the keywords where ads convert but
            organic is weak. No sample numbers are shown.
          </NotConnected>
        </Card>
      </div>

      <Card label="All queries">
        <div className="dq-between">
          <h2>All queries</h2>
          <span className="dq-note">{whole(r.count)} reported · ranked by opportunity score</span>
        </div>
        <div className="dq-rows" style={{ marginTop: 6 }}>
          <div style={{ minWidth: 820 }}>
            <Row head cols={queryCols}>
              <span>Query</span>
              <span>Clicks</span>
              <span>Impr.</span>
              <span>CTR</span>
              <span>Pos.</span>
              <span>Click change</span>
              <span>Score</span>
              <span>Est. extra clicks</span>
            </Row>
            {((r.rows || []) as Entity[]).map((q) => (
              <Row key={q.name} cols={queryCols}>
                <span className="dq-strong">{q.name}</span>
                <span className="dq-num">{whole(q.clicks)}</span>
                <span className="dq-num">{compact(q.impressions)}</span>
                <span className="dq-num">{share(q.ctr, 2)}</span>
                <span className="dq-num">{q.position?.toFixed(1) ?? "—"}</span>
                <span className={"dq-num dq-strong " + tone(q.delta)}>{signed(q.delta)}</span>
                <span className="dq-num">{q.score}</span>
                <span className="dq-num">{q.gain ? "+" + whole(q.gain) : "—"}</span>
              </Row>
            ))}
          </div>
        </div>
        {!r.rows?.length && <Empty>No reported rows match this selection.</Empty>}
        <Pager offset={offset} count={r.count || 0} go={(next) => update({ ...options, offset: String(next) })} />
      </Card>

      <p className="dq-foot" style={{ margin: 0, maxWidth: 900 }}>
        About the data: Search Console is daily and is rolled up to {unit}s here.
        Google hides rare queries and caps the rows it reports each day, so
        cluster totals cover the highest-traffic queries, not every search.
        Clusters are phrases shared by at least three non-brand queries.{" "}
        {r.method}
      </p>
    </Page>
  );
}
