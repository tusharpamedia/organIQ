"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, askOrganiq, type Filters, type Phrase, type Report, type Session, type Site } from "../lib/data";
import { useResource, useSave, type Note, type SectionRow } from "./hooks";
import { type SectionView } from "./SectionPage";
import { latestSections } from "./Shell";
import { type Answer, type Case } from "./Workspace";
import {
  Card,
  Chip,
  Empty,
  Lbl,
  Page,
  addDays,
  compact,
  day,
  daysBetween,
  pct,
  share,
  signed,
  span,
  tone,
  whole,
  type Tone,
} from "./ui";

const LEVEL: Record<string, [string, "red" | "amber" | "grey"]> = {
  high: ["Likely", "red"],
  medium: ["Possible", "amber"],
  low: ["Contributing", "grey"],
};
const FOLLOW_UPS = [
  "Which pages lost the most clicks?",
  "Did click-through rate change on mobile?",
  "Compare the last 28 days with the 28 before",
];

function Reply({ c, navigate }: { c: Case; navigate: (id: string) => void }) {
  const a: Answer = c.answer;
  const clicks = a.changes?.clicks;
  const rows = Object.entries(a.groups || {}).flatMap(([group, list]) =>
    list.slice(0, 3).map((row) => ({ ...row, group })),
  );
  const [label, chip] = LEVEL[(a.confidence || "").toLowerCase()] || LEVEL.low;
  return (
    <article
      aria-label="organIQ answer"
      className="dq-expand"
      style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 16, padding: "22px 24px", display: "flex", flexDirection: "column", gap: 18 }}
    >
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <div style={{ width: 26, height: 26, borderRadius: 7, background: "#3B82F6" }} />
        <span style={{ fontWeight: 700 }}>organIQ</span>
      </div>
      <p style={{ margin: 0, fontSize: 16, lineHeight: 1.55 }}>
        <b>{a.hypothesis}</b>
        {clicks != null && (
          <>
            {" "}Clicks are <b className={tone(clicks)}>{signed(clicks)}</b> against the comparison window, at{" "}
            {whole(a.metrics.clicks)} for {span(a.start, a.end)}.
          </>
        )}
      </p>
      {rows.length > 0 && (
        <div>
          <Lbl>Where the change is</Lbl>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0,2fr) minmax(0,1fr) minmax(0,1fr)", gap: "8px 16px", fontSize: 14, marginTop: 6 }}>
            <span style={{ color: "#4B5563" }}>Page or query</span>
            <span style={{ color: "#4B5563" }}>Clicks</span>
            <span style={{ color: "#4B5563" }}>{a.group_metric || "Clicks"} change</span>
            {rows.map((row) => [
              <span key={row.group + row.name} className="dq-strong" style={{ overflowWrap: "anywhere" }}>{row.name}</span>,
              <span key={row.group + row.name + "c"}>{compact(row.clicks)}</span>,
              <span key={row.group + row.name + "d"} className={"dq-strong " + tone(row.change)}>{signed(row.change, 1)}</span>,
            ])}
          </div>
        </div>
      )}
      <div>
        <Lbl>Possible causes, ranked</Lbl>
        {(a.findings?.length ? a.findings : [{ observation: a.hypothesis, next_check: "", fact: "" }]).map((f, i) => (
          <div key={i} style={{ display: "grid", gridTemplateColumns: "28px minmax(0,1fr) auto", gap: 12, alignItems: "start", padding: "12px 0", borderTop: "1px solid #F0F1F3", fontSize: 14 }}>
            <span style={{ fontWeight: 700, color: "#4B5563" }}>{i + 1}</span>
            <span>
              <b>{f.observation}</b> {f.next_check}
            </span>
            {i === 0 ? <Chip tone={chip}>{label}</Chip> : <Chip tone="grey">Contributing</Chip>}
          </div>
        ))}
        {a.annotations?.map((n) => (
          <div key={n.id} style={{ padding: "12px 0", borderTop: "1px solid #F0F1F3", fontSize: 14, color: "#4B5563" }}>
            In organIQ Brain for this window: <b>{day(n.day)}</b> · {n.title}
          </div>
        ))}
      </div>
      <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))" }}>
        <div style={{ background: "#F9FAFB", borderRadius: 10, padding: 14 }}>
          <Lbl>What I can’t see yet</Lbl>
          <p style={{ margin: "6px 0 0", fontSize: 14 }}>{a.missing?.length ? a.missing.join(" ") : "Nothing is missing for this question."}</p>
        </div>
        <div style={{ background: "#EFF6FF", borderRadius: 10, padding: 14 }}>
          <Lbl>Next checks</Lbl>
          <p style={{ margin: "6px 0 0", fontSize: 14 }}>{a.next_check}</p>
        </div>
      </div>
      <div className="dq-between" style={{ alignItems: "center", borderTop: "1px solid #F0F1F3", paddingTop: 14 }}>
        <span className="dq-foot">
          Source: {a.source}, {span(a.start, a.end)}
          {a.windows?.length ? ` vs ${a.windows.map((w) => span(w[0], w[1])).join(", ")}` : ""}
        </span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button className="dq-btn small" onClick={() => navigate("monitor")}>Create alert</button>
          <button className="dq-btn small" onClick={() => navigate("brain")}>Teach organIQ a correction</button>
        </div>
      </div>
    </article>
  );
}

