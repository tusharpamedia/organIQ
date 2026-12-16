"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, askOrganiq, type Filters, type Session, type Site } from "../lib/data";
import { useSave } from "./hooks";
import { type Answer, type Case } from "./Workspace";
import { Card, Chip, Empty, Lbl, Page, compact, day, signed, span, tone, whole } from "./ui";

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

export function Ask({
  site,
  session,
  filters,
  latest,
  navigate,
  tools,
  notices,
}: {
  site: Site;
  session: Session;
  filters: Filters;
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
  const current = list.find((c) => c.id === opened) || list[0];
  const ask = async (text: string) => {
    if (!text.trim()) return;
    const out = await save("cases", { question: text.trim().slice(0, 1800), playbook: "auto", filters, ask_sonnet: deep }).catch(() => null);
    if (!out) return;
    setOpened(Number(out.id));
    setQuestion("");
  };
  return (
    <Page
      title="Ask organIQ"
      sub="Ask in plain words. Every number in the answer comes from the dashboard’s data, never from a guess."
      actions={tools}
      notices={notices}
    >
      <div style={{ maxWidth: 1040, display: "flex", flexDirection: "column", gap: 18 }}>
        <div className="dq-chips dq-reveal" style={{ gap: 8 }}>
          <Chip tone="outline">Site: {site.site.replace(/^sc-domain:|^https?:\/\//, "")}</Chip>
          {filters.start && <Chip tone="outline">{span(filters.start, filters.end || filters.start)}</Chip>}
          {latest && <Chip tone="outline">Data through {day(latest)}</Chip>}
        </div>
        {error && <div className="notice error" role="alert">{error.message}</div>}
        {current ? (
          <>
            <div className="dq-expand" style={{ alignSelf: "flex-end", maxWidth: 620, background: "#4338CA", color: "#fff", borderRadius: "16px 16px 4px 16px", padding: "14px 18px", fontSize: 15, lineHeight: 1.5 }}>
              {current.question}
            </div>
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
          <Card><Empty>Ask your first question below.</Empty></Card>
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
        {list.length > 1 && (
          <Card label="Earlier questions">
            <h2 style={{ marginBottom: 4 }}>Earlier questions</h2>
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
