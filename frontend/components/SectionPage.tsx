"use client";
import { type ReactNode } from "react";
import { type Measures, type Phrase, type Site } from "../lib/data";
import { useGa4 } from "./Ga4";
import { ratingLabel, useVitals, vitalClass, vitalText } from "./Vitals";
import { useResource, type Rec, type SectionRow } from "./hooks";
import { latestSections } from "./Shell";
import { VERDICT, statusTone } from "./Today";
import {
  Card,
  Chip,
  Empty,
  Kpi,
  Lbl,
  Page,
  Row,
  Skeleton,
  compact,
  day,
  pct,
  sign,
  signed,
  span,
  tone,
  whole,
} from "./ui";

export type SectionView = {
  id: number;
  name: string;
  kind: string;
  definition: string;
  days: number;
  complete: boolean;
  start: string;
  end: string;
  metrics: Measures | null;
  previous: Measures | null;
  weekly: (number | null)[];
  /** Weekly clicks for about 90 days, newest first. */
  history?: { start: string; end: string; clicks: number | null }[];
  falls: number;
  pages: number;
  buckets: {
    now: { queries: number; shares: number[] };
    before: { queries: number; shares: number[] } | null;
    before_window: string[];
    brand_excluded: boolean;
  };
  phrases: Phrase[];
  health: {
    new_pages: number | null;
    competing: number;
    with_clicks: number;
    lost_clicks: number | null;
  };
  notes: { id: number; title: string; day: string; kind: string; outcome: string }[];
};
type View = SectionView;
/** A saved URL rule as the folders it covers, when it is a list of plain folders. */
export function ruleText(v: Pick<SectionView, "kind" | "definition">) {
  const strip = (text: string) =>
    text.replace(/^\^/, "").replace(/\\\./g, ".").replace(/^https?:\/\/[^/]+/, "");
  if (v.kind !== "regex") return strip(v.definition);
  const parts = v.definition.split("|").map(strip);
  return parts.every((part) => /^\/[\w\-./]*$/.test(part)) ? parts.join(", ") : strip(v.definition);
}
const BUCKETS: [string, string, string][] = [
  ["Top 3", "#1E3A8A", "#fff"],
  ["4–10", "#2563EB", "#fff"],
  ["11–20", "#93C5FD", "#111827"],
  ["21+", "#E5E7EB", "#111827"],
];
const ordinal = (n: number) =>
  n + (["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || "th");

/** The same wording the daily view uses for a section, applied to a query group. */
export function phraseVerdict(p: Phrase): string {
  const [now, before] = p.clicks;
  if (now == null || !before) return "No comparison";
  const change = (now - before) / before;
  if (Math.abs(change) < 0.05) return "Normal noise";
  if (change > 0) return "Growing";
  if ((p.urls_per_query || 0) >= 2) return "Cannibalised";
  let falls = 0;
  for (let i = 0; i + 1 < p.clicks.length; i++) {
    const a = p.clicks[i],
      b = p.clicks[i + 1];
    if (a == null || b == null || a >= b) break;
    falls++;
  }
  return falls >= 3 ? "Sustained decline" : falls === 2 ? "Early decline" : "Down this period";
}
export const verdictTone = (v: string) => (v === "Cannibalised" ? "red" : statusTone(v));

function Buckets({ label, shares, strong }: { label: string; shares: number[]; strong?: boolean }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "110px minmax(0,1fr)", gap: 12, alignItems: "center" }}>
      <span style={strong ? { fontWeight: 600 } : { color: "#4B5563" }}>{label}</span>
      <span className="dq-split" style={{ height: 26, fontWeight: 600 }}>
        {BUCKETS.map(([name, background, color], i) => (
          <span
            key={name}
            title={`${name}: ${shares[i]}% of queries`}
            style={{
              width: shares[i] + "%",
              background,
              color,
              padding: shares[i] >= 9 ? "5px 8px" : 0,
              overflow: "hidden",
              whiteSpace: "nowrap",
              fontSize: 13,
            }}
          >
            {shares[i] >= 9 ? `${name}${shares[i] >= 16 ? " · " + shares[i].toFixed(0) + "%" : ""}` : ""}
          </span>
        ))}
      </span>
    </div>
  );
}
/** Shown only when a section now earns a fraction of what it did in the stored weeks. */
function Collapse({ v }: { v: View }) {
  const weeks = v.history || [];
  const now = weeks[0]?.clicks;
  const known = weeks.filter((w) => w.clicks != null);
  const peak = known.reduce((best, w) => (w.clicks! > best.clicks! ? w : best), known[0]);
  if (now == null || !peak || peak.clicks! < 50 || now >= 0.2 * peak.clicks!) return null;
  const healthy = weeks.findIndex((w) => w.clicks != null && w.clicks >= 0.5 * peak.clicks!);
  const fell = healthy > 0 ? weeks[healthy - 1] : null;
  const oldest = [...weeks].reverse();
  return (
    <Card label="Clicks stopped" style={{ borderColor: "#FCD34D", background: "#FFFBEB" }}>
      <div className="dq-between" style={{ alignItems: "flex-start", gap: 24 }}>
        <div style={{ flex: "1 1 420px", minWidth: 0 }}>
          <h2>Most of this section’s clicks stopped{fell ? ` in the week of ${span(fell.start, fell.end)}` : ""}</h2>
          <p className="dq-lede" style={{ margin: "6px 0 0" }}>
            It earned <b>{whole(peak.clicks)}</b> clicks in {span(peak.start, peak.end)} and{" "}
            <b>{whole(now)}</b> in the last {v.days} days. Check a few of these URLs in Search
            Console’s URL Inspection to see whether Google still indexes them, then save what you
            find in organIQ Brain.
          </p>
        </div>
        <div style={{ flex: "0 1 300px", minWidth: 200 }}>
          <Lbl>Clicks a week, last {weeks.length} weeks</Lbl>
          <div className="dq-cols" style={{ height: 56, marginTop: 8 }}>
            {oldest.map((w) => (
              <div
                key={w.start}
                title={`${span(w.start, w.end)}: ${w.clicks == null ? "not all days stored" : whole(w.clicks) + " clicks"}`}
                style={{
                  height: Math.max(2, (54 * (w.clicks || 0)) / peak.clicks!),
                  background: w.clicks == null ? "#E5E7EB" : "#B45309",
                }}
              />
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}
function HealthRow({ label, value, cls = "" }: { label: string; value: ReactNode; cls?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 0", borderTop: "1px solid #F0F1F3" }}>
      <span>{label}</span>
      <span className={"dq-strong " + cls} style={{ whiteSpace: "nowrap" }}>
        {value}
      </span>
    </div>
  );
}

export function SectionPage({
  id,
  site,
  params,
  navigate,
  tools,
  notices,
}: {
  id: number;
  site: Site;
  params: string;
  navigate: (id: string) => void;
  tools: ReactNode;
  notices?: ReactNode;
}) {
  const query = new URLSearchParams(params);
  query.set("section", String(id));
  const view = useResource<View>(site.id, "section", true, query.toString());
  const all = useResource<SectionRow[]>(site.id, "sections");
  const recs = useResource<Rec[]>(site.id, "recommendations");
  const ga4 = useGa4(site.id, params);
  const vitals = useVitals(site.id);
  const v = view.data;
  const siblings = latestSections(all.data);
  const name = v?.name || siblings.find((s) => s.id === id)?.name || "Section";
  const switcher = (
    <div className="dq-chips">
      {siblings.map((s) => (
        <Chip
          key={s.id}
          tone={s.id === id ? "dark" : "outline"}
          onClick={s.id === id ? undefined : () => navigate("section-" + s.id)}
        >
          {s.name}
        </Chip>
      ))}
      {tools}
    </div>
  );
  if (view.error)
    return (
      <Page title={name} actions={switcher} notices={notices}>
        <div className="notice error" role="alert">
          {view.error.message}
        </div>
      </Page>
    );
  if (!v)
    return (
      <Page title={name} actions={switcher} notices={notices}>
        <Card>
          <Skeleton rows={4} />
        </Card>
      </Page>
    );
  const m = v.metrics,
    old = v.previous,
    n = v.days;
  const diff = (key: keyof Measures) =>
    m?.[key] != null && old?.[key] != null ? m[key]! - old[key]! : null;
  const analytics = ga4.data?.connected
    ? ga4.data.sections?.find((s) => s.name === v.name)
    : undefined;
  // The first of this section's most-clicked pages that Chrome reports on.
  const lcp = vitals.data?.sections
    ?.find((s) => s.id === v.id)
    ?.pages.find((p) => p.phone?.metrics.lcp)?.phone?.metrics.lcp;
  const pageOne = (shares: number[]) => shares[0] + shares[1];
  // A share of no queries is not a baseline.
  const shift =
    v.buckets.before?.queries && v.buckets.now.queries
      ? pageOne(v.buckets.now.shares) - pageOne(v.buckets.before.shares)
      : null;
  const mine = (recs.data || []).filter((x) => x.section === v.name);
  const cols =
    "minmax(0,1.6fr) minmax(0,.9fr) minmax(0,.8fr) minmax(0,1.1fr) minmax(0,1fr) minmax(0,1.3fr)";
  const impressions = diff("impressions"),
    position = diff("position");
  return (
    <Page
      title={v.name}
      sub={
        <>
          {v.kind === "prefix" ? "URLs under " : v.kind === "regex" ? "URLs matching " : ""}
          <span className="dq-url">{ruleText(v)}</span> ·{" "}
          {whole(v.pages)} pages with impressions · last {n} days,{" "}
          {span(v.start, v.end)}
        </>
      }
      actions={switcher}
      notices={notices}
    >
      <section aria-label="Section numbers" className="dq-grid">
        <Kpi
          label={`Clicks · ${n} days`}
          value={m?.clicks}
          delta={
            diff("clicks") == null
              ? "No comparison period stored"
              : `${pct(diff("clicks"), old!.clicks)} vs prev ${n} days`
          }
          deltaClass={tone(diff("clicks"))}
          note={
            v.falls >= 2
              ? `${ordinal(v.falls)} weekly fall in a row`
              : v.falls === 1
                ? "First weekly fall"
                : "Not falling week on week"
          }
        />
        <Kpi
          label={`Impressions · ${n} days`}
          value={m?.impressions}
          delta={
            impressions == null
              ? "No comparison period stored"
              : `${pct(impressions, old!.impressions)} vs prev ${n} days`
          }
          deltaClass={tone(impressions)}
          note={
            position == null
              ? undefined
              : Math.abs(position) >= 1
                ? `Average position ${old!.position!.toFixed(1)} → ${m!.position!.toFixed(1)}`
                : `Position steady at ${m!.position!.toFixed(1)}`
          }
        />
        <Kpi
          label="Click-through rate"
          value={m?.ctr}
          format={(x) => x.toFixed(2) + "%"}
          delta={diff("ctr") == null ? "No comparison period stored" : `${signed(diff("ctr"), 2)} pp`}
          deltaClass={tone(diff("ctr"))}
          note={
            diff("ctr") != null && Math.abs(diff("ctr")!) < 0.05 * (old!.ctr || 0)
              ? "Within normal range"
              : `vs prev ${n} days`
          }
        />
        <Kpi
          label="Applications from this section (GA4)"
          value={analytics?.applications}
          format={whole}
          loading={ga4.isLoading}
          delta={
            analytics
              ? analytics.applications_change == null
                ? "No comparison period"
                : `${sign(analytics.applications_change)}${Math.abs(analytics.applications_change * 100).toFixed(1)}% vs prev ${n} days`
              : ga4.isLoading
                ? undefined
                : "No matching GA4 page group"
          }
          deltaClass={analytics ? tone(analytics.applications_change) : "dq-flat"}
          note={
            analytics?.per_session != null
              ? `${analytics.per_session.toFixed(2)} per organic session`
              : ga4.data && !ga4.data.connected
                ? ga4.data.detail
                : undefined
          }
        />
      </section>

      <Collapse v={v} />

      <Card label="Ranking buckets">
        <h2>
          Are rankings going down?{" "}
          {shift == null
            ? v.buckets.before
              ? "Too few queries to compare with four weeks ago"
              : "No comparison stored for four weeks ago"
            : shift <= -2
              ? "Yes: queries are sliding off page 1"
              : shift >= 2
                ? "No: more queries are on page 1"
                : "No: the mix is steady"}
        </h2>
        <p className="dq-lede" style={{ marginBottom: 14 }}>
          {v.buckets.brand_excluded ? "Non-brand queries" : "Queries"} with
          impressions, by average position, this {n === 7 ? "week" : "period"} vs 4
          weeks ago ({whole(v.buckets.now.queries)} {v.buckets.now.queries === 1 ? "query" : "queries"} now
          {v.buckets.before ? `, ${whole(v.buckets.before.queries)} then` : ""}).
        </p>
        {v.buckets.now.queries ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 13 }}>
            {v.buckets.before && <Buckets label="4 weeks ago" shares={v.buckets.before.shares} />}
            <Buckets label={n === 7 ? "This week" : "This period"} shares={v.buckets.now.shares} strong />
          </div>
        ) : (
          <Empty>
            Search Console reported no page rows for this section in these dates.
          </Empty>
        )}
      </Card>

      <Card label="Query clusters">
        <h2 style={{ marginBottom: 4 }}>Query clusters</h2>
        <div className="dq-rows">
          <Row head cols={cols}>
            <span>Cluster</span>
            <span>Clicks {n}d</span>
            <span>Change</span>
            <span>Position</span>
            <span>URLs ranking</span>
            <span>Verdict</span>
          </Row>
          {v.phrases.map((p) => {
            const change = p.clicks[0] != null && p.clicks[1] ? p.clicks[0] - p.clicks[1] : null;
            const last = p.position[p.position.length - 1];
            const verdict = phraseVerdict(p);
            return (
              <Row key={p.label} cols={cols}>
                <span className="dq-strong" style={{ textTransform: "capitalize" }}>
                  {p.label}
                </span>
                <span className="dq-num">{compact(p.clicks[0])}</span>
                <span className={"dq-num dq-strong " + tone(change)}>
                  {change == null ? "—" : pct(change, p.clicks[1])}
                </span>
                <span className="dq-num">
                  {last != null && p.position[0] != null
                    ? `${last.toFixed(1)} → ${p.position[0].toFixed(1)}`
                    : (p.position[0]?.toFixed(1) ?? "—")}
                </span>
                <span className={(p.urls_per_query || 0) >= 2 ? "dq-crit dq-strong" : ""}>
                  {p.urls_per_query == null
                    ? "—"
                    : p.urls_per_query >= 1.5
                      ? `${p.urls_per_query.toFixed(1).replace(/\.0$/, "")} per query`
                      : "1"}
                </span>
                <span>
                  <Chip tone={verdictTone(verdict)}>{verdict}</Chip>
                </span>
              </Row>
            );
          })}
        </div>
        {!v.phrases.length && (
          <Empty>Not enough queries share a phrase in this section yet.</Empty>
        )}
        {v.phrases.length > 0 && (
          <p className="dq-foot" style={{ margin: "10px 0 0" }}>
            Clusters are the phrases shared by at least three non-brand queries,
            weighted by impressions. Position compares four weeks ago with now.
          </p>
        )}
      </Card>

      <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))" }}>
        <Card label="Page health">
          <Lbl>Page health</Lbl>
          <div style={{ display: "flex", flexDirection: "column", fontSize: 14, marginTop: 8 }}>
            <HealthRow
              label="New pages earning impressions"
              value={v.health.new_pages == null ? "—" : `${whole(v.health.new_pages)} this ${n === 7 ? "week" : "period"}`}
            />
            <HealthRow
              label="Queries with two or more URLs ranking"
              value={whole(v.health.competing)}
              cls={v.health.competing ? "dq-crit" : ""}
            />
            <HealthRow label="Pages with clicks" value={`${whole(v.health.with_clicks)} of ${whole(v.pages)}`} />
            <HealthRow
              label="Pages that lost all their clicks"
              value={v.health.lost_clicks == null ? "—" : whole(v.health.lost_clicks)}
            />
            <HealthRow label="Googlebot errors (server logs)" value="Not connected" cls="dq-flat" />
            <HealthRow
              label="Mobile LCP, top page (Chrome UX Report)"
              value={
                vitals.isLoading
                  ? "…"
                  : !vitals.data?.connected
                    ? "Not connected"
                    : lcp
                      ? `${vitalText("lcp", lcp.p75)} · ${ratingLabel(lcp)}`
                      : "No data"
              }
              cls={lcp ? vitalClass(lcp) : "dq-flat"}
            />
          </div>
        </Card>
        <Card label="Recommendations in this section">
          <Lbl>Recommendations live in this section</Lbl>
          <div style={{ display: "flex", flexDirection: "column", fontSize: 14, marginTop: 8 }}>
            {mine.slice(0, 4).map((x) => (
              <div key={x.id} style={{ padding: "9px 0", borderTop: "1px solid #F0F1F3" }}>
                <b>{x.title}</b>
                <div className="dq-between dq-note" style={{ marginTop: 2 }}>
                  <span>{x.live ? `Live ${day(x.live)}` : `Shared ${day(x.shared)}`}</span>
                  <Chip tone={VERDICT[x.state][1]}>
                    {x.state === "measuring" ? `Too early · day ${x.live_days} of 28` : VERDICT[x.state][0]}
                  </Chip>
                </div>
              </div>
            ))}
            {!mine.length && (
              <div className="dq-note" style={{ padding: "9px 0", borderTop: "1px solid #F0F1F3" }}>
                Nothing logged for this section yet.
              </div>
            )}
          </div>
          <button className="dq-link" style={{ marginTop: 10 }} onClick={() => navigate("initiatives")}>
            Open tracker →
          </button>
        </Card>
      </div>
    </Page>
  );
}
