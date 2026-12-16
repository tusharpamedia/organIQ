"use client";
import { useEffect, useState, type ReactNode } from "react";
import {
  askOrganiq,
  type Action,
  type Filters,
  type OpportunitySummary,
  type Report,
  type Session,
  type Site,
} from "../lib/data";
import { today, useResource, useSave, type Note, type SectionRow } from "./hooks";
import {
  Card,
  Chip,
  Empty,
  Lbl,
  Page,
  Pager,
  Row,
  Stat,
  compact,
  path,
  share,
  signed,
  slug,
  whole,
  type Tone,
} from "./ui";

const PLAY: Record<string, [Tone, string]> = {
  "Lift CTR": ["orange", "#C2410C"],
  "Page 2 to page 1": ["blue", "#1D4ED8"],
  Protect: ["amber", "#92400E"],
  Consolidate: ["orange", "#9A3412"],
  "Market demand": ["purple", "#5B21B6"],
};
const label = (play = "") => play.replace(" to ", " → ");
const target = (a: Action) => a.keyword || slug(a.page || "");
const key = (a: Action) => [a.title, a.keyword, a.page].join("|");
const rowCols =
  "minmax(0,1fr) minmax(0,2.6fr) minmax(0,1fr) minmax(0,.6fr) minmax(0,.7fr) minmax(0,1.4fr)";

