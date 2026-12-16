"use client";
import { useState, type ReactNode } from "react";
import { type Session, type Site } from "../lib/data";
import { today, useResource, useSave, type Note, type SectionRow } from "./hooks";
import { latestSections } from "./Shell";
import { type Case } from "./Workspace";
import { Card, Chip, Empty, Page, Row, Skeleton, addDays, day, type Tone } from "./ui";

type Review = {
  id: number;
  case_id: number;
  case__question: string;
  verdict: string;
  cause: string;
  action: string;
  outcome: string;
  actor__username: string;
  created: string;
};
type Kind = "event" | "rule" | "learning" | "review";
type Item = {
  key: string;
  kind: Kind;
  chip: [Tone, string];
  what: ReactNode;
  used: string;
  source: ReactNode;
  when: string;
  fresh?: boolean;
};
type Draft = { kind: string; day: string; section: string; title: string; note: string };

const EVENTS: [RegExp, string, string][] = [
  [/google|core update|spam update|algorithm|helpful content/, "update", "Google update"],
  [/a\/b|experiment|\btest(ed|ing)?\b/, "experiment", "Experiment"],
  [/sitemap/, "sitemap", "Sitemap"],
  [/publish|article|blog|content|rewr[io]te/, "content", "Content change"],
  [/releas|deploy|launch|shipped|went live|migrat|redirect|template|return(s|ed)? (404|410)/, "release", "Release"],
];
const LABEL: Record<string, [Kind, Tone, string, string]> = {
  update: ["event", "purple", "Event", "Marker on all charts · possible cause in verdicts"],
  release: ["event", "purple", "Event", "Marker on charts · measured in Recommendations"],
  content: ["event", "purple", "Event", "Marker on charts · measured in Recommendations"],
  experiment: ["event", "purple", "Event", "Marker on charts · measured in Recommendations"],
  initiative: ["event", "purple", "Event", "Marker on charts · launch cohort tracking"],
  sitemap: ["event", "purple", "Event", "Marker on charts"],
  note: ["event", "purple", "Event", "Marker on charts"],
  rule: ["rule", "blue", "Rule", "Brain check on Opportunities · recommendations"],
  learning: ["learning", "green", "Learning", "Context for alerts and similar drops"],
};
const SUBTYPE: Record<string, string> = {
  update: "Google update",
  release: "Release",
  content: "Content change",
  experiment: "Experiment",
  initiative: "Launch",
  sitemap: "Sitemap",
  note: "Note",
  rule: "Client rule",
  learning: "Team learning",
};
const CHANGES: Record<Kind, (date: string) => string> = {
  event: (date) => `A marker on every chart from ${date}. Treated as a possible cause for changes after that date in recommendation verdicts.`,
  rule: () => "Checked against every opportunity before it is sent to recommendations. Matching opportunities are flagged.",
  learning: () => "Listed with what organIQ knows, next to reviewed findings, so the same question is not investigated twice.",
  review: () => "",
};
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const cols = "96px minmax(0,1fr) minmax(0,1fr) minmax(0,1.1fr)";

