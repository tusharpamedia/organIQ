"use client";
import { useState, type ReactNode } from "react";
import {
  askOrganiq,
  type Driver,
  type Report,
  type Session,
  type Site,
} from "../lib/data";
import { pace, useGa4 } from "./Ga4";
import { VitalCell, measuredPage, useVitals } from "./Vitals";
import {
  useResource,
  useSave,
  type ClientReview,
  type Question,
  type QueueItem,
  type Rec,
  type Sitemaps,
  type TeamReview,
} from "./hooks";
import { SignalRow, clock, period, proper, reviewState, rich, stamp } from "./review";
import {
  Card,
  Chip,
  Empty,
  Kpi,
  Lbl,
  Legend,
  LineChart,
  Page,
  SERIES,
  Skeleton,
  addDays,
  compact,
  day,
  path,
  pct,
  rolling,
  sign,
  signed,
  slug,
  span,
  tone,
  whole,
  type Marker,
  type Series,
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
const fraction = (value: number | null | undefined) =>
  value == null ? null : sign(value) + Math.abs(value * 100).toFixed(1) + "%";

/* Bridge: how last period's clicks became this period's. */
const CAUSE = {
  demand: ["Fewer searches", "More searches"],
  rankings: ["Lower rankings", "Higher rankings"],
  ctr: ["Lower CTR", "Higher CTR"],
} as const;
const OUTSIDE = "#8B5CF6",
  GAIN = "#93C5FD",
  ISSUE = "#EA580C",
  REST = "#CBD5E1";
type Step = { top: string; under: string; value: number; color: string; title: string };

function bridgeSteps(drivers: Driver[], net: number): Step[] {
  const parts = drivers
    .flatMap((d) =>
      d.split?.matched
        ? (["demand", "rankings", "ctr"] as const).map((key) => ({
            key,
            section: d.name,
            value: d.split![key],
          }))
        : [],
    )
    .filter((p) => Math.abs(p.value) >= 1)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    .slice(0, 4);
  const ordered = [
    ...parts.filter((p) => p.value > 0),
    ...parts.filter((p) => p.value < 0).reverse(),
  ];
  const steps: Step[] = ordered.map((p) => ({
    top: CAUSE[p.key][p.value > 0 ? 1 : 0],
    under: p.section.length > 16 ? p.section.slice(0, 15) + "…" : p.section,
    value: p.value,
    color: p.key === "demand" ? OUTSIDE : p.value > 0 ? GAIN : ISSUE,
    title: `${CAUSE[p.key][p.value > 0 ? 1 : 0]} on ${p.section}: ${signed(p.value)} clicks`,
  }));
  const rest = net - parts.reduce((sum, p) => sum + p.value, 0);
  if (Math.abs(rest) >= 1)
    steps.push({
      top: "Rest of site",
      under: "not split",
      value: rest,
      color: REST,
      title: `Pages outside saved sections, and queries reported in only one period: ${signed(rest)} clicks`,
    });
  return steps;
}

function Bridge({ from, to, steps, n }: { from: number; to: number; steps: Step[]; n: number }) {
  const levels = [from];
  steps.forEach((s) => levels.push(levels[levels.length - 1] + s.value));
  const low = Math.min(...levels, to),
    high = Math.max(...levels, to);
  // Start the axis below the lowest level so the steps are readable.
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(high - low, 1))));
  const floor = Math.max(0, Math.floor((low - (high - low) * 0.6) / unit) * unit);
  const T = 56,
    B = 250;
  const y = (v: number) => B - ((B - T) * (v - floor)) / (high - floor || 1);
  const count = steps.length + 2;
  const slot = 696 / count;
  const width = Math.min(46, slot * 0.6);
  const x = (i: number) => 56 + slot * i + (slot - width) / 2;
  const label = `Clicks bridge from ${compact(from)} in the previous ${n} days to ${compact(to)}: ${steps
    .map((s) => `${s.top} ${s.under} ${signed(s.value)}`)
    .join(", ")}`;
  const ends = [
    { i: 0, value: from, color: "#94A3B8", text: `Previous ${n} days` },
    { i: count - 1, value: to, color: "#475569", text: `Last ${n} days` },
  ];
  return (
    <svg className="dq-bridge" viewBox="0 0 760 312" role="img" aria-label={label}>
      <text x="50" y="22" fontSize="11" fill="#6B7280">
        Clicks, axis starts at {compact(floor)}
      </text>
      <line x1="48" y1={B} x2="752" y2={B} stroke="#D1D5DB" />
      {ends.map((e) => (
        <g key={e.i}>
          <rect className="bar" x={x(e.i)} y={y(e.value)} width={width} height={B - y(e.value)} rx="3" fill={e.color} />
          <text x={x(e.i) + width / 2} y={y(e.value) - 8} fontSize="13" fontWeight="700" fill="#111827" textAnchor="middle">
            {compact(e.value)}
          </text>
          <text x={x(e.i) + width / 2} y="268" fontSize="11.5" fontWeight="600" fill="#374151" textAnchor="middle">
            {e.text}
          </text>
        </g>
      ))}
      {steps.map((s, i) => {
        const before = levels[i],
          after = levels[i + 1];
        const top = y(Math.max(before, after));
        return (
          <g key={i}>
            <title>{s.title}</title>
            <line x1={x(i) + width} y1={y(before)} x2={x(i + 1)} y2={y(before)} stroke="#9CA3AF" strokeDasharray="2 3" />
            <rect
              className="bar"
              style={{ animationDelay: `${(i + 1) * 70}ms` }}
              x={x(i + 1)}
              y={top}
              width={width}
              height={Math.max(2, Math.abs(y(before) - y(after)))}
              rx="3"
              fill={s.color}
            />
            <text x={x(i + 1) + width / 2} y={top - 7} fontSize="12.5" fontWeight="700" fill={s.value > 0 ? "#1D4ED8" : "#B45309"} textAnchor="middle">
              {signed(s.value)}
            </text>
            <text x={x(i + 1) + width / 2} y="268" fontSize="11.5" fill="#374151" textAnchor="middle">
              {s.top}
            </text>
            <text x={x(i + 1) + width / 2} y="283" fontSize="11.5" fill="#6B7280" textAnchor="middle">
              {s.under}
            </text>
          </g>
        );
      })}
      <line x1={x(count - 2) + width} y1={y(to)} x2={x(count - 1)} y2={y(to)} stroke="#9CA3AF" strokeDasharray="2 3" />
    </svg>
  );
}

