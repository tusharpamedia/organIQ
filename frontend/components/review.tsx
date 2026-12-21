"use client";
import { type ReactNode } from "react";
import { type QueueItem, type ReviewContent } from "./hooks";
import { Chip, Sparkline, day, type Tone } from "./ui";

/** Text with **bold** runs, the way organIQ writes it. */
export function rich(text = ""): ReactNode {
  return text
    .split(/\*\*(.+?)\*\*/g)
    .map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));
}
/** A stored time as India time, such as "10:04 IST". */
export function clock(value: string | null | undefined) {
  if (!value) return "—";
  return (
    new Date(value).toLocaleTimeString("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
    }) + " IST"
  );
}
/** A stored time as an India date and time, such as "21 Dec, 09:31 IST". */
export function stamp(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value).toLocaleDateString("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  });
  return `${date}, ${clock(value)}`;
}
/** Two dates as a short range without the year, such as "13–19 Dec". */
export function period(start: string | null | undefined, end: string | null | undefined) {
  if (!start || !end) return "";
  const first = start.slice(0, 7) === end.slice(0, 7) ? String(Number(start.slice(8, 10))) : day(start);
  return `${first}–${day(end)}`;
}
export const proper = (name = "") => name.charAt(0).toUpperCase() + name.slice(1);
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const TAG: Record<string, [Tone, string]> = {
  Risk: ["orange", "#EA580C"],
  Opportunity: ["blue", "#2563EB"],
  Demand: ["purple", "#A855F7"],
};

/** Where a piece of text stands in review: wording and colour. */
export function reviewState(item: QueueItem): [string, string] {
  if (item.status === "auto") return [`Auto-approved: ${lower(item.reason)}`, "#166534"];
  if (item.status === "waiting")
    return [`Waiting for review: ${lower(item.reason)}`, "#92400E"];
  if (item.status === "team") return ["Team only", "#6B7280"];
  return [item.edited ? "Approved for client, edited" : "Approved for client", "#166534"];
}

/** One signal: what was spotted, its recent shape, when it bites and how sure. */
export function SignalRow({
  n,
  content,
  state,
}: {
  n: number;
  content: ReviewContent;
  state?: ReactNode;
}) {
  const [tone, color] = TAG[content.tag || ""] || ["grey", "#64748B"];
  const sure = content.confidence || 0;
  return (
    <div className="dq-signal" style={{ animationDelay: `${n * 60}ms` }}>
      <span className="n">{n}</span>
      <div style={{ minWidth: 0 }}>
        <div className="meta">
          <Chip tone={tone}>{content.tag}</Chip>
          <span>{content.source}</span>
          {state}
        </div>
        <div className="head">{rich(content.headline)}</div>
        <div className="detail">{rich(content.detail)}</div>
      </div>
      <div>
        <div className="spark">
          <Sparkline values={content.spark || []} color={color} />
        </div>
        <div className="cap">{content.spark_note}</div>
      </div>
      <div>
        <p className="dq-lbl" style={{ fontSize: 11 }}>
          Impact in
        </p>
        <div className="big">{content.impact}</div>
      </div>
      <div>
        <p className="dq-lbl" style={{ fontSize: 11 }}>
          Confidence
        </p>
        <div
          className="dq-dots"
          style={{ marginTop: 6 }}
          role="img"
          aria-label={`${sure} of 3`}
        >
          {[1, 2, 3].map((i) => (
            <i key={i} className={i <= sure ? "on" : undefined} />
          ))}
        </div>
      </div>
    </div>
  );
}
