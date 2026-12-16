"use client";
import { useEffect, useState, type ReactNode } from "react";
import { api, askOrganiq, type Session, type Site } from "../lib/data";
import {
  today,
  useResource,
  useSave,
  type AlertRow,
  type Backtest,
  type Rec,
  type Rule,
  type SectionRow,
} from "./hooks";
import { latestSections } from "./Shell";
import {
  Card,
  Chip,
  DataForm,
  Empty,
  Lbl,
  Page,
  Row,
  Skeleton,
  Stat,
  day,
  daysBetween,
  share,
  whole,
  type Tone,
} from "./ui";

type Suggestion = { rule: Draft; section: string; backtest: Backtest };
type Draft = {
  name: string;
  metric: string;
  absolute: number;
  relative: number;
  min_volume: number;
  persistence: number;
  severity: string;
  section?: number;
};
const SEVERITY: Record<string, [Tone, string]> = {
  high: ["orange", "High"],
  medium: ["amber", "Medium"],
  low: ["grey", "Low"],
};
const METRIC: Record<string, string> = {
  clicks: "Clicks",
  impressions: "Impressions",
  ctr: "CTR",
  position: "Position",
};
const WINDOW: Record<string, string> = { high: "24 hours", medium: "3 days", low: "7 days" };
const OUTCOMES: [string, string, string][] = [
  ["fixing", "We're fixing it", "resolved"],
  ["expected", "Expected change", "dismissed"],
  ["false", "False alarm", "dismissed"],
  ["open", "Still investigating (keep open)", "open"],
];
const closedCols = "minmax(0,2.2fr) minmax(0,1.3fr) minmax(0,1.6fr) minmax(0,.9fr)";
const hours = (from: string, to: string | number) =>
  ((typeof to === "number" ? to : Date.parse(to)) - Date.parse(from)) / 36e5;