/** Finds a date in plain words: "19 Nov", "Nov 19 2026", "2026-11-19", "yesterday". */
function findDate(text: string) {
  const now = today();
  const iso = text.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/);
  if (iso) return iso[0];
  if (/\byesterday\b/.test(text)) return addDays(now, -1);
  const names = MONTHS.join("|");
  const a = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${names})[a-z]*\\.?(?:\\s+(20\\d\\d))?`));
  const b = text.match(new RegExp(`\\b(${names})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?`));
  const hit = a ? [a[1], a[2], a[3]] : b ? [b[2], b[1], b[3]] : null;
  if (!hit) return null;
  const month = MONTHS.indexOf(hit[1]) + 1;
  const stamp = (year: number) => `${year}-${String(month).padStart(2, "0")}-${hit[0].padStart(2, "0")}`;
  const year = Number(now.slice(0, 4));
  if (hit[2]) return stamp(Number(hit[2]));
  // "from 1 Jan", said in December, means the coming January.
  const ahead = /\b(from|starting|until|by|will)\b/.test(text) && stamp(year) < now;
  return stamp(ahead ? year + 1 : year);
}
function understand(text: string, sections: SectionRow[]): Draft {
  const t = text.toLowerCase();
  const date = findDate(t);
  const rule = /\b(never|always|don'?t|do not|must( not)?|should(n'?t| not)?|stay|keep|only|avoid)\b/.test(t);
  const learned = /\b(because|caused|turned out|we (learned|found|confirmed)|was (due|from)|is from|root cause|worked|didn'?t work)\b/.test(t);
  const event = EVENTS.find(([pattern]) => pattern.test(t));
  const kind = rule ? "rule" : event && (date || !learned) ? event[1] : learned ? "learning" : "note";
  const section = sections.find((s) => t.includes(s.name.toLowerCase()) || (s.kind === "prefix" && t.includes(s.definition.toLowerCase())));
  const first = text.trim().split(/(?<=[.!?])\s/)[0];
  return {
    kind,
    day: date || today(),
    section: section ? String(section.id) : "",
    title: first.replace(/[.!?]+$/, "").slice(0, 180),
    note: text.trim() === first ? "" : text.trim(),
  };
}

export function Brain({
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
  const notes = useResource<Note[]>(site.id, "annotations");
  const reviews = useResource<Review[]>(site.id, "reviews");
  const cases = useResource<Case[]>(site.id, "cases");
  const sections = useResource<SectionRow[]>(site.id, "sections");
  const { save, error, busy } = useSave(site.id, session.csrf);
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [all, setAll] = useState(false);
  const write = site.role !== "viewer";
  const tops = latestSections(sections.data);
  const name = (id: string | number | null) => tops.find((s) => String(s.id) === String(id))?.name;

  const items: Item[] = [
    ...(notes.data || [])
      .filter((n) => LABEL[n.kind])
      .map((n): Item => {
        const [kind, tone, label, used] = LABEL[n.kind];
        return {
          key: "n" + n.id,
          kind,
          chip: [tone, label],
          what:
            kind === "event" ? (
              <>
                <b>{day(n.day, true)}</b> · {n.title}
                {n.section__name ? ` · ${n.section__name}` : ""}
              </>
            ) : (
              <>
                {n.title}
                {n.note && <span className="sub">{n.note}</span>}
              </>
            ),
          used: n.section__name && kind !== "event" ? `${used} · ${n.section__name}` : used,
          source: n.actor__username ? `Added by ${n.actor__username} · ${day(n.created)}` : n.kind === "sitemap" ? "Search Console sitemap import" : "Imported",
          when: kind === "event" ? n.day : n.created,
          fresh: n.id === saved,
        };
      }),
    ...(reviews.data || []).map((r): Item => {
      const confirmed = r.verdict === "confirmed";
      return {
        key: "r" + r.id,
        kind: confirmed ? "learning" : "review",
        chip: confirmed ? ["green", "Learning"] : r.verdict === "rejected" ? ["grey", "Rejected"] : ["amber", "Review"],
        what: (
          <>
            {r.case__question}
            <span className="sub">{r.cause || r.action}</span>
          </>
        ),
        used: confirmed ? "Context for answers about similar cases" : r.verdict === "rejected" ? "Kept so the same cause is not suggested again" : "Not used until confirmed",
        source: `${confirmed ? "Confirmed" : "Reviewed"} by ${r.actor__username} · ${day(r.created)}`,
        when: r.created,
      };
    }),
    ...(cases.data || [])
      .filter((c) => c.status === "ready" && c.answer?.hypothesis && !reviews.data?.some((r) => r.case_id === c.id))
      .map((c): Item => ({
        key: "c" + c.id,
        kind: "review",
        chip: ["amber", "Review"],
        what: (
          <>
            “{c.answer.hypothesis}”
            <span className="sub">{c.question}</span>
          </>
        ),
        used: "Not used until approved",
        when: c.created,
        source: (
          <span style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            Suggested by organIQ
            {write &&
              (["confirmed", "rejected"] as const).map((verdict) => (
                <button
                  key={verdict}
                  className="dq-btn small"
                  style={{ padding: "5px 10px" }}
                  disabled={busy}
                  onClick={() =>
                    save("reviews", {
                      case: c.id,
                      verdict,
                      cause: c.answer.hypothesis.slice(0, 3000),
                      action: (c.answer.next_check || "Reviewed in organIQ Brain").slice(0, 3000),
                      action_date: today(),
                      evaluate_on: addDays(today(), 28),
                    })
                  }
                >
                  {verdict === "confirmed" ? "Approve" : "Reject"}
                </button>
              ))}
          </span>
        ),
      })),
  ].sort((a, b) => Number(b.fresh || 0) - Number(a.fresh || 0) || b.when.localeCompare(a.when));
  const count = (kind: Kind) => items.filter((i) => i.kind === kind).length;
  const listed = items.filter((i) => filter === "all" || i.kind === filter);
  const shown = all ? listed : listed.slice(0, 12);
  const [kind, tone, label] = draft ? LABEL[draft.kind] : LABEL.note;
  const loading = notes.isLoading || reviews.isLoading;

  return (
    <Page
      title="organIQ Brain"
      sub={
        <>
          Teach organIQ what your team knows. Everything saved here shows on
          charts and shapes verdicts and opportunity checks. It stays inside
          the {site.client || site.brand} workspace.
        </>
      }
      actions={tools}
      notices={notices}
    >
      {(notes.error || error) && (
        <div className="notice error" role="alert">{(notes.error || error)!.message}</div>
      )}
      <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,380px),1fr))", gap: 16 }}>
        <Card label="Teach organIQ" style={{ borderColor: "#C7D2FE" }}>
          <h2>Teach organIQ</h2>
          <p className="dq-lede" style={{ color: "#4B5563", margin: "6px 0 12px" }}>
            Write it the way you’d tell a colleague: an event, a client decision or something you’ve learned.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!text.trim()) return;
              setDraft(understand(text, tops));
              setEditing(false);
              setSaved(null);
            }}
          >
            <label htmlFor="teach" style={{ position: "absolute", left: -9999 }}>
              What should organIQ remember?
            </label>
            <textarea
              id="teach"
              className="dq-area"
              rows={4}
              maxLength={4000}
              style={{ fontSize: 15, lineHeight: 1.5, borderRadius: 10, padding: "12px 14px", resize: "vertical" }}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={!write}
            />
            <div className="dq-between" style={{ alignItems: "center", marginTop: 12 }}>
              <span className="dq-foot">e.g. “Expired jobs return 410 from 1 Jan” · “Never nofollow internal links”</span>
              <button className="dq-btn indigo" disabled={!write || !text.trim()}>
                Teach organIQ
              </button>
            </div>
          </form>
        </Card>

        <Card label="organIQ understood this as" style={{ background: "#FAFAFF", borderColor: "#DDD6FE" }}>
          <h2>organIQ understood this as</h2>
          {!draft ? (
            <Empty>
              {saved ? "Saved to Brain. It is first in the list below." : "Write something on the left. organIQ shows how it read it before anything is saved."}
            </Empty>
          ) : (
            <div key={draft.title + draft.kind} className="dq-expand">
              <div className="dq-form" style={{ gridTemplateColumns: "120px minmax(0,1fr)", gap: "10px 14px", fontSize: 14, marginTop: 14, alignItems: "center" }}>
                <span style={{ color: "#4B5563" }}>Type</span>
                {editing ? (
                  <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
                    {Object.keys(LABEL).filter((k) => k !== "initiative").map((k) => (
                      <option key={k} value={k}>{LABEL[k][2]} · {SUBTYPE[k]}</option>
                    ))}
                  </select>
                ) : (
                  <span><Chip tone={tone}>{label}</Chip> {SUBTYPE[draft.kind]}</span>
                )}
                <span style={{ color: "#4B5563" }}>{kind === "event" ? "Date" : "Saved on"}</span>
                {editing && kind === "event" ? (
                  <input type="date" value={draft.day} max={addDays(today(), 366)} onChange={(e) => setDraft({ ...draft, day: e.target.value || today() })} />
                ) : (
                  <span>{day(draft.day, true)}</span>
                )}
                <span style={{ color: "#4B5563" }}>Applies to</span>
                {editing ? (
                  <select value={draft.section} onChange={(e) => setDraft({ ...draft, section: e.target.value })}>
                    <option value="">Whole site</option>
                    {tops.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                ) : (
                  <span>{name(draft.section) || "Whole site"}</span>
                )}
                <span style={{ color: "#4B5563" }}>Saved as</span>
                {editing ? (
                  <input value={draft.title} maxLength={180} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
                ) : (
                  <span>{draft.title}</span>
                )}
                <span style={{ color: "#4B5563" }}>What changes</span>
                <span>{CHANGES[kind](day(draft.day))}</span>
                <span style={{ color: "#4B5563" }}>Saved by</span>
                <span>{session.username} · {site.client || site.brand} workspace only</span>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
                <button
                  className="dq-btn dark"
                  disabled={busy || !draft.title.trim()}
                  onClick={async () => {
                    const out = await save("annotations", {
                      kind: draft.kind,
                      day: kind === "event" ? draft.day : today(),
                      title: draft.title.trim(),
                      note: draft.note,
                      ...(draft.section ? { section: Number(draft.section) } : {}),
                    }).catch(() => null);
                    if (!out) return;
                    setSaved(Number(out.id));
                    setDraft(null);
                    setText("");
                    setFilter("all");
                  }}
                >
                  {busy ? "Saving…" : "Save to Brain"}
                </button>
                <button className="dq-btn" onClick={() => setEditing((v) => !v)}>
                  {editing ? "Done editing" : "Edit details"}
                </button>
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card label="What organIQ knows">
        <div className="dq-between" style={{ alignItems: "center" }}>
          <h2>What organIQ knows about {site.brand || "this site"}</h2>
          <div className="dq-chips">
            <Chip tone={filter === "all" ? "dark" : "outline"} onClick={() => setFilter("all")}>All · {items.length}</Chip>
            <Chip tone={filter === "event" ? "dark" : "outline"} onClick={() => setFilter("event")}>Events · {count("event")}</Chip>
            <Chip tone={filter === "rule" ? "dark" : "outline"} onClick={() => setFilter("rule")}>Rules · {count("rule")}</Chip>
            <Chip tone={filter === "learning" ? "dark" : "outline"} onClick={() => setFilter("learning")}>Learnings · {count("learning")}</Chip>
            <Chip tone={filter === "review" ? "dark" : "amber"} onClick={() => setFilter("review")}>Needs review · {count("review")}</Chip>
          </div>
        </div>
        {loading ? (
          <div style={{ marginTop: 14 }}><Skeleton rows={4} /></div>
        ) : shown.length ? (
          <div className="dq-rows" style={{ marginTop: 6 }}>
            <div style={{ minWidth: 760 }}>
              <Row head cols={cols}>
                <span>Type</span>
                <span>What</span>
                <span>Where it’s used</span>
                <span>Source</span>
              </Row>
              {shown.map((item) => (
                <div key={item.key} className={item.fresh ? "dq-expand" : undefined} style={{ background: item.fresh ? "#FAFAFF" : item.chip[1] === "Review" ? "#FFFBEB" : undefined }}>
                  <Row cols={cols}>
                    <span><Chip tone={item.chip[0]}>{item.chip[1]}</Chip></span>
                    <span>{item.what}</span>
                    <span>{item.used}</span>
                    <span>{item.fresh ? "Added by you just now" : item.source}</span>
                  </Row>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <Empty>
            {filter === "all" ? "Nothing saved yet. Teach organIQ its first event or rule above." : "Nothing of this type yet."}
          </Empty>
        )}
        {listed.length > 12 && (
          <button className="dq-link" style={{ marginTop: 12 }} onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer" : `Show all ${listed.length}`}
          </button>
        )}
      </Card>
    </Page>
  );
}
