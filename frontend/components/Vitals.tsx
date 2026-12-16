"use client";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Site } from "../lib/data";
import {
  Card,
  Chip,
  Empty,
  Lbl,
  NotConnected,
  Page,
  Row,
  Skeleton,
  Sparkline,
  Stat,
  path,
  span,
  whole,
  type Tone,
} from "./ui";

export type VitalKey = "lcp" | "inp" | "cls";
export type Device = "phone" | "desktop";
export type Vital = {
  /** 75th percentile: milliseconds for LCP and INP, a unitless score for CLS. */
  p75: number;
  rating: "good" | "needs" | "poor";
  /** Share of page loads inside Google's "good" bound, 0 to 1. */
  good: number | null;
};
export type VitalSummary = {
  metrics: Partial<Record<VitalKey, Vital>>;
  passes: boolean | null;
  start: string | null;
  end: string | null;
  history?:
    | ({ weeks: (string | null)[] } & Record<VitalKey, (number | null)[]>)
    | null;
};
export type VitalPage = { url: string; clicks: number } & Record<
  Device,
  VitalSummary | null
>;
export type VitalSection = { id: number; name: string; pages: VitalPage[] };
export type VitalsReport = {
  connected: boolean;
  detail?: string;
  origin?: string;
  start?: string | null;
  end?: string | null;
  devices?: Record<Device, VitalSummary | null>;
  sections?: VitalSection[];
};

/** Field data changes once a day, so one read serves every screen. */
export function useVitals(site: number) {
  return useQuery({
    queryKey: ["vitals", site],
    staleTime: 30 * 60 * 1000,
    queryFn: () => api<VitalsReport>(`properties/${site}/vitals/`),
  });
}

export const VITALS: [VitalKey, string, string, string, string][] = [
  ["lcp", "LCP", "Largest Contentful Paint", "≤ 2.5 s", "How long the main content takes to show."],
  ["inp", "INP", "Interaction to Next Paint", "≤ 200 ms", "How quickly the page responds to a tap or click."],
  ["cls", "CLS", "Cumulative Layout Shift", "≤ 0.1", "How much the layout jumps while loading."],
];
const RATING: Record<Vital["rating"], [string, Tone, string]> = {
  good: ["Good", "green", ""],
  needs: ["Needs improvement", "amber", "dq-down"],
  poor: ["Poor", "red", "dq-crit"],
};

export function vitalText(key: VitalKey, value: number | null | undefined) {
  if (value == null) return "—";
  if (key === "lcp") return (value / 1000).toFixed(1) + " s";
  if (key === "inp") return Math.round(value) + " ms";
  return value.toFixed(2);
}
/** Only values outside the "good" bound are coloured. */
export const vitalClass = (vital?: Vital) =>
  vital ? RATING[vital.rating][2] : "dq-flat";
export const ratingLabel = (vital: Vital) => RATING[vital.rating][0];
/** The most-clicked page of a section that Chrome has data for. */
export function measuredPage(section: VitalSection | undefined, device: Device) {
  return section?.pages.find((page) => page[device]);
}

export function VitalCell({ k, data }: { k: VitalKey; data?: VitalSummary | null }) {
  const vital = data?.metrics[k];
  return (
    <span className={"dq-num " + vitalClass(vital)}>
      {vitalText(k, vital?.p75)}
    </span>
  );
}

function Verdict({ data }: { data: VitalSummary | null }) {
  if (!data)
    return (
      <Chip tone="grey" title="Chrome has too few visits to this page to report it.">
        No data
      </Chip>
    );
  if (data.passes == null) return <Chip tone="grey">Not assessed</Chip>;
  return data.passes ? <Chip tone="green">Passes</Chip> : <Chip tone="red">Does not pass</Chip>;
}

const cols =
  "minmax(0,2.4fr) minmax(0,.8fr) minmax(0,.7fr) minmax(0,.7fr) minmax(0,.7fr) minmax(0,1fr)";
const DEVICE_NAME: Record<Device, string> = { phone: "Mobile", desktop: "Desktop" };

