"use client";
import { useState, type ReactNode } from "react";
import { type Session, type Site } from "../lib/data";
import { today, useResource, useSave, type Rec, type SectionRow } from "./hooks";
import { latestSections } from "./Shell";
import { LaunchMetrics } from "./Workspace";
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
  addDays,
  day,
  signed,
  type Tone,
} from "./ui";

const TYPE: Record<string, string> = {
  proposal: "Proposed",
  release: "Release",
  content: "Content",
  experiment: "Experiment",
  initiative: "Launch",
};
const VERDICT_DAYS = 28;
const DONE = ["worked", "none", "hurt"];
const cols =
  "minmax(0,2.4fr) minmax(0,1fr) minmax(0,1fr) minmax(0,.8fr) minmax(0,.8fr) minmax(0,1fr) minmax(0,2.2fr)";

const net = (r: Rec) =>
  // The reference has its own column, so the chip carries only the difference.
  r.net == null ? "" : `${signed(r.net, 1)}${r.reference_name ? " pts" : "%"}`;
export function recVerdict(r: Rec): [Tone, string] {
  const due = r.live ? day(addDays(r.live, VERDICT_DAYS)) : "";
  if (r.manual)
    return [
      r.state === "worked" ? "blue" : r.state === "hurt" ? "orange" : "grey",
      `${r.state === "worked" ? "Worked" : r.state === "hurt" ? "Hurt" : "No effect"} · recorded by the team`,
    ];
  switch (r.state) {
    case "waiting":
      return ["amber", "Waiting for dev"];
    case "scheduled":
      return ["grey", `Goes live ${day(r.live)}`];
    case "measuring":
      return r.net != null && Math.abs(r.net) >= 5
        ? [r.net > 0 ? "blue" : "orange", `Early signal · clicks ${net(r)}`]
        : ["grey", `Too early · due ${due}`];
    case "worked":
      return ["blue", `Worked · clicks ${net(r)}`];
    case "hurt":
      return ["orange", `Hurt · clicks ${net(r)}`];
    case "none":
      return ["grey", r.confounded ? "No effect · Google update in window" : `No effect · ${net(r)}, within noise`];
    default:
      return ["grey", "Not measured · days missing"];
  }
}

function Detail({ r, site, write, save }: { r: Rec; site: Site; write: boolean; save: ReturnType<typeof useSave>["save"] }) {
  return (
    <div className="dq-box dq-expand" style={{ margin: "0 0 12px", display: "grid", gap: 12 }}>
      {r.note && <div>{r.note}</div>}
      <dl className="dq-dl">
        <dt>Logged by</dt>
        <dd>{r.by || "—"} · {day(r.shared, true)}</dd>
        {r.change != null && (
          <>
            <dt>Measured</dt>
            <dd>
              Clicks {signed(r.change, 1)}% over the {r.live_days} days after going live, against the same number of days before
              {r.reference != null ? `; ${r.reference_name} moved ${signed(r.reference, 1)}% over the same days.` : "."}
              {r.confounded ? " A Google update in organIQ Brain falls inside this window." : ""}
            </dd>
          </>
        )}
        {r.outcome && (
          <>
            <dt>Outcome</dt>
            <dd>{r.outcome}</dd>
          </>
        )}
      </dl>
      {r.kind === "initiative" && <LaunchMetrics site={site.id} id={r.id} />}
      {write && r.state === "waiting" && (
        <div>
          <Lbl>Mark live</Lbl>
          <div style={{ marginTop: 8 }}>
            <DataForm button="Mark live" submit={(v) => save("live", { ...v, id: r.id })}>
              <label>
                Went live on
                <input type="date" name="day" defaultValue={today()} required />
              </label>
              <label>
                Type of change
                <select name="kind" defaultValue="release">
                  <option value="release">Release (template, tags, links)</option>
                  <option value="content">Content</option>
                  <option value="experiment">Experiment</option>
                </select>
              </label>
            </DataForm>
          </div>
        </div>
      )}
      {write && r.state !== "waiting" && (
        <div>
          <Lbl>Record what the team saw</Lbl>
          <div style={{ marginTop: 8 }}>
            <DataForm
              button="Save outcome"
              tone="dark"
              submit={(v) => save("outcomes", { id: r.id, outcome: `${v.result}: ${v.detail}` })}
            >
              <label>
                Result
                <select name="result" defaultValue="Worked">
                  <option>Worked</option>
                  <option>No effect</option>
                  <option>Hurt</option>
                  <option value="Note">Note only (keep the measured verdict)</option>
                </select>
              </label>
              <label>
                What happened
                <input name="detail" required maxLength={3900} />
              </label>
            </DataForm>
          </div>
        </div>
      )}
    </div>
  );
}

