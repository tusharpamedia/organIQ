"use client";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

/* Formatting */
const MINUS = "−";
export const sign = (n: number) => (n < 0 ? MINUS : n > 0 ? "+" : "");
export function compact(n: number | null | undefined) {
  if (n == null) return "—";
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(2).replace(/\.?0+$/, "") + "M";
  if (a >= 1e4) return (n / 1e3).toFixed(1) + "K";
  return Math.round(n).toLocaleString();
}
export function whole(n: number | null | undefined) {
  return n == null ? "—" : Math.round(n).toLocaleString();
}
export function signed(n: number | null | undefined, digits = 0) {
  if (n == null) return "—";
  const value = Math.abs(n).toLocaleString(undefined, {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
  return sign(n) + value;
}
/** Percent change from a base value, as "+4.2%". */
export function pct(change: number | null | undefined, base?: number | null) {
  if (change == null || base == null || !base) return null;
  const value = (100 * change) / base;
  return sign(value) + Math.abs(value).toFixed(1) + "%";
}
export function share(value: number | null | undefined, digits = 1) {
  return value == null ? "—" : value.toFixed(digits) + "%";
}
export const tone = (n: number | null | undefined, lowerIsBetter = false) =>
  !n ? "dq-flat" : n > 0 !== lowerIsBetter ? "dq-up" : "dq-down";
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export function day(value: string | null | undefined, year = false) {
  if (!value) return "—";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${year ? " " + y : ""}`;
}
export function span(start: string, end: string) {
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  return `${sameMonth ? Number(start.slice(8, 10)) : day(start)} – ${day(end, true)}`;
}
export function path(url: string) {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname + u.search) || "/";
  } catch {
    return url;
  }
}
/** A page's last path segment as words, without its trailing id. */
export function slug(url: string) {
  const last = path(url).split("?")[0].split("/").filter(Boolean).pop() || "/";
  const words = last.replace(/-\d+$/, "").replace(/[-_]+/g, " ");
  return words.length > 64 ? words.slice(0, 62) + "…" : words;
}
export function daysBetween(a: string, b: string) {
  return Math.round(
    (Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 864e5,
  );
}

/* Motion */
function reduced() {
  return (
    typeof matchMedia !== "undefined" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
/** Reveals `.dq-reveal` children as they scroll into view, staggered. */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || reduced() || !("IntersectionObserver" in window)) return;
    document.documentElement.classList.add("dq-motion");
    const seen = new IntersectionObserver(
      (entries) => {
        let order = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          el.style.setProperty("--dq-delay", Math.min(order++, 8) * 60 + "ms");
          el.classList.add("is-in");
          seen.unobserve(el);
        }
      },
      { rootMargin: "0px 0px -6% 0px" },
    );
    const watch = () =>
      root
        .querySelectorAll<HTMLElement>(".dq-reveal:not(.is-in)")
        .forEach((el) => seen.observe(el));
    watch();
    const added = new MutationObserver(watch);
    added.observe(root, { childList: true, subtree: true });
    return () => {
      seen.disconnect();
      added.disconnect();
    };
  }, []);
  return ref;
}
/** Counts up to a number when it first appears or changes. */
export function CountUp({
  value,
  format,
}: {
  value: number | null | undefined;
  format: (n: number) => string;
}) {
  const [shown, setShown] = useState<number | null>(value ?? null);
  const from = useRef(0);
  useEffect(() => {
    if (value == null) return setShown(null);
    if (reduced()) return setShown(value);
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 900);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(origin + (value - origin) * eased);
      if (t < 1) frame = requestAnimationFrame(step);
      else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown == null ? "—" : format(shown)}</>;
}

/* Layout */
export function Page({
  title,
  sub,
  actions,
  notices,
  children,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  /** Filters and status messages, shown between the heading and the page. */
  notices?: ReactNode;
  children: ReactNode;
}) {
  const ref = useReveal<HTMLDivElement>();
  return (
    <div className="dq-page" ref={ref}>
      <div className="dq-head">
        <div>
          <h1>{title}</h1>
          {sub && <p>{sub}</p>}
        </div>
        {actions && <div className="dq-head-actions">{actions}</div>}
      </div>
      {notices}
      {children}
    </div>
  );
}
export function Card({
  children,
  className = "",
  lift,
  style,
  label,
  id,
}: {
  children: ReactNode;
  className?: string;
  lift?: boolean;
  style?: CSSProperties;
  label?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      aria-label={label}
      style={style}
      className={`dq-card dq-reveal ${lift ? "lift " : ""}${className}`}
    >
      {children}
    </section>
  );
}
export type Tone =
  | "amber"
  | "red"
  | "blue"
  | "grey"
  | "purple"
  | "green"
  | "orange"
  | "dark"
  | "indigo"
  | "outline";
export function Chip({
  tone = "grey",
  children,
  onClick,
  pressed,
  pad,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  onClick?: () => void;
  pressed?: boolean;
  pad?: boolean;
  title?: string;
}) {
  const cls = `dq-chip ${tone}${pad ? " pad" : ""}`;
  return onClick ? (
    <button
      type="button"
      className={cls}
      onClick={onClick}
      aria-pressed={pressed}
      title={title}
    >
      {children}
    </button>
  ) : (
    <span className={cls} title={title}>
      {children}
    </span>
  );
}
export const Lbl = ({ children }: { children: ReactNode }) => (
  <p className="dq-lbl">{children}</p>
);
export function Kpi({
  label,
  value,
  format = compact,
  delta,
  deltaClass = "dq-flat",
  note,
  foot,
  small,
  loading,
  onClick,
}: {
  label: ReactNode;
  value: number | null | undefined;
  format?: (n: number) => string;
  delta?: ReactNode;
  deltaClass?: string;
  note?: ReactNode;
  /** A second reading under a hairline, such as CTR under clicks. */
  foot?: ReactNode;
  small?: boolean;
  loading?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <Lbl>{label}</Lbl>
      <div className={"dq-kpi-value" + (small ? " small" : "")}>
        {loading ? "…" : <CountUp value={value} format={format} />}
      </div>
      {delta && <div className={"dq-kpi-delta " + deltaClass}>{delta}</div>}
      {note && <div className="dq-kpi-note">{note}</div>}
      {foot && <div className="dq-kpi-foot">{foot}</div>}
    </>
  );
  return onClick ? (
    <button type="button" className="dq-card dq-reveal lift dq-kpi-link" onClick={onClick}>
      {body}
    </button>
  ) : (
    <Card lift>{body}</Card>
  );
}
/** A text headline in a summary card, for values that are not plain numbers. */
export function Stat({
  label,
  value,
  note,
  noteClass = "",
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  noteClass?: string;
}) {
  return (
    <Card lift>
      <Lbl>{label}</Lbl>
      <div className="dq-kpi-value small">{value}</div>
      {note && <div className={"dq-kpi-note " + noteClass}>{note}</div>}
    </Card>
  );
}
export function Row({
  cols,
  head,
  children,
  onClick,
}: {
  cols: string;
  head?: boolean;
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <div
      className={"dq-row" + (head ? " head" : "")}
      style={{ gridTemplateColumns: cols, cursor: onClick ? "pointer" : undefined }}
      onClick={onClick}
    >
      {children}
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="dq-empty">{children}</div>;
}
/** A design panel whose source is not connected: layout stays, numbers do not. */
export function NotConnected({
  source,
  children,
}: {
  source: string;
  children?: ReactNode;
}) {
  return (
    <div className="dq-box dashed">
      <Chip tone="grey">Not connected</Chip>{" "}
      <b style={{ color: "#374151" }}>{source}</b>
      {children && <div style={{ marginTop: 6 }}>{children}</div>}
    </div>
  );
}
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy="true" style={{ display: "grid", gap: 10 }}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ height: 18, width: `${92 - i * 12}%` }} />
      ))}
    </div>
  );
}

/* Charts */
export const SERIES = ["#2563EB", "#0F766E", "#C2410C", "#7C3AED", "#64748B"];
export const SPLIT = { demand: "#94A3B8", rankings: "#2563EB", ctr: "#F59E0B" };
export function SplitBar({
  parts,
  tall,
  title,
}: {
  parts: { value: number; color: string; label?: string }[];
  tall?: boolean;
  title?: string;
}) {
  const total = parts.reduce((sum, p) => sum + Math.abs(p.value), 0);
  if (!total) return <span className="dq-note">—</span>;
  return (
    <span className={"dq-split" + (tall ? " tall" : "")} title={title} role="img" aria-label={title}>
      {parts.map((p, i) => (
        <span
          key={i}
          style={{ width: (100 * Math.abs(p.value)) / total + "%", background: p.color }}
        />
      ))}
    </span>
  );
}
export function Legend({
  items,
  line,
}: {
  items: [string, string][];
  line?: boolean;
}) {
  return (
    <div className={"dq-legend" + (line ? " line" : "")}>
      {items.map(([color, label]) => (
        <span key={label}>
          <i style={{ background: color }} />
          {label}
        </span>
      ))}
    </div>
  );
}
export function Sparkline({
  values,
  color = "#2563EB",
}: {
  values: (number | null)[];
  color?: string;
}) {
  const known = values.filter((v): v is number => v != null);
  if (known.length < 2) return <span className="dq-note">—</span>;
  const min = Math.min(...known),
    max = Math.max(...known);
  const points = values
    .map((v, i) =>
      v == null
        ? null
        : `${((100 * i) / (values.length - 1)).toFixed(1)},${(
            24 -
            (20 * (v - min)) / (max - min || 1)
          ).toFixed(1)}`,
    )
    .filter(Boolean)
    .join(" ");
  return (
    <svg className="dq-spark" viewBox="0 -2 100 30" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} stroke={color} pathLength={1} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
export type Series = {
  name: string;
  color: string;
  values: (number | null)[];
  /** Drawn faint and dotted: an earlier period laid under the current one. */
  faded?: boolean;
};
export type Marker = { index: number; label: string; color: string };
/** Line chart drawn on the design's 900 × 200 canvas, with a hover readout. */
export function LineChart({
  series,
  labels,
  markers = [],
  format = whole,
  label,
  height = 200,
}: {
  series: Series[];
  labels: string[];
  markers?: Marker[];
  format?: (n: number) => string;
  label: string;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const count = labels.length;
  const all = series.flatMap((s) => s.values).filter((v): v is number => v != null);
  if (count < 2 || !all.length) return <Empty>No complete days to chart yet.</Empty>;
  const top = Math.max(...all) * 1.08 || 1;
  const L = 40,
    R = 890,
    T = 20,
    B = height - 30;
  const x = (i: number) => L + ((R - L) * i) / (count - 1);
  const y = (v: number) => B - ((B - T) * v) / top;
  const line = (values: (number | null)[]) => {
    let d = "",
      pen = false;
    values.forEach((v, i) => {
      if (v == null) return (pen = false);
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const ticks = [0, Math.floor((count - 1) / 2), count - 1];
  return (
    <div
      className="dq-chart"
      ref={box}
      onMouseLeave={() => setHover(null)}
      onMouseMove={(e) => {
        const rect = box.current!.getBoundingClientRect();
        const at = ((e.clientX - rect.left) / rect.width) * 900;
        setHover(Math.max(0, Math.min(count - 1, Math.round(((at - L) / (R - L)) * (count - 1)))));
      }}
    >
      <svg viewBox={`0 0 900 ${height}`} role="img" aria-label={label}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={R} y1={B - (B - T) * f} y2={B - (B - T) * f} stroke={f ? "#F0F1F3" : "#E5E7EB"} />
            <text x={L - 6} y={B - (B - T) * f + 4} textAnchor="end" fontSize="11" fill="#6B7280">
              {compact(top * f)}
            </text>
          </g>
        ))}
        {markers.map((m, i) => (
          <g key={i} className="marker">
            <line x1={x(m.index)} x2={x(m.index)} y1={T} y2={B} stroke={m.color} strokeDasharray="4 4" />
            <text
              x={x(m.index) + (m.index > count * 0.3 ? -6 : 6)}
              y={T + 10 + (i % 4) * 15}
              textAnchor={m.index > count * 0.3 ? "end" : "start"}
              fontSize="12"
              fill={m.color}
            >
              {m.label}
            </text>
          </g>
        ))}
        {series.map((s) =>
          s.faded ? (
            <path
              key={s.name}
              d={line(s.values)}
              stroke={s.color}
              fill="none"
              strokeOpacity={0.4}
              strokeWidth={1.75}
              strokeDasharray="2 3"
            />
          ) : (
            <path key={s.name} className="line" d={line(s.values)} stroke={s.color} pathLength={1} />
          ),
        )}
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={B} stroke="#9CA3AF" />
            {series.map((s) =>
              s.faded || s.values[hover] == null ? null : (
                <circle key={s.name} cx={x(hover)} cy={y(s.values[hover]!)} r="4" fill="#fff" stroke={s.color} strokeWidth="2" />
              ),
            )}
          </g>
        )}
        {ticks.map((i, n) => (
          <text key={i} x={x(i)} y={height - 8} fontSize="12" fill="#4B5563" textAnchor={n === 0 ? "start" : n === 2 ? "end" : "middle"}>
            {labels[i]}
          </text>
        ))}
      </svg>
      {hover != null && (
        <div
          className="dq-tip"
          style={
            hover > count / 2
              ? { right: `${100 - (x(hover) / 900) * 100 + 1.5}%` }
              : { left: `${(x(hover) / 900) * 100 + 1.5}%` }
          }
        >
          <b>{labels[hover]}</b>
          {series.map((s) => (
            <div key={s.name} style={s.faded ? { opacity: 0.65 } : undefined}>
              <i style={{ background: s.color }} />
              {s.name}: {s.values[hover] == null ? "—" : format(s.values[hover]!)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
/** Trailing mean over `size` points; null until the window is complete. */
export function rolling(values: (number | null)[], size = 7) {
  return values.map((_, i) => {
    if (i < size - 1) return null;
    const window = values.slice(i - size + 1, i + 1);
    return window.some((v) => v == null)
      ? null
      : (window as number[]).reduce((a, b) => a + b, 0) / size;
  });
}
export function Pager({
  offset,
  count,
  size = 25,
  go,
}: {
  offset: number;
  count: number;
  size?: number;
  go: (offset: number) => void;
}) {
  if (count <= size) return null;
  return (
    <div className="dq-between" style={{ alignItems: "center", marginTop: 14 }}>
      <span className="dq-note">
        {whole(offset + 1)}–{whole(Math.min(count, offset + size))} of {whole(count)}
      </span>
      <span style={{ display: "flex", gap: 8 }}>
        <button className="dq-btn small" disabled={!offset} onClick={() => go(Math.max(0, offset - size))}>
          Previous
        </button>
        <button className="dq-btn small" disabled={offset + size >= count} onClick={() => go(offset + size)}>
          Next
        </button>
      </span>
    </div>
  );
}
/** Weekly bars over a weekly line, on the design's 920 × 300 canvas. */
export function BarsOverLine({
  bars,
  line,
  labels,
  barTitle,
  lineTitle,
  label,
}: {
  bars: (number | null)[];
  line: (number | null)[];
  labels: string[];
  barTitle: string;
  lineTitle: string;
  label: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const count = labels.length;
  if (count < 2) return <Empty>Not enough stored weeks to chart.</Empty>;
  const L = 60,
    R = 910;
  const step = (R - L) / count;
  const x = (i: number) => L + step * (i + 0.5);
  const barTop = Math.max(...bars.map((v) => v || 0)) * 1.1 || 1;
  const lineTop = Math.max(...line.map((v) => v || 0)) * 1.1 || 1;
  const by = (v: number) => 120 - (90 * v) / barTop;
  const ly = (v: number) => 250 - (90 * v) / lineTop;
  const points = line
    .map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${ly(v).toFixed(1)}`))
    .filter(Boolean)
    .join(" ");
  const width = Math.min(34, step * 0.62);
  return (
    <div className="dq-chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox="0 0 920 280" role="img" aria-label={label}>
        <text x="0" y="20" fontSize="12" fontWeight="600" fill="#374151">
          {barTitle}
        </text>
        {[0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={R} y1={120 - 82 * f} y2={120 - 82 * f} stroke="#F0F1F3" />
            <text x={L - 8} y={124 - 82 * f} fontSize="11" fill="#6B7280" textAnchor="end">
              {compact((barTop / 1.1) * f)}
            </text>
          </g>
        ))}
        {bars.map((v, i) =>
          v == null ? null : (
            <rect
              key={i}
              x={x(i) - width / 2}
              y={by(v)}
              width={width}
              height={120 - by(v)}
              rx="2"
              fill={hover === i ? "#94A3B8" : "#CBD5E1"}
              style={{
                transformBox: "fill-box",
                transformOrigin: "bottom",
                animation: `dq-rise .6s var(--dq-ease) ${i * 35}ms both`,
              }}
            />
          ),
        )}
        <line x1={L} x2={R} y1="120" y2="120" stroke="#E5E7EB" />
        <text x="0" y="150" fontSize="12" fontWeight="600" fill="#374151">
          {lineTitle}
        </text>
        {[0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={R} y1={250 - 82 * f} y2={250 - 82 * f} stroke="#F0F1F3" />
            <text x={L - 8} y={254 - 82 * f} fontSize="11" fill="#6B7280" textAnchor="end">
              {compact((lineTop / 1.1) * f)}
            </text>
          </g>
        ))}
        <polyline className="line" points={points} stroke="#2563EB" pathLength={1} />
        <line x1={L} x2={R} y1="250" y2="250" stroke="#E5E7EB" />
        {hover != null && line[hover] != null && (
          <circle cx={x(hover)} cy={ly(line[hover]!)} r="4" fill="#fff" stroke="#2563EB" strokeWidth="2" />
        )}
        {labels.map((text, i) =>
          i % Math.ceil(count / 7) === 0 || i === count - 1 ? (
            <text key={i} x={x(i)} y="270" fontSize="11" fill="#4B5563" textAnchor="middle">
              {text}
            </text>
          ) : null,
        )}
        {labels.map((_, i) => (
          <rect key={i} x={L + step * i} y="24" width={step} height="230" fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {hover != null && (
        <div
          className="dq-tip"
          style={
            hover > count / 2
              ? { right: `${100 - (x(hover) / 920) * 100 + 2}%` }
              : { left: `${(x(hover) / 920) * 100 + 2}%` }
          }
        >
          <b>Week to {labels[hover]}</b>
          <div>Clicks: {whole(bars[hover])}</div>
          <div>Impressions: {whole(line[hover])}</div>
        </div>
      )}
    </div>
  );
}

/* Forms */
export type Values = Record<string, string>;
/** A design-styled form: reads its named fields, shows the error, resets on success. */
export function DataForm({
  submit,
  button,
  tone = "primary",
  cancel,
  disabled,
  children,
  stacked,
}: {
  submit: (values: Values) => Promise<unknown>;
  button: string;
  tone?: "primary" | "dark" | "indigo";
  cancel?: () => void;
  disabled?: boolean;
  children: ReactNode;
  stacked?: boolean;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="dq-form"
      style={stacked ? { gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" } : undefined}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        setError("");
        setBusy(true);
        try {
          await submit(
            Object.fromEntries(
              [...new FormData(form)]
                .map(([k, v]) => [k, String(v).trim()])
                .filter(([, v]) => v),
            ),
          );
          form.reset();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
      <div className="full" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button className={`dq-btn small ${tone}`} disabled={disabled || busy}>
          {busy ? "Saving…" : button}
        </button>
        {cancel && (
          <button type="button" className="dq-btn small" onClick={cancel}>
            Cancel
          </button>
        )}
        {error && (
          <span role="alert" className="dq-crit" style={{ fontSize: 13 }}>
            {error}
          </span>
        )}
      </div>
    </form>
  );
}
export function addDays(value: string, days: number) {
  return new Date(Date.parse(value.slice(0, 10)) + days * 864e5).toISOString().slice(0, 10);
}