/* Recommendations that went live recently, with where their verdict stands. */
function recLine(rec: Rec): { dot: string; mark: string; value: string; chip: [Tone, string] } {
  const against = rec.reference_name ? ` vs ${rec.reference_name}` : "";
  const net = rec.net == null ? "" : `${signed(rec.net, 1)}${rec.reference_name ? " pts" : "%"}${against}`;
  if (rec.state === "worked") return { dot: "green", mark: "✓", value: net, chip: ["green", "Worked"] };
  if (rec.state === "hurt") return { dot: "orange", mark: "↓", value: net, chip: ["red", "Hurt"] };
  if (rec.state === "none") return { dot: "", mark: "–", value: net, chip: ["grey", "No effect"] };
  if (rec.state === "measuring") {
    const early = rec.net != null && Math.abs(rec.net) >= 5;
    return {
      dot: early ? (rec.net! > 0 ? "blue" : "orange") : "",
      mark: early ? (rec.net! > 0 ? "↑" : "↓") : "◷",
      value: net || "Measuring",
      chip: early
        ? [rec.net! > 0 ? "blue" : "orange", "Early signal"]
        : ["grey", `Verdict ${day(addDays(rec.live!, 28))}`],
    };
  }
  return { dot: "", mark: "◷", value: "", chip: VERDICT[rec.state] ? [VERDICT[rec.state][1], VERDICT[rec.state][0]] : ["grey", rec.state] };
}