/* The design's own question, answered from the section's live numbers. */
const QUESTION = "Why are clicks on search pages down this week? Is it my rankings?";
const HIDDEN = ["rule", "learning", "proposal"];
const PARTS = {
  demand: ["Fewer searches", "More searches", "fewer searches", "more searches"],
  rankings: ["Lower rankings", "Higher rankings", "lower rankings", "higher rankings"],
  ctr: [
    "Lower click-through rate at the same rank",
    "Higher click-through rate at the same rank",
    "a lower click-through rate",
    "a higher click-through rate",
  ],
} as const;
type Part = keyof typeof PARTS;
type Cause = { key: string; mark?: string; title: string; text: string; chip?: [Tone, string] };

function phraseMove(p: Phrase, brand: string, weeks: string) {
  const now = p.position[0],
    then = p.position[p.position.length - 1];
  if ((p.urls_per_query || 0) >= 2) return `${p.urls_per_query} ${brand} URLs compete per query`;
  if (now != null && then != null && Math.abs(now - then) >= 1)
    return `Position ${then.toFixed(1)} → ${now.toFixed(1)} over ${weeks}`;
  const [i0, i1] = p.impressions,
    [c0, c1] = p.clicks;
  if (i0 && i1 && Math.abs(i0 - i1) >= 0.05 * i1) return `Searches ${pct(i0 - i1, i1)}, position steady`;
  if (i0 && i1 && c0 != null && c1 != null)
    return `CTR ${share((100 * c1) / i1, 2)} → ${share((100 * c0) / i0, 2)}, position steady`;
  return "Position steady";
}