export function Recommendations({
  site,
  session,
  tools,
  notices,
}: {
  site: Site;
  session: Session;
  tools: ReactNode;
  notices?: ReactNode;
}) {
  const recs = useResource<Rec[]>(site.id, "recommendations");
  const sections = useResource<SectionRow[]>(site.id, "sections");
  const { save, error } = useSave(site.id, session.csrf);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const write = site.role !== "viewer";
  const rows = recs.data || [];
  const count = (...states: string[]) => rows.filter((r) => states.includes(r.state)).length;
  const verdicts = count(...DONE);
  const live = rows.filter((r) => r.state === "measuring" && r.live);
  const nextDue = live.map((r) => addDays(r.live!, VERDICT_DAYS)).sort()[0];
  const first = rows.map((r) => r.shared).sort()[0];
  const groups = new Map<string, Rec[]>();
  for (const r of rows.filter((x) => DONE.includes(x.state))) {
    const name = `${TYPE[r.kind]} changes on ${r.section || "the whole site"}`;
    groups.set(name, [...(groups.get(name) || []), r]);
  }
  const cohorts = (sections.data || []).filter((s) => s.kind === "cohort");
  const shown = all ? rows : rows.slice(0, 9);
  return (
    <Page
      title="Recommendations"
      sub={
        <>
          Your team logs each recommendation. {VERDICT_DAYS} days after it goes
          live, organIQ compares clicks on the changed section with the rest of
          the site (or a comparison cohort) and flags any Google update in the
          window.
        </>
      }
      actions={
        <>
          {tools}
          {write && (
            <button className="dq-btn primary" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
              + Log a recommendation
            </button>
          )}
        </>
      }
      notices={notices}
    >
      {(recs.error || error) && (
        <div className="notice error" role="alert">{(recs.error || error)!.message}</div>
      )}
      {adding && (
        <Card label="Log a recommendation" className="dq-expand" style={{ borderColor: "#BFDBFE" }}>
          <h2 style={{ marginBottom: 12 }}>Log a recommendation</h2>
          <DataForm
            button="Save recommendation"
            cancel={() => setAdding(false)}
            submit={async ({ status, live_day, ...v }) => {
              await save("annotations", {
                ...v,
                kind: status,
                day: status === "proposal" ? today() : live_day || today(),
              });
              setAdding(false);
            }}
          >
            <label className="full">
              Recommendation
              <input name="title" required maxLength={180} placeholder="e.g. Titles: role + city + job count" />
            </label>
            <label>
              Status
              <select name="status" defaultValue="proposal">
                <option value="proposal">Shared, not live yet</option>
                <option value="release">Live · release</option>
                <option value="content">Live · content</option>
                <option value="experiment">Live · experiment</option>
                {cohorts.length > 0 && <option value="initiative">Live · launch (frozen cohort)</option>}
              </select>
            </label>
            <label>
              Live date <small>(if already live)</small>
              <input type="date" name="live_day" max={today()} />
            </label>
            <label>
              Section it changes
              <select name="section" defaultValue="">
                <option value="">Whole site</option>
                {latestSections(sections.data).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
                {cohorts.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} · cohort v{s.version}</option>
                ))}
              </select>
            </label>
            {cohorts.length > 0 && (
              <label>
                Compare against <small>(untouched cohort)</small>
                <select name="control" defaultValue="">
                  <option value="">Rest of the site</option>
                  {cohorts.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} · v{s.version}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="full">
              What changes and why
              <textarea name="note" rows={3} maxLength={4000} />
            </label>
          </DataForm>
        </Card>
      )}

      <section aria-label="Summary" className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))" }}>
        <Stat label="Logged" value={rows.length} note={first ? `since ${day(first, true)}` : "nothing logged yet"} />
        <Stat
          label="Live, waiting for verdict"
          value={count("measuring", "scheduled")}
          note={nextDue ? `next due ${day(nextDue)}` : "none live"}
        />
        <Stat label="Worked" value={<span className="dq-up">{count("worked")}</span>} note={`of ${verdicts} verdicts`} />
        <Stat
          label="No effect / hurt"
          value={<span className="dq-down">{count("none")} / {count("hurt")}</span>}
          note={`of ${verdicts} verdicts`}
        />
        <Stat label="Waiting for dev" value={count("waiting")} note="shared, not live" />
      </section>

      <Card label="Patterns" style={{ borderColor: "#BFDBFE" }}>
        <div className="dq-between">
          <h2>Patterns organIQ has found so far</h2>
          <Chip tone="grey">Low confidence until 5+ verdicts per type</Chip>
        </div>
        {groups.size ? (
          <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", marginTop: 14 }}>
            {[...groups].map(([name, list]) => {
              const worked = list.filter((r) => r.state === "worked").length;
              const hurt = list.filter((r) => r.state === "hurt").length;
              return (
                <div
                  key={name}
                  className="dq-pop"
                  style={{ padding: 14, borderRadius: 10, background: worked * 2 > list.length ? "#EFF6FF" : hurt ? "#FFF7ED" : "#F9FAFB" }}
                >
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{name}</div>
                  <div style={{ fontSize: 14, color: "#374151", marginTop: 4 }}>
                    {worked} of {list.length} worked
                    {hurt ? `; ${hurt} hurt, review before repeating` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <Empty>
            No verdicts yet. A pattern appears once recommendations of one type
            have been live for {VERDICT_DAYS} days.
          </Empty>
        )}
      </Card>

      <Card label="Recommendation log">
        <div className="dq-between">
          <h2>Log</h2>
          <span className="dq-note">
            Showing {shown.length} of {rows.length} · newest first
          </span>
        </div>
        {recs.isLoading ? (
          <Skeleton rows={4} />
        ) : rows.length ? (
          <div className="dq-rows">
            <div style={{ minWidth: 960 }}>
              <Row head cols={cols}>
                <span>Recommendation</span>
                <span>Section</span>
                <span>Type</span>
                <span>Shared</span>
                <span>Live</span>
                <span>Compared with</span>
                <span>Verdict</span>
              </Row>
              {shown.map((r) => {
                const [tone, text] = recVerdict(r);
                return (
                  <div key={r.id}>
                    <Row cols={cols} onClick={() => setOpen(open === r.id ? null : r.id)}>
                      <span className="dq-strong">{r.title}</span>
                      <span>{r.section || "Whole site"}</span>
                      <span>{TYPE[r.kind]}</span>
                      <span>{day(r.shared)}</span>
                      <span>{r.live ? day(r.live) : <span className="dq-flat">—</span>}</span>
                      <span>{r.reference_name || (r.live ? "Days before" : "—")}</span>
                      <span><Chip tone={tone}>{text}</Chip></span>
                    </Row>
                    {open === r.id && <Detail r={r} site={site} write={write} save={save} />}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <Empty>
            Nothing logged yet. Log a recommendation here, or send one from
            Opportunities.
          </Empty>
        )}
        {rows.length > 9 && (
          <button className="dq-link" style={{ marginTop: 12 }} onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer" : `Show all ${rows.length}`}
          </button>
        )}
      </Card>
    </Page>
  );
}