function lasted(h: number) {
  if (h < 1) return "under 1 h";
  if (h < 36) return `${Math.round(h)} h`;
  const days = Math.round(h / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null;
};
/** What the rule saw on the latest day it fired. */
function reading(a: AlertRow) {
  const last = a.evidence[a.evidence.length - 1];
  if (!last || !last.baseline) return a.rule__name;
  const change = (100 * (last.value - last.baseline)) / last.baseline;
  const word =
    a.rule__metric === "position"
      ? change > 0 ? "worse than" : "better than"
      : change < 0 ? "below" : "above";
  // Every day from the first to the last breached the rule.
  const run = daysBetween(a.first_day, a.last_day) + 1;
  const metric = a.rule__metric === "ctr" ? "CTR" : METRIC[a.rule__metric].toLowerCase();
  return `${a.rule__section__name || "Whole site"}: ${metric} ${Math.abs(change).toFixed(0)}% ${word} the 4-week weekday average${run > 1 ? `, ${run} days running` : ""}`;
}
const describe = (d: Draft, where: string) =>
  `${METRIC[d.metric]} on ${where || "the whole site"} ${d.metric === "position" ? "slips" : "falls"} ${d.relative}% against the 4-week weekday average for ${d.persistence} day${d.persistence === 1 ? "" : "s"} in a row.`;
const fired = (b: Backtest) =>
  b.fired
    ? `would have fired ${b.fired} time${b.fired === 1 ? "" : "s"} (${b.dates.slice(0, 4).map((d) => day(d)).join(", ")}${b.dates.length > 4 ? "…" : ""})`
    : "would not have fired";

/** Reads a plain-words description into the rule fields it mentions. */
function understand(text: string, sections: SectionRow[]): Partial<Record<string, string>> {
  const t = text.toLowerCase();
  const found: Partial<Record<string, string>> = {};
  if (/\bctr\b|click.through/.test(t)) found.metric = "ctr";
  else if (/position|rank/.test(t)) found.metric = "position";
  else if (/impression/.test(t)) found.metric = "impressions";
  else if (/click/.test(t)) found.metric = "clicks";
  const percent = t.match(/(\d+(?:\.\d+)?)\s*(%|percent)/);
  if (percent) found.relative = percent[1];
  const days = t.match(/(\d+)\s*days?/);
  if (days) found.persistence = String(Math.max(1, Math.min(7, Number(days[1]))));
  const section = sections.find((s) => t.includes(s.name.toLowerCase()));
  if (section) found.section = String(section.id);
  if (/urgent|critical|\bhigh\b/.test(t)) found.severity = "high";
  else if (/\blow\b|minor/.test(t)) found.severity = "low";
  return found;
}

function Create({ site, csrf, sections, save }: { site: Site; csrf: string; sections: SectionRow[]; save: ReturnType<typeof useSave>["save"] }) {
  const blank = { words: "", metric: "clicks", section: "", relative: "20", persistence: "3", min_volume: "200", severity: "high" };
  const [v, setV] = useState(blank);
  const [test, setTest] = useState<Backtest | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const set = (key: string, value: string) => {
    setSaved(false);
    setV((old) => ({ ...old, [key]: value }));
  };
  const where = sections.find((s) => String(s.id) === v.section)?.name || "";
  const valid = Number(v.relative) > 0 && Number(v.min_volume) >= 1;
  const rule: Draft = {
    name: (v.words || `${where || "Site"} ${v.metric} ${v.metric === "position" ? "slip" : "fall"} ${v.relative}% for ${v.persistence} days`).slice(0, 120),
    metric: v.metric,
    absolute: 0,
    relative: Number(v.relative),
    min_volume: Math.round(Number(v.min_volume)),
    persistence: Number(v.persistence),
    severity: v.severity,
    ...(v.section ? { section: Number(v.section) } : {}),
  };
  const signature = JSON.stringify({ ...rule, name: "x" });
  useEffect(() => {
    if (!valid) return setTest(null);
    let active = true;
    const timer = setTimeout(() => {
      api<Backtest>(`properties/${site.id}/workspace/backtest/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
        body: signature,
      })
        .then((result) => active && setTest(result))
        .catch(() => active && setTest(null));
    }, 500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [signature, valid, site.id, csrf]);
  return (
    <Card id="create" label="Create an alert" style={{ flex: "2 1 360px", display: "flex", flexDirection: "column", gap: 12 }}>
      <h2>Create an alert</h2>
      <form
        className="dq-form"
        style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 10 }}
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          setBusy(true);
          try {
            await save("rules", rule);
            setV(blank);
            setSaved(true);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="full">
          Describe it in plain words
          <input
            value={v.words}
            maxLength={120}
            placeholder="Tell me if job pages lose 20% of clicks for 3 days"
            onChange={(e) => {
              setSaved(false);
              setV((old) => ({ ...old, ...understand(e.target.value, sections), words: e.target.value }));
            }}
          />
          <small>organIQ fills in the fields below. Check them before saving.</small>
        </label>
        <label>
          Watch
          <select value={v.metric} onChange={(e) => set("metric", e.target.value)}>
            {Object.entries(METRIC).map(([key, name]) => (
              <option key={key} value={key}>{name}</option>
            ))}
            {["Google searches (Ads)", "Googlebot errors", "Pages not indexed", "Core Web Vitals"].map((name) => (
              <option key={name} disabled>{name} · not connected</option>
            ))}
          </select>
        </label>
        <label>
          Where
          <select value={v.section} onChange={(e) => set("section", e.target.value)}>
            <option value="">Whole site</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
        <label>
          {v.metric === "position" ? "Worsens by more than (%)" : "Drops by more than (%)"}
          <input type="number" min="1" max="100" step="any" required value={v.relative} onChange={(e) => set("relative", e.target.value)} />
        </label>
        <label>
          Compared with
          <select disabled>
            <option>4-week weekday average</option>
          </select>
        </label>
        <label>
          For at least
          <select value={v.persistence} onChange={(e) => set("persistence", e.target.value)}>
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>{n === 1 ? "1 day" : `${n} days in a row`}</option>
            ))}
          </select>
        </label>
        <label>
          Ignore below (impressions a day)
          <input type="number" min="1" step="1" required value={v.min_volume} onChange={(e) => set("min_volume", e.target.value)} />
        </label>
        <label>
          Severity
          <select value={v.severity} onChange={(e) => set("severity", e.target.value)}>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label>
          Acknowledge within
          <select disabled value={v.severity}>
            {Object.entries(WINDOW).map(([key, name]) => (
              <option key={key} value={key}>{name}</option>
            ))}
          </select>
        </label>
        <div className="dq-box blue full" style={{ border: "none" }} aria-live="polite">
          <b>Tested on the last 90 days:</b>{" "}
          {!valid
            ? "enter a threshold to test this alert."
            : test
              ? `this alert ${fired(test)} across ${test.checked} complete days.`
              : "testing…"}
        </div>
        <div className="full" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button className="dq-btn small primary" disabled={busy || !valid || site.role === "viewer"}>
            {busy ? "Saving…" : "Save alert"}
          </button>
          <button type="button" className="dq-btn small" onClick={() => setV(blank)}>
            Cancel
          </button>
          {saved && <span role="status" className="dq-note">Saved. It is checked after every sync.</span>}
          {error && <span role="alert" className="dq-crit" style={{ fontSize: 13 }}>{error}</span>}
        </div>
      </form>
    </Card>
  );
}

export function Alerts({
  site,
  session,
  navigate,
  tools,
  notices,
}: {
  site: Site;
  session: Session;
  navigate: (id: string) => void;
  tools: ReactNode;
  notices?: ReactNode;
}) {
  const alerts = useResource<AlertRow[]>(site.id, "alerts");
  const rules = useResource<Rule[]>(site.id, "rules");
  const sections = useResource<SectionRow[]>(site.id, "sections");
  const recs = useResource<Rec[]>(site.id, "recommendations");
  const members = useResource<{ name: string }[]>(site.id, "members");
  const suggestions = useResource<Suggestion[]>(site.id, "suggestions");
  const { save, error, busy } = useSave(site.id, session.csrf);
  const [tab, setTab] = useState<"open" | "closed" | "rules">("open");
  const [acking, setAcking] = useState<number | null>(null);
  const store = `organiq-suggestions-${site.id}`;
  const [hidden, setHidden] = useState<string[]>([]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    try {
      setHidden(JSON.parse(localStorage.getItem(store) || "[]"));
    } catch {}
  }, [store]);
  const write = site.role !== "viewer";
  const rows = alerts.data || [];
  const open = rows.filter((a) => a.status === "open" || a.status === "snoozed");
  const closed = rows.filter((a) => a.status === "dismissed" || a.status === "resolved");
  const waiting = open.filter((a) => !a.acknowledged);
  const late = (a: AlertRow) => now > 0 && hours(a.created, now) > a.ack_hours;
  const oldest = [...open].sort((a, b) => a.created.localeCompare(b.created))[0];
  const recent = rows.filter((a) => a.acknowledged && now && hours(a.acknowledged, now) <= 24 * 30);
  const typical = median(recent.map((a) => hours(a.created, a.acknowledged!)));
  const tops = latestSections(sections.data);
  const offered = (suggestions.data || []).filter((s) => !hidden.includes(s.rule.name));
  // Past its deadline first, then waiting for a first response, then being worked on.
  const rank = (a: AlertRow) => (a.status === "snoozed" ? 3 : a.acknowledged ? 2 : late(a) ? 0 : 1);
  const queue = [...open].sort((a, b) => rank(a) - rank(b) || b.created.localeCompare(a.created));
  const state = (a: AlertRow): [Tone, string] => {
    if (a.status === "snoozed") return ["grey", `Snoozed until ${day(a.snooze_until)}`];
    if (a.acknowledged) return ["blue", `${a.owner ? `Assigned to ${a.owner}` : `Acknowledged by ${a.acknowledged_by}`} · investigating`];
    if (late(a)) return ["red", "Past deadline"];
    return ["outline", now ? `Not acknowledged · due in ${lasted(a.ack_hours - hours(a.created, now))}` : "Not acknowledged"];
  };
  return (
    <Page
      title="Alerts"
      sub="An alert stays open until someone acknowledges it and says what happened. Every acknowledgement is logged with who made it and when."
      actions={
        <>
          {tools}
          {write && (
            <button className="dq-btn small" disabled={busy} onClick={() => save("evaluate", {})}>
              Check rules now
            </button>
          )}
          <a className="dq-btn primary" href="#create" onClick={(e) => { e.preventDefault(); document.getElementById("create")?.scrollIntoView({ behavior: "smooth" }); }}>
            + Create alert
          </a>
        </>
      }
      notices={notices}
    >
      {(alerts.error || error) && (
        <div className="notice error" role="alert">{(alerts.error || error)!.message}</div>
      )}
      <section aria-label="Alert summary" className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))" }}>
        <Stat
          label="Open"
          value={open.length}
          note={
            open.length
              ? ["high", "medium", "low"].map((s) => [open.filter((a) => a.rule__severity === s).length, s] as const).filter(([n]) => n).map(([n, s]) => `${n} ${s}`).join(" · ")
              : `${(rules.data || []).filter((r) => r.enabled).length} rules watching`
          }
        />
        <Stat
          label="Not yet acknowledged"
          value={<span className={waiting.length ? "dq-crit" : undefined}>{waiting.length}</span>}
          note={`${waiting.filter(late).length} past ${waiting.filter(late).length === 1 ? "its" : "their"} deadline`}
        />
        <Stat
          label="Oldest open"
          value={oldest && now ? lasted(hours(oldest.created, now)) : "—"}
          note={oldest ? oldest.rule__name : "nothing open"}
        />
        <Stat label="Time to acknowledge" value={typical == null ? "—" : lasted(typical)} note="median, last 30 days" />
      </section>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
        <Card label="Open alerts" style={{ flex: "3 1 520px" }}>
          <div className="dq-between" style={{ alignItems: "center" }}>
            <h2>{tab === "open" ? "Open alerts" : tab === "closed" ? "Closed alerts" : "My rules"}</h2>
            <div className="dq-chips">
              <Chip tone={tab === "open" ? "dark" : "outline"} onClick={() => setTab("open")}>Open · {open.length}</Chip>
              <Chip tone={tab === "closed" ? "dark" : "outline"} onClick={() => setTab("closed")}>Closed · {closed.length}</Chip>
              <Chip tone={tab === "rules" ? "dark" : "outline"} onClick={() => setTab("rules")}>My rules · {rules.data?.length ?? 0}</Chip>
            </div>
          </div>
          {alerts.isLoading && <Skeleton rows={4} />}
          {tab === "open" && !alerts.isLoading && !open.length && (
            <Empty>
              No open alerts. {rules.data?.length ? "Every enabled rule is within its threshold." : "Create a rule or turn on a suggestion to start watching."}
            </Empty>
          )}
          {tab === "open" &&
            queue.map((a, i) => {
              const [tone, text] = state(a);
              const boxed = acking === a.id || late(a) && !a.acknowledged;
              return (
                <div
                  key={a.id}
                  className="dq-pop"
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    marginTop: boxed ? 12 : 4,
                    padding: boxed ? 14 : "14px 0",
                    borderTop: boxed || !i ? undefined : "1px solid #F0F1F3",
                    ...(acking === a.id
                      ? { border: "1px solid #C7D2FE", borderRadius: 10, background: "#FAFAFF" }
                      : boxed
                        ? { border: "1px solid #FECACA", borderRadius: 10, background: "#FEF2F2" }
                        : {}),
                  }}
                >
                  <div className="dq-chips" style={{ gap: 8 }}>
                    <Chip tone={SEVERITY[a.rule__severity][0]}>{SEVERITY[a.rule__severity][1]}</Chip>
                    <Chip tone={tone}>{text}</Chip>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{reading(a)}</div>
                  <div className="dq-note">
                    Fired {day(a.first_day)} · last seen {day(a.last_day)} · rule “{a.rule__name}”
                    {a.acknowledged ? ` · acknowledged ${day(a.acknowledged)}` : now ? ` · not acknowledged for ${lasted(hours(a.created, now))}` : ""}
                  </div>
                  {a.reason && <div style={{ fontSize: 14, marginTop: 2 }}><b>Latest note:</b> {a.reason}</div>}
                  {acking !== a.id && write && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                      <button className="dq-btn small dark" onClick={() => setAcking(a.id)}>Acknowledge</button>
                      {askOrganiq && (
                        <button className="dq-btn small" onClick={() => { sessionStorage.setItem("organiq-ask", `Why did "${a.rule__name}" fire on ${day(a.first_day)}?`); navigate("investigations"); }}>
                          Ask organIQ
                        </button>
                      )}
                    </div>
                  )}
                  {acking === a.id && (
                    <div className="dq-expand" style={{ marginTop: 8, paddingTop: 12, borderTop: "1px dashed #C7D2FE", display: "grid", gap: 10 }}>
                      <p className="dq-lbl" style={{ color: "#4338CA" }}>Acknowledge and close</p>
                      <DataForm
                        button="Acknowledge"
                        tone="indigo"
                        cancel={() => setAcking(null)}
                        submit={async (v) => {
                          const [, label, status] = OUTCOMES.find(([key]) => key === v.outcome)!;
                          const linked = recs.data?.find((r) => String(r.id) === v.rec);
                          await save("alerts", {
                            id: a.id,
                            status,
                            owner: v.owner || "",
                            reason: `${label}: ${v.note}${linked ? ` · Linked: ${linked.title}` : ""}`.slice(0, 2000),
                          });
                          if (v.learn)
                            await save("annotations", {
                              kind: "learning",
                              day: today(),
                              title: `${a.rule__name}: ${label.toLowerCase()}`.slice(0, 180),
                              note: v.note,
                            });
                          setAcking(null);
                        }}
                      >
                        <label>
                          What happened?
                          <select name="outcome" defaultValue="fixing">
                            {OUTCOMES.map(([key, label]) => (
                              <option key={key} value={key}>{label}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Link to a recommendation
                          <select name="rec" defaultValue="">
                            <option value="">None</option>
                            {recs.data?.map((r) => (
                              <option key={r.id} value={r.id}>{r.title}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Assign to
                          <select name="owner" defaultValue={a.owner}>
                            <option value="">Unassigned</option>
                            {members.data?.map((m) => (
                              <option key={m.name}>{m.name}</option>
                            ))}
                          </select>
                        </label>
                        <label className="full">
                          Note (required)
                          <input name="note" required maxLength={1800} />
                        </label>
                        <label className="full" style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 400 }}>
                          <input type="checkbox" name="learn" value="1" defaultChecked /> Save this to organIQ Brain as a learning
                        </label>
                      </DataForm>
                    </div>
                  )}
                </div>
              );
            })}
          {tab === "closed" &&
            (closed.length ? (
              closed.map((a) => (
                <div key={a.id} style={{ borderTop: "1px solid #F0F1F3", padding: "14px 0", display: "grid", gap: 6 }}>
                  <div className="dq-chips" style={{ gap: 8 }}>
                    <Chip tone={SEVERITY[a.rule__severity][0]}>{SEVERITY[a.rule__severity][1]}</Chip>
                    <Chip tone="grey">{a.status === "resolved" ? "Resolved" : "Dismissed"} {a.closed ? day(a.closed) : ""}</Chip>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{reading(a)}</div>
                  <div className="dq-note">{a.reason}</div>
                  {write && (
                    <div>
                      <button className="dq-link" style={{ fontSize: 13 }} onClick={() => save("alerts", { id: a.id, status: "open", owner: a.owner || "", reason: a.reason })}>
                        Reopen
                      </button>
                    </div>
                  )}
                </div>
              ))
            ) : (
              <Empty>No alert has been closed yet.</Empty>
            ))}
          {tab === "rules" &&
            (rules.data?.length ? (
              rules.data.map((r) => (
                <div key={r.id} style={{ borderTop: "1px solid #F0F1F3", padding: "14px 0", display: "flex", gap: 12, justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
                  <div style={{ minWidth: 0, flex: "1 1 320px" }}>
                    <div className="dq-chips" style={{ gap: 8, marginBottom: 6 }}>
                      <Chip tone={SEVERITY[r.severity][0]}>{SEVERITY[r.severity][1]}</Chip>
                      <Chip tone={r.enabled ? "green" : "grey"}>{r.enabled ? "On" : "Paused"}</Chip>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 15 }}>{r.name}</div>
                    <div className="dq-note">
                      {describe(r, r.section__name || "")} Ignored below {whole(r.min_volume)} impressions a day
                      {r.absolute ? `, or a loss under ${r.metric === "ctr" ? share(r.absolute) + " points" : whole(r.absolute)}` : ""}.
                    </div>
                  </div>
                  {write && (
                    <button className="dq-btn small" disabled={busy} onClick={() => save("toggle-rule", { id: r.id, enabled: !r.enabled })}>
                      {r.enabled ? "Pause" : "Turn on"}
                    </button>
                  )}
                </div>
              ))
            ) : (
              <Empty>No rules yet. Create one, or turn on a suggestion below.</Empty>
            ))}
        </Card>
        <Create site={site} csrf={session.csrf} sections={tops} save={save} />
      </div>

      <Card label="Suggested by organIQ" style={{ borderColor: "#DDD6FE" }}>
        <div className="dq-between">
          <h2>Suggested by organIQ</h2>
          <span className="dq-note">
            Starter rules tested against {site.brand || "this site"}’s own last 90 days. Off until you turn them on.
          </span>
        </div>
        {suggestions.isLoading ? (
          <div style={{ marginTop: 14 }}><Skeleton rows={3} /></div>
        ) : offered.length ? (
          <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", marginTop: 14 }}>
            {offered.map((s) => (
              <div key={s.rule.name} className="dq-pop" style={{ padding: 16, borderRadius: 10, background: "#F5F3FF", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontWeight: 600, fontSize: 15 }}>{s.rule.name}</div>
                <div style={{ fontSize: 14, color: "#374151" }}>{describe(s.rule, s.section)}</div>
                <div className="dq-note">
                  Why: over the last 90 days this {fired(s.backtest)}.
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: "auto" }}>
                  <button className="dq-btn small" style={{ background: "#5B21B6", borderColor: "#5B21B6", color: "#fff" }} disabled={!write || busy} onClick={() => save("rules", s.rule)}>
                    Turn on
                  </button>
                  <button
                    className="dq-btn small"
                    onClick={() => {
                      const next = [...hidden, s.rule.name];
                      setHidden(next);
                      localStorage.setItem(store, JSON.stringify(next));
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Empty>No further suggestions. Every starter rule is on or dismissed.</Empty>
        )}
        <div style={{ marginTop: 14, fontSize: 13, color: "#374151" }}>
          <b>Always on:</b> late or missing Search Console days (Settings &amp; data health) · sitemap errors and warnings (Crawl &amp; indexing)
        </div>
      </Card>

      <Card label="Recently closed">
        <h2 style={{ marginBottom: 4 }}>Recently closed</h2>
        {closed.length ? (
          <div className="dq-rows">
            <div style={{ minWidth: 760 }}>
              <Row head cols={closedCols}>
                <span>Alert</span>
                <span>Closed by</span>
                <span>What happened</span>
                <span>Time to ack.</span>
              </Row>
              {closed.slice(0, 6).map((a) => (
                <Row key={a.id} cols={closedCols}>
                  <span className="dq-strong">{a.rule__name}</span>
                  <span>{a.acknowledged_by || "—"} · {day(a.closed)}</span>
                  <span>{a.reason}</span>
                  <span>{a.acknowledged ? lasted(hours(a.created, a.acknowledged)) : "—"}</span>
                </Row>
              ))}
            </div>
          </div>
        ) : (
          <Empty>Closed alerts appear here with who closed them and why.</Empty>
        )}
      </Card>
    </Page>
  );
}