function Example({
  site,
  params,
  navigate,
  children,
}: {
  site: Site;
  params: string;
  navigate: (id: string) => void;
  /** Context chips are filled in once the section is known. */
  children: (chips: ReactNode, question: string) => ReactNode;
}) {
  const sections = useResource<SectionRow[]>(site.id, "sections");
  const candidates = latestSections(sections.data).filter((s) => s.kind !== "cohort");
  const section = candidates.find((s) => /search/i.test(s.name)) || candidates[0];
  const overviewQuery = new URLSearchParams(params);
  overviewQuery.set("comparison", "previous");
  const overview = useQuery({
    queryKey: ["ask-example", site.id, overviewQuery.toString()],
    queryFn: () => api<Report>(`properties/${site.id}/reports/overview/?${overviewQuery}`),
  });
  const sectionQuery = new URLSearchParams(params);
  sectionQuery.set("section", String(section?.id || ""));
  const view = useResource<SectionView>(site.id, "section", Boolean(section), sectionQuery.toString());
  const notes = useResource<Note[]>(site.id, "annotations");
  const brand = site.brand || "site";
  const question = !section || /search/i.test(section.name)
    ? QUESTION
    : `Why are clicks on ${section.name} down this week? Is it my rankings?`;
  const failed = sections.error || overview.error || view.error;
  const v = view.data,
    d = overview.data?.drivers?.find((x) => x.id === section?.id);
  if (failed || (sections.data && !section) || !v || !overview.data)
    return (
      <>
        {children(null, question)}
        <Card>
          <Empty>
            {failed
              ? failed.message
              : sections.data && !section
                ? "Save a site section to see this example answered with your numbers."
                : "organIQ is reading the numbers…"}
          </Empty>
        </Card>
      </>
    );
  const n = v.days,
    m = v.metrics,
    old = v.previous;
  const before: [string, string] = [addDays(v.start, -n), addDays(v.start, -1)];
  const weeks = n === 7 ? "4 weeks" : "4 periods";
  const change = d?.change ?? null,
    base = d?.base ?? null;
  const down = change != null && change < 0;
  const level = change != null && base ? Math.abs(change) < 0.05 * base : false;
  const split = d?.split && d.split.matched ? d.split : null;
  const parts = (split ? (["demand", "rankings", "ctr"] as Part[]).map((key) => ({ key, value: split[key] })) : [])
    .filter((p) => Math.abs(p.value) >= 0.5)
    .sort((a, b) => (down ? a.value - b.value : Math.abs(b.value) - Math.abs(a.value)));
  const worst = parts.find((p) => p.value < 0);
  const verdict =
    change == null || !base
      ? "I can’t compare the two weeks yet."
      : !down
        ? level
          ? "They aren’t down. Clicks are about level."
          : "They aren’t down this week."
        : !split
          ? "They are down, but I can’t split the cause."
          : worst?.key === "rankings"
            ? "Yes, mostly rankings."
            : split.rankings < -0.5
              ? `Partly. ${PARTS[worst!.key][0]} cost more.`
              : "No, not rankings.";
  const sameWay = parts.length > 0 && change != null && parts.every((p) => p.value < 0 === down);
  const total = parts.reduce((sum, p) => sum + Math.abs(p.value), 0);
  const label = (p: { key: Part; value: number }) => PARTS[p.key][p.value < 0 ? 2 : 3];
  const list = (items: string[]) =>
    items.length > 1 ? items.slice(0, -1).join(", ") + " and " + items[items.length - 1] : items[0] || "";
  const breakdown = !parts.length
    ? ""
    : sameWay && !level
      ? `About ${list(parts.map((p, i) => `${Math.round((100 * Math.abs(p.value)) / total)}% ${i ? "from" : `of the ${down ? "loss" : "gain"} comes from`} ${label(p)}`))}.`
      : `On the ${whole(split!.matched)} queries reported in both weeks, ${list(parts.map((p) => `${label(p)} ${p.value < 0 ? "took away" : "added"} ${whole(Math.abs(p.value))}`))} clicks.`;

  const movers = v.phrases
    .filter((p) => p.clicks[0] != null && p.clicks[1] != null)
    .map((p) => ({ p, delta: p.clicks[0]! - p.clicks[1]! }))
    .sort((a, b) => (down ? a.delta - b.delta : Math.abs(b.delta) - Math.abs(a.delta)))
    .slice(0, 3);
  const pageOne = (shares: number[]) => shares[0] + shares[1];
  const slide =
    v.buckets.before?.queries && v.buckets.now.queries
      ? pageOne(v.buckets.now.shares) - pageOne(v.buckets.before.shares)
      : null;
  const events = (notes.data || [])
    .filter(
      (x) =>
        !HIDDEN.includes(x.kind) &&
        x.day >= addDays(before[0], -21) &&
        x.day <= v.end &&
        (!x.section_id || x.section__name === v.name),
    )
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, 2);

  const good: [Tone, string] = ["blue", down ? "Offsetting" : "Helped"];
  const blame: [Tone, string][] = down
    ? [["red", "Likely"], ["amber", "Possible"], ["grey", "Contributing"]]
    : [["amber", "Held back"], ["amber", "Held back"], ["amber", "Held back"]];
  let blamed = 0;
  const causes: Cause[] = parts.map((p) => {
    const text =
      p.key === "demand"
        ? `Impressions went ${compact(old?.impressions)} → ${compact(m?.impressions)}${old?.impressions ? ` (${pct((m?.impressions || 0) - old.impressions, old.impressions)})` : ""}. On queries seen in both weeks that is worth ${signed(p.value)} clicks.`
        : p.key === "rankings"
          ? `Queries that moved a full position or more ${p.value < 0 ? "cost" : "added"} ${whole(Math.abs(p.value))} clicks.${m?.position != null && old?.position != null ? (old.position.toFixed(1) === m.position.toFixed(1) ? ` Average position is steady at ${m.position.toFixed(1)}.` : ` Average position ${old.position.toFixed(1)} → ${m.position.toFixed(1)}.`) : ""}`
          : `${old?.ctr != null && m?.ctr != null ? `${old.ctr.toFixed(2)}% → ${m.ctr.toFixed(2)}%, w` : "W"}orth ${signed(p.value)} clicks.`;
    return {
      key: p.key,
      title: PARTS[p.key][p.value < 0 ? 0 : 1] + ".",
      text,
      chip: p.value < 0 ? blame[Math.min(blamed++, 2)] : good,
    };
  });
  if (slide != null && slide <= -2)
    causes.push({
      key: "slide",
      title: `Queries are sliding off page 1 over ${weeks}.`,
      text: `Share of queries in the top 10 went ${pageOne(v.buckets.before!.shares).toFixed(0)}% → ${pageOne(v.buckets.now.shares).toFixed(0)}%, and in the top 3 ${v.buckets.before!.shares[0].toFixed(0)}% → ${v.buckets.now.shares[0].toFixed(0)}%.`,
      chip: ["amber", down ? "Possible" : "Watch"],
    });
  for (const x of events) {
    const gap = daysBetween(x.day, v.start);
    causes.push({
      key: "note" + x.id,
      title: `${x.title} (${day(x.day)}).`,
      text: `In organIQ Brain, ${gap > 0 ? `${gap} day${gap === 1 ? "" : "s"} before this week` : "inside this week"}.`,
      chip: ["amber", "Possible"],
    });
  }
  if (v.health.competing > 0)
    causes.push({
      key: "competing",
      title: "Pages competing for the same query.",
      text: `${whole(v.health.competing)} queries have two or more ${brand} URLs with impressions.`,
      chip: ["grey", "Contributing"],
    });
  causes.forEach((c, i) => (c.mark = String(i + 1)));
  const ruled = [
    v.complete && old ? `a tracking gap (all ${2 * n} days are stored)` : "",
    events.length ? "" : "a release or Google update saved in organIQ Brain (none is dated in these weeks)",
    slide != null && slide >= 2 ? `a longer ranking slide (more queries are on page 1 than ${weeks} ago)` : "",
  ].filter(Boolean);
  if (ruled.length) causes.push({ key: "ruled", mark: "×", title: "", text: `Ruled out: ${list(ruled)}.` });

  const slipped = v.phrases
    .map((p) => ({ p, move: (p.position[0] ?? 0) - (p.position[p.position.length - 1] ?? p.position[0] ?? 0) }))
    .sort((a, b) => b.move - a.move)[0];
  const next = [
    slipped && slipped.move >= 1
      ? `“${slipped.p.label}” slipped from position ${slipped.p.position[slipped.p.position.length - 1]!.toFixed(1)} to ${slipped.p.position[0]!.toFixed(1)} over ${weeks}. Review those pages and the live results page.`
      : movers[0]
        ? `Review the pages ranking for “${movers[0].p.label}”, the cluster that moved most.`
        : "",
    v.health.competing > 0 ? `Open the ${v.name} page for the ${whole(v.health.competing)} queries with competing URLs.` : "",
  ].filter(Boolean);
  const fresh = (overview.data.preliminary_days || []).filter((x) => x >= v.start && x <= v.end).length;
  const chips = (
    <>
      <Chip tone="outline">Section: {v.name}</Chip>
      <Chip tone="outline">
        {span(v.start, v.end)} vs {span(before[0], before[1])}
      </Chip>
    </>
  );
  return (
    <>
      {children(chips, question)}
      <article
        aria-label="organIQ answer"
        className="dq-expand"
        style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 16, padding: "22px 24px", display: "flex", flexDirection: "column", gap: 18 }}
      >
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <div style={{ width: 26, height: 26, borderRadius: 7, background: "#3B82F6" }} />
          <span style={{ fontWeight: 700 }}>organIQ</span>
        </div>
        <p style={{ margin: 0, fontSize: 16, lineHeight: 1.55 }}>
          <b>{verdict}</b>
          {change != null && base ? (
            <>
              {" "}{v.name} {down ? "lost" : "gained"}{" "}
              <b className={tone(change)}>
                {whole(Math.abs(change))} clicks ({pct(change, base)})
              </b>{" "}
              vs the previous {n} days, {whole(base)} → {whole(d!.clicks)}. {breakdown}
            </>
          ) : (
            <> {v.name} has {whole(m?.clicks)} clicks for {span(v.start, v.end)}, with no complete earlier week stored.</>
          )}
        </p>
        {movers.length > 0 && (
          <div>
            <Lbl>{down ? "Where the loss is" : "Where clicks moved"}</Lbl>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0,2fr) minmax(0,1fr) minmax(0,2fr)", gap: "8px 16px", fontSize: 14, marginTop: 6 }}>
              <span style={{ color: "#4B5563" }}>Query cluster</span>
              <span style={{ color: "#4B5563" }}>{down ? "Clicks lost" : "Clicks change"}</span>
              <span style={{ color: "#4B5563" }}>What changed</span>
              {movers.map(({ p, delta }) => [
                <span key={p.label} className="dq-strong" style={{ textTransform: "capitalize" }}>{p.label}</span>,
                <span key={p.label + "d"} className={"dq-strong " + tone(delta)}>{signed(delta)}</span>,
                <span key={p.label + "w"}>{phraseMove(p, brand, weeks)}</span>,
              ])}
            </div>
          </div>
        )}
        {causes.length > 0 && (
          <div>
            <Lbl>{down ? "Possible causes, ranked" : "What moved clicks, ranked"}</Lbl>
            {causes.map((c) => (
              <div key={c.key} style={{ display: "grid", gridTemplateColumns: "28px minmax(0,1fr) auto", gap: 12, alignItems: "start", padding: "12px 0", borderTop: "1px solid #F0F1F3", fontSize: 14 }}>
                <span style={{ fontWeight: 700, color: "#4B5563" }}>{c.mark}</span>
                <span style={c.title ? undefined : { color: "#4B5563" }}>
                  {c.title && <b>{c.title} </b>}
                  {c.text}
                </span>
                {c.chip ? <Chip tone={c.chip[0]}>{c.chip[1]}</Chip> : <span />}
              </div>
            ))}
          </div>
        )}
        <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))" }}>
          <div style={{ background: "#F9FAFB", borderRadius: 10, padding: 14 }}>
            <Lbl>What I can’t see yet</Lbl>
            <p style={{ margin: "6px 0 0", fontSize: 14 }}>
              Live page content and Google’s results pages. Server logs and index coverage are not connected.
              {fresh ? ` The last ${fresh === 1 ? "day is" : fresh + " days are"} fresh data that Google may still revise.` : ""}
            </p>
          </div>
          <div style={{ background: "#EFF6FF", borderRadius: 10, padding: 14 }}>
            <Lbl>Next checks</Lbl>
            <p style={{ margin: "6px 0 0", fontSize: 14 }}>{next.join(" ") || "Nothing stands out to check this week."}</p>
          </div>
        </div>
        <div className="dq-between" style={{ alignItems: "center", borderTop: "1px solid #F0F1F3", paddingTop: 14 }}>
          <span className="dq-foot">
            Source: Search Console, {v.name} section, {span(v.start, v.end)} vs {span(before[0], before[1])}
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button className="dq-btn small" onClick={() => navigate("section-" + v.id)}>Open {v.name}</button>
            <button className="dq-btn small" onClick={() => navigate("monitor")}>Create alert</button>
            <button className="dq-btn small" onClick={() => navigate("brain")}>Teach organIQ a correction</button>
          </div>
        </div>
      </article>
    </>
  );
}