export function Vitals({
  site,
  tools,
  notices,
}: {
  site: Site;
  tools: ReactNode;
  notices?: ReactNode;
}) {
  const vitals = useVitals(site.id);
  const [device, setDevice] = useState<Device>("phone");
  const report = vitals.data;
  const connected = Boolean(report?.connected);
  const data = report?.devices?.[device] ?? null;
  const failing = VITALS.filter(([key]) => {
    const vital = data?.metrics[key];
    return vital && vital.rating !== "good";
  }).map(([, short]) => short);
  return (
    <Page
      title="Core Web Vitals"
      sub="How fast and stable the site feels to real Chrome users, from the Chrome UX Report. Each figure is the 75th percentile over 28 days: three in four page loads were at least this good."
      actions={
        <>
          <div className="dq-chips">
            {(Object.keys(DEVICE_NAME) as Device[]).map((d) => (
              <Chip
                key={d}
                tone={d === device ? "dark" : "outline"}
                pressed={d === device}
                onClick={() => setDevice(d)}
              >
                {DEVICE_NAME[d]}
              </Chip>
            ))}
          </div>
          {tools}
        </>
      }
      notices={notices}
    >
      <section
        aria-label="Core Web Vitals"
        className="dq-grid"
        style={{ gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))" }}
      >
        <Stat
          label={`${DEVICE_NAME[device]} · whole site`}
          value={
            vitals.isLoading
              ? "…"
              : !data || data.passes == null
                ? "—"
                : data.passes
                  ? "Passes"
                  : <span className="dq-crit">Does not pass</span>
          }
          note={
            data?.start && data.end
              ? `${span(data.start, data.end)}${failing.length ? ` · held back by ${failing.join(", ")}` : ""}`
              : connected && !vitals.isLoading
                ? `Chrome has too few ${DEVICE_NAME[device].toLowerCase()} visits to report.`
                : "Passing needs all three figures to be good."
          }
        />
        {VITALS.map(([key, short, name, good, what]) => {
          const vital = data?.metrics[key];
          const past = (data?.history?.[key] || []).filter((v): v is number => v != null);
          return (
            <Card key={key} lift>
              <Lbl>
                {short} · {name}
              </Lbl>
              <div className={"dq-kpi-value small " + (vital ? vitalClass(vital) : "")}>
                {vitals.isLoading ? "…" : vitalText(key, vital?.p75)}
              </div>
              {vital && (
                <div className="dq-kpi-delta">
                  <Chip tone={RATING[vital.rating][1]}>{ratingLabel(vital)}</Chip>
                </div>
              )}
              <div className="dq-kpi-note">
                {vital?.good != null
                  ? `${Math.round(vital.good * 100)}% of page loads are good (${good})`
                  : `Google’s “good” threshold: ${good}`}
              </div>
              {past.length > 1 ? (
                <>
                  <div style={{ marginTop: 10 }}>
                    <Sparkline
                      values={data!.history![key]}
                      color={vital?.rating === "poor" ? "#991B1B" : vital?.rating === "needs" ? "#B45309" : "#2563EB"}
                    />
                  </div>
                  <div className="dq-kpi-note">
                    {past.length} weeks: {vitalText(key, past[0])} → {vitalText(key, past[past.length - 1])}
                  </div>
                </>
              ) : (
                <div className="dq-kpi-note">{what}</div>
              )}
            </Card>
          );
        })}
      </section>

      <Card label="By section">
        <div className="dq-between">
          <h2>Top pages by section</h2>
          {connected && (
            <span className="dq-note">
              Source: Chrome UX Report · {DEVICE_NAME[device].toLowerCase()} · updated daily
            </span>
          )}
        </div>
        {vitals.isLoading ? (
          <div style={{ marginTop: 14 }}>
            <Skeleton rows={5} />
          </div>
        ) : !connected ? (
          <div style={{ marginTop: 12 }}>
            <NotConnected source="Chrome UX Report">
              {vitals.error?.message || report?.detail || "Chrome UX Report is unavailable."}
            </NotConnected>
          </div>
        ) : report!.sections?.length ? (
          <>
            <div className="dq-rows" style={{ marginTop: 6 }}>
              <div style={{ minWidth: 760 }}>
                <Row head cols={cols}>
                  <span>Page</span>
                  <span>Clicks · 7 days</span>
                  <span>LCP</span>
                  <span>INP</span>
                  <span>CLS</span>
                  <span>Result</span>
                </Row>
                {report!.sections!.map((section) => {
                  const measured = section.pages.filter((p) => p[device]);
                  const passing = measured.filter((p) => p[device]!.passes).length;
                  return (
                    <div key={section.id}>
                      <Row cols={cols}>
                        <b style={{ gridColumn: "1 / span 5" }}>{section.name}</b>
                        <span className="dq-note">
                          {measured.length
                            ? `${passing} of ${measured.length} pass`
                            : section.pages.length
                              ? "No data"
                              : "No clicks"}
                        </span>
                      </Row>
                      {section.pages.map((page) => (
                        <Row key={page.url} cols={cols}>
                          <span className="dq-url" style={{ overflowWrap: "anywhere" }}>
                            {path(page.url)}
                          </span>
                          <span className="dq-num">{whole(page.clicks)}</span>
                          <VitalCell k="lcp" data={page[device]} />
                          <VitalCell k="inp" data={page[device]} />
                          <VitalCell k="cls" data={page[device]} />
                          <span>
                            <Verdict data={page[device]} />
                          </span>
                        </Row>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
            <p className="dq-foot" style={{ margin: "10px 0 0" }}>
              The Chrome UX Report covers a whole site or a single page, never a
              folder, so each section is shown through its most-clicked pages in
              the latest week of Search Console data. “No data” means Chrome saw
              too few visits to that page to report it.
            </p>
          </>
        ) : (
          <Empty>No site section is saved yet, so only the whole-site figures are shown.</Empty>
        )}
      </Card>
    </Page>
  );
}