function headline(a: Action, brand: string, unit: string) {
  const f = a.facts;
  const name = a.keyword ? `“${a.keyword}”` : `“${slug(a.page || "")}”`;
  switch (a.play) {
    case "Lift CTR":
      return `${name} is seen ${compact(f?.impressions)} times a ${unit} but clicked ${share(f?.ctr)} of the time. Peers at the same rank get ${share(f?.peer_ctr)}.`;
    case "Page 2 to page 1":
      return `${name} sits at position ${f?.position?.toFixed(1)}. A few places up puts it on page one.`;
    case "Protect":
      return `${name} lost ${whole(-(f?.delta || 0))} clicks against the comparison period. Find out why before it slides further.`;
    case "Consolidate":
      return `Two URLs compete for ${name}. One should own it.`;
    default:
      return `People search ${name}, and ${brand} barely shows.`;
  }
}
function Facts({ a }: { a: Action }) {
  const f = a.facts;
  if (!f) return null;
  const items: [string, ReactNode][] = [
    ["Impressions", <b key="i">{compact(f.impressions)}</b>],
    ["Clicks", <><b>{whole(f.clicks)}</b>{f.delta != null ? ` (${signed(f.delta)})` : ""}</>],
    ["Click-through rate", <><b>{share(f.ctr)}</b>{f.peer_ctr != null ? ` vs peers ${share(f.peer_ctr)}` : ""}</>],
    ["Position", <>{f.prev_position != null ? `${f.prev_position.toFixed(1)} → ` : ""}<b>{f.position?.toFixed(1) ?? "—"}</b></>],
  ];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10 }}>
      {items.map(([name, value]) => (
        <div key={name} className="dq-pop" style={{ background: "#F9FAFB", borderRadius: 10, padding: 12 }}>
          <Lbl>{name}</Lbl>
          <div style={{ fontSize: 15, marginTop: 4 }}>{value}</div>
        </div>
      ))}
    </div>
  );
}
/** Two bars that put this result next to what it is being compared with. */
function Compare({ a }: { a: Action }) {
  const f = a.facts;
  if (!f) return null;
  const pair: [string, number | null, string, number | null, (n: number) => string] =
    a.play === "Lift CTR"
      ? ["This result", f.ctr, "Peers at this rank", f.peer_ctr, (n) => share(n)]
      : a.play === "Protect" && f.delta != null && f.clicks != null
        ? ["Now", f.clicks, "Comparison period", f.clicks - f.delta, whole]
        : ["Impressions now", f.impressions, "Before", f.prev_impressions, compact];
  const top = Math.max(pair[1] || 0, pair[3] || 0) || 1;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {[0, 2].map((i) => {
        const value = pair[i + 1] as number | null;
        return (
          <div key={i}>
            <div className="dq-between dq-note">
              <span>{pair[i] as string}</span>
              <b style={{ color: "#111827" }}>{value == null ? "—" : pair[4](value)}</b>
            </div>
            <div className="dq-bar" style={{ height: 12 }}>
              <span style={{ width: (100 * (value || 0)) / top + "%", background: i ? "#C4B5FD" : "#7C3AED" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
function Curve({ rates, outliers }: { rates: (number | null)[]; outliers: NonNullable<Report["outliers"]> }) {
  const top = Math.max(...rates.map((r) => r || 0), ...outliers.map((o) => o.ctr), 1) * 1.1;
  const x = (position: number) => 50 + 52 * (position - 1);
  const y = (value: number) => 150 - (130 * value) / top;
  const points = rates
    .map((r, i) => (r == null ? null : `${x(i + 1)},${y(r).toFixed(1)}`))
    .filter(Boolean)
    .join(" ");
  const step = top > 24 ? 10 : 5;
  return (
    <div className="dq-chart">
      <svg viewBox="0 0 560 186" role="img" aria-label="Click-through rate by position, with queries far below the curve highlighted">
        {Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step).map((v) => (
          <g key={v}>
            <line x1="44" x2="530" y1={y(v)} y2={y(v)} stroke="#F0F1F3" />
            <text x="38" y={y(v) + 4} fontSize="11" fill="#6B7280" textAnchor="end">{v}%</text>
          </g>
        ))}
        <polyline className="line" points={points} stroke="#2563EB" pathLength={1} />
        {outliers.map((o, i) => (
          <circle key={o.name} className="marker" style={{ animationDelay: 0.9 + i * 0.08 + "s" }} cx={x(o.position)} cy={y(o.ctr)} r="5" fill="#C2410C">
            <title>{`${o.name}: ${share(o.ctr)} at position ${o.position.toFixed(1)}, curve ${share(o.expected)}`}</title>
          </circle>
        ))}
        {rates.map((_, i) => (
          <text key={i} x={x(i + 1)} y="168" fontSize="11" fill="#4B5563" textAnchor="middle">{i + 1}</text>
        ))}
        <text x="287" y="184" fontSize="11" fill="#4B5563" textAnchor="middle">Average position</text>
        <text x="330" y="24" fontSize="12" fill="#1D4ED8">Your own CTR curve</text>
        <text x="330" y="40" fontSize="12" fill="#C2410C">Orange: queries well below it</text>
      </svg>
    </div>
  );
}

export function Opportunities({
  r,
  site,
  session,
  options,
  update,
  navigate,
  tools,
  notices,
}: {
  r: Report;
  site: Site;
  session: Session;
  options: Filters;
  update: (f: Filters) => void;
  navigate: (id: string) => void;
  tools: ReactNode;
  notices?: ReactNode;
}) {
  const s = r.summary as OpportunitySummary | undefined;
  const notes = useResource<Note[]>(site.id, "annotations");
  const sections = useResource<SectionRow[]>(site.id, "sections");
  const { save, error } = useSave(site.id, session.csrf);
  const [sent, setSent] = useState<string[]>([]);
  const store = `organiq-dismissed-${site.id}`;
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    try {
      setHidden(JSON.parse(localStorage.getItem(store) || "[]"));
    } catch {}
  }, [store]);
  const dismiss = (a: Action) => {
    const next = [...hidden, key(a)];
    setHidden(next);
    localStorage.setItem(store, JSON.stringify(next));
  };
  const rules = (notes.data || []).filter((n) => n.kind === "rule");
  const conflict = (a: Action) =>
    rules.find((rule) => {
      const text = (rule.title + " " + rule.note).toLowerCase();
      if (a.keyword && a.keyword.length >= 4 && text.includes(a.keyword.toLowerCase())) return true;
      const scope = sections.data?.find((x) => x.id === rule.section_id);
      return !!(scope && scope.kind === "prefix" && a.page?.startsWith(scope.definition));
    });
  const brain = (a: Action) => {
    const rule = conflict(a);
    return rule ? (
      <span className="dq-strong" style={{ color: "#92400E" }}>⚠ Check Brain rule: {rule.title}</span>
    ) : (
      <span className="dq-strong" style={{ color: "#166534" }}>✓ No Brain rule applies</span>
    );
  };
  const unit = r.days === 7 ? "week" : `${r.days} days`;
  const brand = site.brand || "this site";
  const rows = ((r.rows || []) as Action[]).filter((a) => !hidden.includes(key(a)));
  const [first, second, ...rest] = rows;
  const offset = Number(options.offset || 0);
  const send = (a: Action, title?: string, note?: string) =>
    save("annotations", {
      kind: "proposal",
      day: today(),
      title: (title || `${label(a.play)}: ${target(a)}`).slice(0, 180),
      note: note || `${a.evidence} ${a.action}`,
    }).then(() => setSent((list) => [...list, key(a)]));
  const sendButton = (a: Action, color: string, title?: string, note?: string) =>
    sent.includes(key(a)) ? (
      <button className="dq-btn small" onClick={() => navigate("initiatives")}>
        Sent ✓ · open tracker
      </button>
    ) : (
      <button
        className="dq-btn small"
        style={{ background: color, borderColor: color, color: "#fff" }}
        disabled={site.role === "viewer"}
        onClick={() => send(a, title, note)}
      >
        Send to recommendations
      </button>
    );
  const sized = (a: Action) =>
    a.impact ? `+${compact(a.impact)} clicks a ${unit}` : a.play === "Protect" && a.facts?.delta ? `Recovers up to ${whole(-a.facts.delta)}` : "Not sized";
  const chipsFor = (a: Action, rank: number) => (
    <div className="dq-chips" style={{ gap: 8 }}>
      <Chip tone={PLAY[a.play || ""]?.[0] || "grey"}>#{rank} · {label(a.play)}</Chip>
      <Chip tone={a.confidence === "High" ? "green" : "grey"}>{a.confidence} confidence</Chip>
      <Chip tone="grey">{a.effort} effort</Chip>
    </div>
  );
  const outliers = r.outliers || [];
  const curveGain = outliers.reduce((sum, o) => sum + (o.impressions * (o.expected - o.ctr)) / 100, 0);
  const curveAction: Action = { title: "curve", evidence: "", action: "", keyword: outliers.map((o) => o.name).join(", ") };
  return (
    <Page
      title="Opportunities"
      sub={
        <>
          Where {brand} can grow next, read from how Google already treats the
          site. Ranked by evidence, effort and estimated clicks, and checked
          against organIQ Brain before anything is sent.
        </>
      }
      actions={tools}
      notices={notices}
    >
      <section aria-label="Opportunity summary" className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))" }}>
        <Stat label="Clicks at stake" value={s ? "+" + compact(s.impact) : "—"} note={`a ${unit}, across ${whole(s?.sized)} sized opportunities`} />
        <Stat label="Open opportunities" value={whole(s?.total)} note={`across ${Object.keys(s?.plays || {}).length} kinds of play`} />
        <Stat label="Quick wins" value={whole(s?.quick)} note="low effort, with a sized gain" />
        <Stat label="Rules in Brain" value={whole(rules.length)} note="checked against every opportunity" />
      </section>

      <div className="dq-chips dq-reveal">
        <Chip tone={options.play ? "outline" : "dark"} onClick={() => update({ ...options, play: "", offset: "0" })}>
          All · {whole(s?.total)}
        </Chip>
        {Object.entries(s?.plays || {}).map(([play, count]) => (
          <Chip key={play} tone={options.play === play ? "dark" : "outline"} onClick={() => update({ ...options, play, offset: "0" })}>
            {label(play)} · {count}
          </Chip>
        ))}
      </div>
      {error && <div className="notice error" role="alert">{error.message}</div>}

      {first ? (
        <Card label={first.title} style={{ borderColor: "#C4B5FD", padding: 22 }}>
          {chipsFor(first, offset + 1)}
          <h2 style={{ margin: "12px 0 6px", fontSize: 21 }}>{headline(first, brand, unit)}</h2>
          <p style={{ margin: "0 0 16px", fontSize: 15, color: "#374151", maxWidth: 900 }}>
            {first.evidence} {first.action}
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
            <div style={{ flex: "3 1 460px", display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
              <Facts a={first} />
              {first.page && (
                <div>
                  <Lbl>The page</Lbl>
                  <div className="dq-url" style={{ marginTop: 4, overflowWrap: "anywhere" }}>{path(first.page)}</div>
                </div>
              )}
            </div>
            <div style={{ flex: "2 1 320px", display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
              <Compare a={first} />
              <div style={{ background: "#F5F3FF", borderRadius: 10, padding: 14, fontSize: 14, display: "flex", flexDirection: "column", gap: 6 }}>
                <div><b>Expected return:</b> {sized(first)}{first.impact ? " if it reaches the peer click-through rate" : ""}</div>
                <div><b>Also do:</b> {first.action}</div>
                <div>{brain(first)}</div>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {sendButton(first, "#5B21B6")}
                {askOrganiq && (
                  <button className="dq-btn small" onClick={() => { sessionStorage.setItem("organiq-ask", `Why is ${target(first)} an opportunity?`); navigate("investigations"); }}>
                    Ask organIQ why
                  </button>
                )}
                <button className="dq-btn small" onClick={() => dismiss(first)}>Dismiss</button>
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <Card><Empty>No opportunity meets the thresholds for this selection.</Empty></Card>
      )}

      <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,460px),1fr))", gap: 16 }}>
        {second && (
          <Card label={second.title} style={{ padding: 22 }}>
            {chipsFor(second, offset + 2)}
            <h2 style={{ margin: "12px 0 6px", fontSize: 18 }}>{headline(second, brand, unit)}</h2>
            <p style={{ margin: "0 0 12px", fontSize: 14, color: "#374151" }}>{second.evidence} {second.action}</p>
            <Facts a={second} />
            <div className="dq-between" style={{ alignItems: "center", marginTop: 12 }}>
              <span style={{ fontSize: 14 }}><b>{sized(second)}</b> · {brain(second)}</span>
              {sendButton(second, "#1D4ED8")}
            </div>
          </Card>
        )}
        {outliers.length > 0 && (
          <Card label="Lift CTR" style={{ padding: 22 }}>
            <div className="dq-chips" style={{ gap: 8 }}>
              <Chip tone="orange">Lift CTR · your own curve</Chip>
              <Chip tone="grey">Low effort</Chip>
            </div>
            <h2 style={{ margin: "12px 0 6px", fontSize: 18 }}>
              {outliers.length} {outliers.length === 1 ? "query ranks" : "queries rank"} in the top 10 but get well under the clicks they should
            </h2>
            <p style={{ margin: "0 0 8px", fontSize: 14, color: "#374151" }}>
              organIQ learns {brand}’s own click-through rate at each position and flags queries far below it. Queries at the curve are left alone.
            </p>
            <Curve rates={r.ctr_curve || []} outliers={outliers} />
            <div style={{ fontSize: 14, marginTop: 8 }}>
              <b>The play:</b> check the title, description and landing page for {outliers.slice(0, 3).map((o) => `“${o.name}”`).join(", ")}
              {outliers.length > 3 ? ` and ${outliers.length - 3} more` : ""}. Brand and login queries often need a better landing page, not a new title.
            </div>
            <div className="dq-between" style={{ alignItems: "center", marginTop: 12 }}>
              <span style={{ fontSize: 14 }}><b>+{compact(curveGain)}</b> clicks a {unit} at the curve</span>
              {sendButton(
                curveAction,
                "#C2410C",
                `Lift CTR on ${outliers.length} top-10 queries below the curve`,
                outliers.map((o) => `${o.name}: ${share(o.ctr)} at position ${o.position.toFixed(1)}, curve ${share(o.expected)}`).join("; "),
              )}
            </div>
          </Card>
        )}
      </div>

      <Card label="More opportunities" style={{ padding: 22 }}>
        <div className="dq-between">
          <h2>More opportunities</h2>
          <span className="dq-note">
            Showing {rest.length} of {whole(r.count)} · sorted by priority
          </span>
        </div>
        <div className="dq-rows" style={{ marginTop: 6 }}>
          <div style={{ minWidth: 980 }}>
            <Row head cols={rowCols}>
              <span>Play</span>
              <span>Signal and action</span>
              <span>Clicks / {r.days === 7 ? "wk" : "period"}</span>
              <span>Effort</span>
              <span>Confidence</span>
              <span>Brain check</span>
            </Row>
            {rest.map((a) => (
              <Row key={key(a)} cols={rowCols}>
                <span><Chip tone={PLAY[a.play || ""]?.[0] || "grey"}>{label(a.play)}</Chip></span>
                <span>
                  <b>{target(a)}</b>: {a.evidence}
                  {a.page && !a.keyword && <span className="sub dq-url" style={{ overflowWrap: "anywhere" }}>{path(a.page)}</span>}
                  <span className="sub">{a.action}</span>
                </span>
                <span className="dq-strong">{sized(a)}</span>
                <span>{a.effort}</span>
                <span>{a.confidence}</span>
                <span style={{ display: "grid", gap: 6, justifyItems: "start" }}>
                  {brain(a)}
                  {sent.includes(key(a)) ? (
                    <span className="dq-note">Sent ✓</span>
                  ) : (
                    site.role !== "viewer" && <button className="dq-link" style={{ fontSize: 13 }} onClick={() => send(a)}>Send to recommendations</button>
                  )}
                </span>
              </Row>
            ))}
          </div>
        </div>
        {!rest.length && <Empty>Nothing further on this page.</Empty>}
        <Pager offset={offset} count={r.count || 0} go={(next) => update({ ...options, offset: String(next) })} />
      </Card>

      <p className="dq-foot" style={{ margin: 0, maxWidth: 960 }}>
        How organIQ sizes an opportunity: impressions × the gap between this
        result’s click-through rate and its peers in the same position band.{" "}
        {r.method} Market search volume (Google Ads) is not connected, so demand
        beyond what Search Console reports is not counted. Estimates, not
        promises.
      </p>
    </Page>
  );
}