function Moves({ r, n }: { r: Report; n: number }) {
  const wins = r.gains || [],
    losses = r.losses || [];
  const top = Math.max(1, ...wins.map((w) => w.delta), ...losses.map((l) => -l.delta));
  const LOSS: Record<string, string> = {
    cannibalisation: "Two URLs compete",
    rankings: "Lower rankings",
    demand: "Fewer searches",
    ctr: "Lower CTR, same rank",
    mixed: "No single cause",
  };
  const row = (
    item: { name: string; section: string; delta: number; kind: string; cause: string },
    up: boolean,
    title: string,
  ) => {
    const chip: Tone =
      item.kind === "demand" ? "purple" : ["mixed", "new"].includes(item.kind) ? "grey" : up ? "blue" : "orange";
    return (
      <div className="dq-move" key={item.name} title={title}>
        <b>{path(item.name) === "/" ? "Home page" : slug(item.name)}</b>
        <div className={"amount " + (up ? "dq-up" : "dq-down")}>
          <i
            style={{
              width: Math.max(4, Math.round((90 * Math.abs(item.delta)) / top)),
              background: up ? "#1D4ED8" : "#C2410C",
            }}
          />
          {signed(item.delta)}
        </div>
        <small>{item.section || path(item.name)}</small>
        <span className="why">
          <Chip tone={chip}>{up ? item.cause : LOSS[item.kind] || item.cause}</Chip>
        </span>
      </div>
    );
  };
  return (
    <Card label="Winners and losers">
      <div className="dq-between">
        <h2>Winners and losers this {n === 7 ? "week" : "period"}</h2>
        <span className="dq-note">Pages by clicks gained or lost vs previous {n} days</span>
      </div>
      <div className="dq-moves">
        <div>
          <p className="dq-lbl" style={{ color: "#1D4ED8", marginBottom: 2 }}>
            Winners
          </p>
          {wins.map((w) => row(w, true, `${path(w.name)} · ${w.cause}`))}
          {!wins.length && (
            <Empty>
              {r.gains ? "No page gained clicks against the comparison period." : "Winners appear after the next data refresh."}
            </Empty>
          )}
        </div>
        <div>
          <p className="dq-lbl" style={{ color: "#C2410C", marginBottom: 2 }}>
            Losers
          </p>
          {losses.map((l) => row(l, false, `${path(l.name)} · ${l.cause}. ${l.check}`))}
          {!losses.length && <Empty>No page lost clicks against the comparison period.</Empty>}
        </div>
      </div>
    </Card>
  );
}

