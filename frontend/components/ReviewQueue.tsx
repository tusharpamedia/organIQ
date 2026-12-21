"use client";
import { useState, type ReactNode } from "react";
import { type Session, type Site } from "../lib/data";
import {
  useResource,
  useSave,
  type QueueItem,
  type Question,
  type TeamReview,
} from "./hooks";
import { clock, period, proper, rich } from "./review";
import { Card, Chip, Empty, Page, Skeleton, Stat, day } from "./ui";

/** Where a piece of text appears, as the label on its card. */
function where(item: QueueItem) {
  if (item.kind === "verdict") return "Today · Verdict and next";
  return `Today · Signals · ${item.content.tag || "Signal"}`;
}
const body = (item: QueueItem) =>
  item.kind === "verdict" ? (
    <>
      {rich(item.content.verdict)} <b>Next:</b> {rich(item.content.next)}
    </>
  ) : (
    <>
      {rich(item.content.headline)}. {rich(item.content.detail)}
    </>
  );

function Waiting({
  item,
  busy,
  decide,
  client,
}: {
  item: QueueItem;
  busy: boolean;
  decide: (item: QueueItem, action: string, content?: Record<string, string>) => Promise<unknown>;
  client: string;
}) {
  const [editing, setEditing] = useState(false);
  const fields: [string, string][] =
    item.kind === "verdict"
      ? [
          ["verdict", "Verdict"],
          ["next", "Next"],
        ]
      : [
          ["headline", "Headline"],
          ["detail", "Detail"],
        ];
  return (
    <div className="dq-item">
      <div className="dq-between">
        <span className="where">{where(item)}</span>
        <Chip tone={item.note ? "red" : "amber"}>
          {item.note ? "Conflicts with a team note" : "Needs review"}
        </Chip>
      </div>
      <div className="dq-note" style={{ color: "#374151" }}>
        Why it is here: {item.reason}
      </div>
      {editing ? (
        <form
          style={{ display: "grid", gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            decide(
              item,
              "approve",
              Object.fromEntries(fields.map(([key]) => [key, String(form.get(key))])),
            ).then(() => setEditing(false), () => {});
          }}
        >
          {fields.map(([key, label]) => (
            <label key={key} className="dq-lbl" style={{ display: "grid", gap: 4 }}>
              {label}
              <textarea
                name={key}
                className="dq-area"
                rows={key === "verdict" || key === "detail" ? 3 : 2}
                required
                defaultValue={item.content[key as "verdict"]}
              />
            </label>
          ))}
          <span className="dq-note">Wrap a phrase in **two asterisks** to make it bold.</span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="dq-btn dark small" disabled={busy}>
              Save and approve for client
            </button>
            <button type="button" className="dq-btn small" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="text">{body(item)}</div>
          {item.note && <div className="conflict">{item.note}</div>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="dq-btn dark small" disabled={busy} onClick={() => decide(item, "approve")}>
              Approve for client
            </button>
            <button className="dq-btn small" disabled={busy} onClick={() => setEditing(true)}>
              Edit, then approve
            </button>
            <button
              className="dq-btn small"
              disabled={busy}
              title={`${client} never sees this text`}
              onClick={() => decide(item, "team")}
            >
              Keep team only
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Asked({
  q,
  client,
  busy,
  reply,
}: {
  q: Question;
  client: string;
  busy: boolean;
  reply: (id: number, text: string) => Promise<unknown>;
}) {
  return (
    <div className="dq-item">
      <div className="dq-between">
        <span className="where">
          Question from {client} · {day(q.created)}
        </span>
        <Chip tone={q.reply ? "green" : "amber"}>{q.reply ? "Answered" : "Needs a reply"}</Chip>
      </div>
      <div className="text">{q.text}</div>
      {q.reply ? (
        <div className="dq-note" style={{ color: "#374151" }}>
          <b>
            {q.replied_by || "Your team"}, {day(q.replied)}:
          </b>{" "}
          {q.reply}
        </div>
      ) : (
        <form
          style={{ display: "grid", gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            const text = String(new FormData(e.currentTarget).get("reply") || "").trim();
            if (text) reply(q.id, text).catch(() => {});
          }}
        >
          <textarea
            name="reply"
            className="dq-area"
            rows={2}
            required
            maxLength={2000}
            aria-label={`Reply to ${client}`}
            placeholder={`Your reply. ${client} sees it on their Today screen.`}
          />
          <div>
            <button className="dq-btn dark small" disabled={busy}>
              Send reply
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function ReviewQueue({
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
  const queue = useResource<TeamReview>(site.id, "review");
  const { save, busy, error } = useSave(site.id, session.csrf);
  const client = queue.data?.client_name ? proper(queue.data.client_name) : proper(site.client);
  const q = queue.data;
  const items = q?.items || [];
  const waiting = items.filter((item) => item.status === "waiting");
  const auto = items.filter((item) => item.status === "auto");
  const decided = items.filter((item) => ["approved", "team"].includes(item.status));
  const conflicts = waiting.filter((item) => item.note).length;
  const admin = site.role === "admin";
  const stale = q && q.day !== q.today;
  const when = stale && q.day ? `on ${day(q.day)}` : "today";
  const decide = (item: QueueItem, action: string, content?: Record<string, string>) =>
    save("review", { action, id: item.id, content });
  const write = (
    <button className="dq-btn dark small" disabled={busy} onClick={() => save("review", { action: "write" }).catch(() => {})}>
      {busy ? "Writing…" : "Write today’s text"}
    </button>
  );

  return (
    <Page
      title="Review queue"
      sub={
        <>
          organIQ writes one version a day, after the morning data run: a
          verdict, its signals and the numbers behind them. {client} moves to
          today’s version when your team approves its verdict, and keeps the
          version before it until then.
        </>
      }
      actions={tools}
      notices={notices}
    >
      {(queue.error || error) && (
        <div className="notice error" role="alert">
          {(queue.error || error)!.message}
        </div>
      )}
      <section aria-label="Review summary" className="dq-grid four">
        <Stat
          label="Written at"
          value={q?.written ? clock(q.written) : "—"}
          note={
            !q
              ? "Loading…"
              : !q.written
                ? "Nothing written yet"
                : `${day(q.day)}${q.start ? ` · data for ${period(q.start, q.end)}` : ""}`
          }
        />
        <Stat
          label="Waiting for you"
          value={<span style={{ color: waiting.length ? "#92400E" : undefined }}>{waiting.length}</span>}
          note={
            conflicts
              ? `${conflicts} ${conflicts === 1 ? "conflicts" : "conflict"} with a team note`
              : waiting.length
                ? "None conflicts with a team note"
                : "Nothing to review"
          }
        />
        <Stat
          label="Auto-approved"
          value={<span style={{ color: auto.length ? "#166534" : undefined }}>{auto.length}</span>}
          note={auto.length ? "By your rules, already live" : "No rule matched today’s text"}
        />
        <Stat
          label={`${client} sees now`}
          value={q?.client_day ? day(q.client_day) : "—"}
          note={
            q?.client_day
              ? `Last approved version · data for ${period(q.client.start, q.client.end)}`
              : "No approved verdict yet"
          }
        />
      </section>

      {stale && (
        <div className="dq-banner" role="status">
          <span>
            {q!.day
              ? `The latest text is from ${day(q!.day)}. Today’s has not been written yet.`
              : "organIQ has not written any text for this site yet."}{" "}
            The daily job writes it after the data run; you can also write it now.
          </span>
          {write}
        </div>
      )}

      <div className="dq-queue">
        <div className="main">
          <div className="dq-between">
            <p className="dq-lbl">Waiting for review</p>
            {waiting.length > 1 && (
              <button
                className="dq-btn dark small"
                disabled={busy}
                title={`Approves all ${waiting.length} as written and moves ${client} to this version`}
                onClick={() => save("review", { action: "approve_all" }).catch(() => {})}
              >
                Approve all {waiting.length} for client
              </button>
            )}
          </div>
          {queue.isLoading && <Skeleton rows={4} />}
          {waiting.map((item) => (
            <Waiting key={item.id} item={item} busy={busy} decide={decide} client={client} />
          ))}
          {q && !waiting.length && (
            <div className="dq-item">
              <Empty>
                {!items.length
                  ? "No text has been written yet."
                  : q.client_day === q.day
                    ? `Nothing is waiting. ${client} sees this version.`
                    : `Nothing is waiting. The verdict was kept for the team, so ${client} still sees ${
                        q.client_day ? `the ${day(q.client_day)} version` : "nothing from organIQ"
                      }.`}
              </Empty>
            </div>
          )}

          {!!auto.length && (
            <div className="dq-item">
              <div className="dq-between">
                <span className="where">Auto-approved {when}</span>
                <Chip tone="green">{auto.length} live</Chip>
              </div>
              {auto.map((item) => (
                <div className="dq-between" key={item.id} style={{ borderTop: "1px solid #F0F1F3", paddingTop: 10, alignItems: "flex-start", flexWrap: "nowrap" }}>
                  <span style={{ fontSize: 14, minWidth: 0 }}>
                    <span className="dq-note">{where(item).replace("Today · ", "")}: </span>
                    {body(item)}
                  </span>
                  <span style={{ flex: "none", textAlign: "right", fontSize: 12, fontWeight: 600, color: "#166534", maxWidth: 170 }}>
                    {item.reason}
                  </span>
                </div>
              ))}
            </div>
          )}

          {!!decided.length && (
            <div className="dq-item">
              <span className="where">Reviewed {when}</span>
              {decided.map((item) => (
                <div className="dq-between" key={item.id} style={{ borderTop: "1px solid #F0F1F3", paddingTop: 10, alignItems: "flex-start", flexWrap: "nowrap", gap: 12 }}>
                  <span style={{ fontSize: 14, minWidth: 0 }}>
                    <span className="dq-note">{where(item).replace("Today · ", "")}: </span>
                    {body(item)}
                  </span>
                  <span style={{ flex: "none", textAlign: "right", fontSize: 12, display: "grid", gap: 4, justifyItems: "end" }}>
                    <Chip tone={item.status === "team" ? "grey" : "green"}>
                      {item.status === "team" ? "Team only" : item.edited ? "Approved, edited" : "Approved"}
                    </Chip>
                    <span className="dq-note">
                      {item.decided_by} · {clock(item.decided)}
                    </span>
                    <button className="dq-link" style={{ fontSize: 12 }} disabled={busy} onClick={() => decide(item, "reopen").catch(() => {})}>
                      Reopen
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}

          {!!q?.questions.length && (
            <>
              <p className="dq-lbl" style={{ marginTop: 8 }}>
                Questions from {client}
              </p>
              {q.questions.map((question) => (
                <Asked
                  key={question.id}
                  q={question}
                  client={client}
                  busy={busy}
                  reply={(id, reply) => save("questions", { id, reply })}
                />
              ))}
            </>
          )}
        </div>

        <div className="side">
          <Card label="Auto-approve rules">
            <h2>Auto-approve rules for {client}</h2>
            <p className="dq-lede" style={{ fontSize: 13 }}>
              A type of text becomes eligible after your team approves it
              unchanged for 4 weeks. Only a workspace admin can turn a rule on.
            </p>
            {(q?.rules || []).map((rule) => (
              <div className="dq-rule" key={rule.family}>
                <span>
                  <b>{rule.label}</b>
                  <small>{rule.detail}</small>
                </span>
                <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  {rule.eligible && !rule.enabled && <Chip tone="blue">Eligible to turn on</Chip>}
                  <button
                    type="button"
                    role="switch"
                    className="dq-switch"
                    aria-checked={rule.enabled}
                    aria-label={`Auto-approve: ${rule.label}`}
                    disabled={busy || !admin || (!rule.eligible && !rule.enabled)}
                    title={
                      !admin
                        ? "Only a workspace admin can change a rule"
                        : !rule.eligible && !rule.enabled
                          ? "Not eligible yet"
                          : undefined
                    }
                    onClick={() =>
                      save("review", { action: "rule", family: rule.family, enabled: !rule.enabled }).catch(() => {})
                    }
                  />
                </span>
              </div>
            ))}
            <div className="dq-rule">
              <span>
                <b>New cause, low confidence, or conflicts with a team note</b>
                <small>Never auto-approved</small>
              </span>
              <Chip tone="grey">Always reviewed</Chip>
            </div>
            <div className="dq-box" style={{ marginTop: 14, fontSize: 13 }}>
              If nobody reviews today’s text, {client} keeps the last approved
              version with its date. Urgent issues go to your team as alerts,
              never to the client as AI text.
            </div>
            <p className="dq-note" style={{ marginTop: 12 }}>
              {q?.median_minutes == null
                ? "Review time appears once your team has reviewed a few days."
                : `Median review time this month: ${q.median_minutes} min per text`}
            </p>
          </Card>
        </div>
      </div>
    </Page>
  );
}