export function Ask({
  site,
  session,
  filters,
  params,
  latest,
  navigate,
  tools,
  notices,
}: {
  site: Site;
  session: Session;
  filters: Filters;
  /** The page's filters as a query string, for the example's reads. */
  params: string;
  latest?: string;
  navigate: (id: string) => void;
  tools: ReactNode;
  notices?: ReactNode;
}) {
  const cases = useQuery({
    queryKey: ["workspace", site.id, "cases", ""],
    enabled: askOrganiq,
    queryFn: () => api<Case[]>(`properties/${site.id}/workspace/cases/?`),
    refetchInterval: (q) => (q.state.data?.some((c) => ["queued", "running"].includes(c.status)) ? 3000 : false),
  });
  const { save, error, busy } = useSave(site.id, session.csrf);
  const [question, setQuestion] = useState("");
  const [opened, setOpened] = useState<number | null>(null);
  const [deep, setDeep] = useState(false);
  useEffect(() => {
    const carried = sessionStorage.getItem("organiq-ask");
    if (carried) setQuestion(carried);
    sessionStorage.removeItem("organiq-ask");
  }, []);
  if (!askOrganiq)
    return (
      <Page title="Ask organIQ" actions={tools} notices={notices}>
        <Card><Empty>The chatbot is turned off for now.</Empty></Card>
      </Page>
    );
  const write = site.role !== "viewer";
  const list = cases.data || [];
  // Until a question is opened, the page shows the example with live numbers.
  const current = list.find((c) => c.id === opened);
  const ask = async (text: string) => {
    if (!text.trim()) return;
    const out = await save("cases", { question: text.trim().slice(0, 1800), playbook: "auto", filters, ask_sonnet: deep }).catch(() => null);
    if (!out) return;
    setOpened(Number(out.id));
    setQuestion("");
  };
  const head = (chips: ReactNode, text: string) => (
    <>
      <div className="dq-chips dq-reveal" style={{ gap: 8 }}>
        <Chip tone="outline">Site: {site.site.replace(/^sc-domain:|^https?:\/\//, "").replace(/^www\.|\/$/g, "")}</Chip>
        {chips}
        {latest && <Chip tone="outline">Data through {day(latest)}</Chip>}
      </div>
      <div className="dq-expand" style={{ alignSelf: "flex-end", maxWidth: 620, background: "#4338CA", color: "#fff", borderRadius: "16px 16px 4px 16px", padding: "14px 18px", fontSize: 15, lineHeight: 1.5 }}>
        {text}
      </div>
    </>
  );
  return (
    <Page
      title="Ask organIQ"
      sub="Ask in plain words. Every number in the answer comes from the dashboard’s data, never from a guess."
      actions={
        <>
          {!current && <Chip tone="amber">Example question · live numbers</Chip>}
          {tools}
        </>
      }
      notices={notices}
    >
      <div style={{ maxWidth: 1040, display: "flex", flexDirection: "column", gap: 18 }}>
        {error && <div className="notice error" role="alert">{error.message}</div>}
        {current ? (
          <>
            {head(filters.start ? <Chip tone="outline">{span(filters.start, filters.end || filters.start)}</Chip> : null, current.question)}
            {current.status === "ready" ? (
              <Reply c={current} navigate={navigate} />
            ) : (
              <Card>
                <Empty>
                  {current.status === "failed" ? current.message || "The investigation failed. Ask again." : "organIQ is reading the numbers…"}
                </Empty>
              </Card>
            )}
          </>
        ) : (
          <Example site={site} params={params} navigate={navigate}>
            {head}
          </Example>
        )}
        {write && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {FOLLOW_UPS.map((text) => (
              <button key={text} className="dq-btn small" style={{ borderColor: "#C7D2FE", color: "#4338CA" }} disabled={busy} onClick={() => ask(text)}>
                {text}
              </button>
            ))}
          </div>
        )}
        <form
          aria-label="Ask a question"
          className="dq-ask"
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
        >
          <label htmlFor="ask-input" style={{ position: "absolute", left: -9999 }}>Your question</label>
          <input id="ask-input" value={question} maxLength={1800} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about your site’s numbers…" disabled={!write} />
          <button className="dq-btn indigo" disabled={!write || busy || !question.trim()}>{busy ? "Asking…" : "Ask"}</button>
        </form>
        <label className="dq-note" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
          Ask Claude for a written read. Sends the question and the scoped Search Console evidence to Anthropic.
        </label>
        {list.length > 0 && (
          <Card label="Earlier questions">
            <div className="dq-between" style={{ alignItems: "center", marginBottom: 4 }}>
              <h2>Earlier questions</h2>
              {current && (
                <button className="dq-btn small" onClick={() => setOpened(null)}>
                  Show the example
                </button>
              )}
            </div>
            {list.slice(0, 12).map((c) => (
              <button
                key={c.id}
                className="dq-row"
                style={{ gridTemplateColumns: "minmax(0,1fr) auto", width: "100%", textAlign: "left", cursor: "pointer" }}
                onClick={() => setOpened(c.id)}
              >
                <span className={c.id === current?.id ? "dq-strong" : undefined}>{c.question}</span>
                <span className="dq-note">{c.actor__username} · {day(c.created)}</span>
              </button>
            ))}
          </Card>
        )}
      </div>
    </Page>
  );
}