/** The client's question box, with the replies to what they asked before. */
function AskTeam({
  site,
  csrf,
  agency,
}: {
  site: Site;
  csrf: string;
  agency: string;
}) {
  const asked = useResource<Question[]>(site.id, "questions");
  const { save, busy, error } = useSave(site.id, csrf);
  return (
    <div className="dq-reveal" style={{ display: "grid", gap: 8 }}>
      <form
        className="dq-ask team"
        aria-label="Ask your SEO team"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const text = String(new FormData(form).get("q") || "").trim();
          if (text) save("questions", { text }).then(() => form.reset(), () => {});
        }}
      >
        <label htmlFor="ask-team">Ask your SEO team</label>
        <input
          id="ask-team"
          name="q"
          type="text"
          maxLength={1000}
          placeholder="Anything about these numbers, e.g. why did listing pages drop this week?"
        />
        <span className="hint">{agency} replies within one working day</span>
        <button className="dq-btn dark" disabled={busy}>
          Send
        </button>
      </form>
      {error && (
        <p role="alert" className="notice error">
          {error.message}
        </p>
      )}
      {(asked.data || []).slice(0, 3).map((q) => (
        <div key={q.id} className="dq-box" style={{ fontSize: 14 }}>
          <b>You asked, {day(q.created)}:</b> {q.text}
          <div className="dq-note" style={{ marginTop: 4, color: q.reply ? "#374151" : undefined }}>
            {q.reply ? (
              <>
                <b>
                  {agency}, {day(q.replied)}:
                </b>{" "}
                {q.reply}
              </>
            ) : (
              `Sent to ${agency}. Waiting for a reply.`
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Today({
  r,
  site,
  session,
  params,
  navigate,
  tools,
  notices,
  insights,
  synced,
}: {
  r: Report;
  site: Site;
  session: Session;
  params: string;
  navigate: (id: string) => void;
  tools: ReactNode;
  notices?: ReactNode;
  insights?: ReactNode;
  /** When Search Console was last read. */
  synced?: string | null;
}) {
  const client = site.role === "viewer";
  const viewer = client;
  const ga4 = useGa4(site.id, params);
  const vitals = useVitals(site.id);
  const maps = useResource<Sitemaps>(site.id, "sitemaps");
  const recs = useResource<Rec[]>(site.id, "recommendations");
  // One address: a team login gets the queue, a client login only approved text.
  const review = useResource<TeamReview | ClientReview>(site.id, "review");
  const team = viewer ? undefined : (review.data as TeamReview | undefined);
  const { save, busy, error } = useSave(site.id, session.csrf);
  const [editing, setEditing] = useState(false);
  const [range, setRange] = useState(90);
  const [compare, setCompare] = useState(false);

  const published = viewer ? (review.data as ClientReview | undefined) : team?.client;
  const loadingText = review.isLoading;
  const agency = published?.agency || "your SEO team";
  const clientName = proper(site.client);
  const previous = r.baselines?.find((b) => b.comparison === "previous");
  const weekday = r.baselines?.find((b) => b.comparison === "weekday");
  const n = r.days;
  const fresh = r.preliminary_days?.length || 0;
  const m = r.metrics;
  const a = previous?.comparable ? previous.changes : null;
  const b = weekday?.comparable ? weekday.changes : null;

  const big = (key: "clicks" | "impressions", foot: ReactNode) => (
    <Kpi
      label={`${key === "clicks" ? "Clicks" : "Impressions"} · ${n} days`}
      value={m[key]}
      delta={
        a?.[key] == null || m[key] == null
          ? "No comparison period stored"
          : `${pct(a[key], m[key]! - a[key]!)} vs prev ${n} days`
      }
      deltaClass={tone(a?.[key])}
      note={
        b?.[key] != null && m[key] != null
          ? `${pct(b[key], m[key]! - b[key]!)} vs 4-week weekday avg`
          : undefined
      }
      foot={foot}
    />
  );

  // Trend: seven-day average of each section's daily clicks.
  const trends = [...(r.section_trends || [])].sort(
    (x, y) =>
      y.points.reduce((s, p) => s + (p.clicks || 0), 0) -
      x.points.reduce((s, p) => s + (p.clicks || 0), 0),
  );
  const stored = trends[0]?.points.map((p) => p.date) || [];
  const smooth = trends.map((t) => rolling(t.points.map((p) => p.clicks)));
  const size = Math.min(range, stored.length);
  const dates = stored.slice(-size);
  const canCompare = stored.length >= 2 * range + 6;
  const comparing = compare && canCompare;
  const series: Series[] = trends.flatMap((t, i) => {
    const color = SERIES[i % SERIES.length];
    const now = { name: t.name, color, values: smooth[i].slice(-size) };
    return comparing
      ? [
          {
            name: t.name + ", previous",
            color,
            values: smooth[i].slice(-2 * size, -size),
            faded: true,
          },
          now,
        ]
      : [now];
  });
  const markers: Marker[] = (r.trend_markers || [])
    .map((mark) => ({ ...mark, index: dates.indexOf(mark.day) }))
    .filter((mark) => mark.index >= 0)
    .slice(-4)
    .map((mark) =>
      mark.kind === "update"
        ? {
            index: mark.index,
            color: "#6D28D9",
            label: `${mark.title} · ${day(mark.day)} · from organIQ Brain`,
          }
        : mark.kind === "sitemap"
          ? { index: mark.index, color: "#4B5563", label: `Sitemap submitted · ${day(mark.day)}` }
          : { index: mark.index, color: "#1D4ED8", label: `Rec: ${mark.title} · ${day(mark.day)}` },
    );
  const story = trends
    .map((t, i) => {
      const values = smooth[i];
      const last = values[values.length - 1];
      const before = values[values.length - 29];
      if (!values.some((v) => v)) return `${t.name} has no page rows in Search Console`;
      if (last == null || !before) return "";
      const move = (100 * (last - before)) / before;
      return Math.abs(move) < 5
        ? `${t.name} is flat over four weeks`
        : `${t.name} is ${move < 0 ? "down" : "up"} ${Math.abs(move).toFixed(0)}% over four weeks`;
    })
    .filter(Boolean)
    .join(". ");

  const net = previous?.comparable ? r.changes.clicks : null;
  const steps = net == null ? [] : bridgeSteps(r.drivers || [], net);
  const live = (recs.data || [])
    .filter((x) => x.live && x.state !== "scheduled")
    .sort((x, y) => y.live!.localeCompare(x.live!));
  const maplist = maps.data?.sitemaps || [];
  const broken = maplist.filter((s) => Number(s.errors) > 0);
  const latestRead = [...maplist]
    .filter((s) => s.lastDownloaded)
    .sort((x, y) => y.lastDownloaded!.localeCompare(x.lastDownloaded!))[0];

  // Review: what organIQ wrote, and who can see it.
  const items = team?.items || [];
  const verdict = items.find((item) => item.kind === "verdict");
  const signals = items.filter((item) => item.kind === "signal");
  const waiting = items.filter((item) => item.status === "waiting").length;
  const auto = items.filter((item) => item.status === "auto").length;
  const unanswered = (team?.questions || []).filter((q) => !q.reply).length;
  const sees = team?.client_day
    ? `the ${day(team.client_day)} version (${period(team.client.start, team.client.end)})`
    : "nothing from organIQ yet";
  // More than a day and a half without a read means the daily run did not happen.
  const overdue = !!synced && Date.now() - Date.parse(synced) > 36 * 3600e3;
  const decide = (item: QueueItem, action: string, content?: Record<string, string>) =>
    save("review", { action, id: item.id, content }).then(() => setEditing(false), () => {});
  const stale = team && team.day !== team.today;

  return (
    <Page
      title="Today"
      sub={
        client ? (
          <>
            {n} days: {span(r.start, r.end)}
            {published?.day
              ? ` · version of ${day(published.day)}, reviewed by ${agency}`
              : " · the latest days in Search Console"}
          </>
        ) : (
          <>
            Latest {n} days Google has reported: {span(r.start, r.end)} · Search
            Console runs about 2 days behind
            {synced ? ` · last read ${stamp(synced)}` : ""}
            {fresh ? ` · the latest ${fresh} ${fresh === 1 ? "day is" : "days are"} preliminary` : ""}{" "}
            <Chip tone="dark">Team view</Chip>
            {overdue && (
              <>
                {" "}
                <Chip tone="amber" title="The daily run reads Search Console every morning. Use Refresh data to read it now.">
                  Not refreshed since {day(synced)}
                </Chip>
              </>
            )}
          </>
        )
      }
      actions={tools}
      notices={notices}
    >
      {!client && team && (
        <div className={"dq-banner dq-reveal" + (items.length && !waiting && !stale ? " calm" : "")} role="status">
          <span>
            <b>Morning review</b> ·{" "}
            {!items.length ? (
              "organIQ has not written any text for this site yet."
            ) : (
              <>
                {stale ? `latest text is from ${day(team.day)}, written` : "today’s text written"}{" "}
                {clock(team.written)}
                {team.start ? ` for ${period(team.start, team.end)}` : ""} · <b>{auto}</b> auto-approved ·{" "}
                <b>{waiting}</b> waiting ·{" "}
                {verdict?.status === "waiting"
                  ? `${clientName} sees ${sees} until you approve the verdict`
                  : `${clientName} sees ${sees}`}
                {unanswered ? ` · ${unanswered} ${unanswered === 1 ? "question" : "questions"} from ${clientName}` : ""}
              </>
            )}
          </span>
          <span style={{ flex: "none", display: "flex", gap: 8 }}>
            {(stale || !items.length) && (
              <button className="dq-btn" disabled={busy} onClick={() => save("review", { action: "write" }).catch(() => {})}>
                {busy ? "Writing…" : "Write today’s text"}
              </button>
            )}
            <button className="dq-btn dark" onClick={() => navigate("review")}>
              Open review queue →
            </button>
          </span>
        </div>
      )}
      {error && (
        <p role="alert" className="notice error">
          {error.message}
        </p>
      )}

      {client ? (
        <AskTeam site={site} csrf={session.csrf} agency={agency} />
      ) : (
        askOrganiq && (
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
        )
      )}

      <section aria-label="Headline numbers" className="dq-grid four">
        {big(
          "clicks",
          m.ctr == null ? null : (
            <>
              CTR {m.ctr.toFixed(2)}%
              {a?.ctr != null &&
                ` · ${signed(a.ctr, 2)} pp${Math.abs(a.ctr) < 0.05 * m.ctr ? ", normal range" : ""}`}
            </>
          ),
        )}
        {big(
          "impressions",
          m.position == null ? null : (
            <>
              Avg position {m.position.toFixed(1)}
              {a?.position != null && ` · was ${(m.position - a.position).toFixed(1)}`}
            </>
          ),
        )}
        <Kpi
          label="Crawl & indexing · sitemaps"
          value={maps.data?.connected ? maplist.length : null}
          format={whole}
          loading={maps.isLoading}
          delta={
            maps.data?.connected
              ? broken.length
                ? `${broken.length} with errors`
                : "None reporting errors"
              : maps.isLoading
                ? undefined
                : "Search Console sitemaps unavailable"
          }
          deltaClass={maps.data?.connected ? (broken.length ? "dq-crit" : "dq-up") : "dq-flat"}
          note={
            maps.data?.connected
              ? latestRead
                ? `Google last read one on ${day(latestRead.lastDownloaded)}`
                : "On file with Google"
              : undefined
          }
          foot="Googlebot crawl stats need server logs"
          onClick={() => navigate("health")}
        />
        <Kpi
          label={`Conversions · organic · ${n} days`}
          value={ga4.data?.connected ? ga4.data.applications : null}
          format={whole}
          loading={ga4.isLoading}
          delta={
            ga4.data?.connected
              ? ga4.data.applications_change == null
                ? "No comparison period"
                : `${fraction(ga4.data.applications_change)} applications vs prev ${n} days`
              : ga4.isLoading
                ? undefined
                : "Google Analytics not available"
          }
          deltaClass={ga4.data?.connected ? tone(ga4.data.applications_change) : "dq-flat"}
          note={
            ga4.data?.connected
              ? pace(
                  ga4.data.applications_change,
                  net != null && m.clicks ? net / (m.clicks - net) : null,
                )
              : ga4.error?.message || ga4.data?.detail
          }
          foot={
            ga4.data?.connected && ga4.data.sessions != null
              ? `Sessions ${whole(ga4.data.sessions)} · ${fraction(ga4.data.sessions_change) || "no comparison"} (GA4)`
              : undefined
          }
          onClick={() => navigate("conversions")}
        />
      </section>

      <Card label="Why clicks moved this week">
        <div className="dq-between">
          <h2>Why clicks moved this {n === 7 ? "week" : "period"}</h2>
          <Chip tone={fresh || r.coverage < n ? "amber" : "grey"}>
            {fresh
              ? `${fresh} preliminary ${fresh === 1 ? "day" : "days"}`
              : r.coverage < n
                ? `${r.coverage} of ${n} days stored`
                : "Data complete"}
          </Chip>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 24, marginTop: 14, alignItems: "flex-start" }}>
          <div style={{ flex: "3 1 520px", minWidth: 0 }}>
            {net != null && m.clicks != null && steps.length ? (
              <>
                <Bridge from={m.clicks - net} to={m.clicks} steps={steps} n={n} />
                <Legend
                  items={[
                    [GAIN, "Site gains"],
                    [ISSUE, "Site issues"],
                    [OUTSIDE, "Outside your control"],
                    [REST, "Not split by cause"],
                  ]}
                />
              </>
            ) : (
              <Empty>
                {net == null
                  ? "A complete comparison period is not stored for these dates."
                  : "Save site sections to split the change by cause."}
              </Empty>
            )}
          </div>
          <div style={{ flex: "2 1 320px", minWidth: 0 }}>
            <Lbl>Recently live recommendations</Lbl>
            {recs.isLoading && <Skeleton rows={3} />}
            {live.slice(0, 4).map((rec) => {
              const line = recLine(rec);
              return (
                <div className="dq-recrow" key={rec.id}>
                  <span className={"dot " + line.dot} aria-hidden="true">
                    {line.mark}
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <b>{rec.title}</b>
                    <small>
                      {rec.section || "Whole site"} · live {day(rec.live)}
                    </small>
                  </span>
                  <span className="end">
                    {line.value && <b className={tone(rec.net)}>{line.value}</b>}
                    <Chip tone={line.chip[0]}>{line.chip[1]}</Chip>
                  </span>
                </div>
              );
            })}
            {!recs.isLoading && !live.length && (
              <p className="dq-note" style={{ marginTop: 8 }}>
                Nothing has gone live yet. A recommendation is measured 28 days
                after it does.
              </p>
            )}
            <button className="dq-link" style={{ marginTop: 10, fontSize: 13 }} onClick={() => navigate("initiatives")}>
              All recommendations →
            </button>
          </div>
        </div>

        {client ? (
          <div className="dq-verdict">
            {loadingText ? (
              <span style={{ gridColumn: "1 / -1" }}>
                <Skeleton rows={2} />
              </span>
            ) : published?.verdict ? (
              <>
                <span className="stamp">
                  <Chip tone="green">
                    ✓ Reviewed by {agency} · {day(published.day)}
                  </Chip>
                </span>
                <span className="k">Verdict</span>
                <span>{rich(published.verdict.content.verdict)}</span>
                <span className="k next">Next</span>
                <span>{rich(published.verdict.content.next)}</span>
                {published.pending && (
                  <>
                    <span />
                    <span className="quiet">Today’s update is with your SEO team for review.</span>
                  </>
                )}
              </>
            ) : (
              <span style={{ gridColumn: "1 / -1" }} className="dq-note">
                {published?.pending
                  ? "This week’s summary is with your SEO team for review."
                  : "Your SEO team has not published a summary yet."}
              </span>
            )}
          </div>
        ) : (
          <div className="dq-verdict">
            {review.isLoading ? (
              <span style={{ gridColumn: "1 / -1" }}>
                <Skeleton rows={2} />
              </span>
            ) : !verdict ? (
              <span style={{ gridColumn: "1 / -1" }} className="dq-note">
                organIQ has not written a verdict yet. Use “Write today’s text”
                above, or wait for the morning run.
              </span>
            ) : editing ? (
              <form
                style={{ gridColumn: "1 / -1", display: "grid", gap: 8 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = new FormData(e.currentTarget);
                  decide(verdict, "approve", {
                    verdict: String(form.get("verdict")),
                    next: String(form.get("next")),
                  });
                }}
              >
                <label className="k" htmlFor="edit-verdict">
                  Verdict
                </label>
                <textarea id="edit-verdict" name="verdict" className="dq-area" rows={3} required defaultValue={verdict.content.verdict} />
                <label className="k next" htmlFor="edit-next">
                  Next
                </label>
                <textarea id="edit-next" name="next" className="dq-area" rows={2} required defaultValue={verdict.content.next} />
                <span className="dq-note">Wrap a phrase in **two asterisks** to make it bold.</span>
                <span style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button type="button" className="dq-btn small" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                  <button className="dq-btn dark small" disabled={busy}>
                    Save and approve for client
                  </button>
                </span>
              </form>
            ) : (
              <>
                <span className="k">Verdict</span>
                <span>{rich(verdict.content.verdict)}</span>
                <span className="k next">Next</span>
                <span>{rich(verdict.content.next)}</span>
                <span />
                <span className="review">
                  {verdict.status === "waiting" ? (
                    <>
                      <Chip tone={verdict.note ? "red" : "amber"}>Needs review · {verdict.reason}</Chip>
                      <span className="dq-note">
                        {clientName} sees {sees}
                      </span>
                      <button className="dq-btn small" onClick={() => setEditing(true)}>
                        Edit
                      </button>
                      <button className="dq-btn dark small" disabled={busy} onClick={() => decide(verdict, "approve")}>
                        Approve for client
                      </button>
                    </>
                  ) : (
                    <>
                      <Chip tone={verdict.status === "team" ? "grey" : "green"}>{reviewState(verdict)[0]}</Chip>
                      <span className="dq-note">
                        {verdict.status === "team"
                          ? `${clientName} sees ${sees}`
                          : verdict.decided_by
                            ? `by ${verdict.decided_by} · live for ${clientName}`
                            : `live for ${clientName}`}
                      </span>
                      {verdict.decided_by && (
                        <button className="dq-btn small" disabled={busy} onClick={() => decide(verdict, "reopen")}>
                          Reopen
                        </button>
                      )}
                    </>
                  )}
                </span>
              </>
            )}
          </div>
        )}
      </Card>

      <Card label="Clicks trend">
        <div className="dq-between">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
            <h2>Clicks, 7-day average</h2>
            <div className="dq-chips" role="group" aria-label="Chart range">
              {(
                [
                  [28, "28D"],
                  [90, "90D"],
                  [0, "6M"],
                  [0, "12M"],
                  [0, "16M"],
                ] as const
              ).map(([days, text]) =>
                days ? (
                  <Chip key={text} tone={range === days ? "dark" : "outline"} pressed={range === days} onClick={() => setRange(days)}>
                    {text}
                  </Chip>
                ) : (
                  <Chip key={text} tone="outline" title={`Needs more history than the ${stored.length} days stored`}>
                    <span style={{ opacity: 0.45 }}>{text}</span>
                  </Chip>
                ),
              )}
            </div>
            <Chip
              tone="indigo"
              pressed={comparing}
              onClick={() => (canCompare ? setCompare(!compare) : setRange(28))}
              title={canCompare ? undefined : "Comparing needs twice the range stored. Switches to 28 days."}
            >
              Compare: {comparing ? "on" : "off"}
            </Chip>
          </div>
          <Legend line items={trends.map((t, i) => [SERIES[i % SERIES.length], t.name])} />
        </div>
        <p className="dq-lede">
          {story ? story + "." : "Save site sections to compare their click trends here."}
        </p>
        {series.length ? (
          <LineChart
            key={range + (comparing ? "c" : "")}
            series={series}
            labels={dates.map((d) => day(d))}
            markers={markers}
            label={"Line chart of daily clicks by site section. " + story}
          />
        ) : (
          <Empty>No saved sections yet.</Empty>
        )}
        {comparing && (
          <p className="dq-foot" style={{ margin: "4px 0 0" }}>
            Faded dotted lines: previous {size} days ({span(stored[stored.length - 2 * size], stored[stored.length - size - 1])}), aligned by weekday
          </p>
        )}
        {r.truncated && series.length > 0 && (
          <p className="dq-foot" style={{ margin: "8px 0 0" }}>
            Sections are built from the page rows Search Console reports, which
            are capped each day, so they add up to less than site clicks.
          </p>
        )}
      </Card>

      <Card label="Signals">
        <div className="dq-between">
          <div>
            <h2>Signals</h2>
            <p className="dq-lede" style={{ margin: "4px 0 0" }}>
              {client
                ? "Early signs your SEO team is watching"
                : "What organIQ spotted in the stored data before it shows in your clicks"}
            </p>
          </div>
          <div className="dq-chips">
            {client
              ? !!published?.signals.length && (
                  <Chip tone="green">
                    ✓ Reviewed by {agency} · {day(published.day)}
                  </Chip>
                )
              : !!signals.length && (
                  <Chip tone="grey">
                    {(
                      [
                        ["auto", "auto-approved"],
                        ["waiting", "waiting"],
                        ["approved", "approved"],
                        ["team", "team only"],
                      ] as const
                    )
                      .map(([status, text]) => [signals.filter((s) => s.status === status).length, text] as const)
                      .filter(([count]) => count)
                      .map(([count, text]) => `${count} ${text}`)
                      .join(" · ")}
                  </Chip>
                )}
          </div>
        </div>
        {loadingText ? (
          <Skeleton rows={3} />
        ) : client ? (
          published?.signals.length ? (
            published.signals.map((s, i) => <SignalRow key={s.id} n={i + 1} content={s.content} />)
          ) : (
            <Empty>No signals from your SEO team right now.</Empty>
          )
        ) : signals.length ? (
          signals.map((s, i) => (
            <SignalRow
              key={s.id}
              n={i + 1}
              content={s.content}
              state={
                <span className="state" style={{ color: reviewState(s)[1] }}>
                  · {reviewState(s)[0]}
                </span>
              }
            />
          ))
        ) : (
          <Empty>organIQ found no signal in the stored data today.</Empty>
        )}
      </Card>

      <Moves r={r} n={n} />

      <div className="dq-grid wide">
        <Card id="crawl" label="Crawl and indexing" lift>
          <Lbl>Crawl &amp; indexing</Lbl>
          {maps.isLoading ? (
            <div className="dq-kpi-value small">…</div>
          ) : maps.data?.connected ? (
            <>
              <div className="dq-kpi-value small">{whole(maplist.length)}</div>
              <div className="dq-note">sitemaps on file with Google (Search Console)</div>
              <div className={"dq-kpi-delta " + (broken.length ? "dq-crit" : "dq-up")}>
                {broken.length ? `${broken.length} with errors` : "None reporting errors"}
              </div>
              <div className="dq-stack dq-divide">
                {latestRead && (
                  <span>
                    Last read: {path(latestRead.path)} · {day(latestRead.lastDownloaded)}
                  </span>
                )}
                <span>
                  Pending: {maplist.filter((s) => s.isPending).length} · Warnings:{" "}
                  {whole(maplist.reduce((sum, s) => sum + Number(s.warnings || 0), 0))}
                </span>
                {broken.slice(0, 2).map((s) => (
                  <span key={s.path} className="dq-crit dq-strong">
                    {path(s.path)} · {s.errors} errors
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
          <div className="dq-mini" style={{ gridTemplateColumns: "minmax(0,1.4fr) repeat(3,minmax(0,1fr))" }}>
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
          <Lbl>Conversions by section · {n} days</Lbl>
          {ga4.data?.connected && ga4.data.sections?.length ? (
            <>
              <div className="dq-mini" style={{ gridTemplateColumns: "minmax(0,1.4fr) repeat(2,minmax(0,1fr))" }}>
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
      {!client && insights}
    </Page>
  );
}
