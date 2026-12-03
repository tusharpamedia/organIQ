export type Measures = {
  clicks: number | null;
  impressions: number | null;
  ctr: number | null;
  position: number | null;
};
export type Entity = Measures & {
  name: string;
  delta: number | null;
  rank_change: number | null;
  gain: number | null;
  score: number;
  intent: string | null;
  peer_ctr: number | null;
};
export type Action = {
  title: string;
  evidence: string;
  action: string;
  category?: string;
  effort?: string;
  confidence?: string;
  impact?: number | null;
  priority?: string;
  keyword?: string;
  page?: string;
};
export type Market = {
  captured: string | null;
  period: string | null;
  status?: string;
  category?: string;
  regions: {
    name: string;
    entities: {
      name: string;
      share_pct: number | null;
      tagged_volume: number | null;
      keyword_used?: string;
    }[];
  }[];
  matches: ({ keyword: string; demand: number } & Measures)[];
};
export type Report = {
  markers?: { id: number; day: string; title: string }[];
  comparison_windows?: string[][];
  kpis?: string[];
  insight_signature?: string | null;
  start: string;
  end: string;
  days: number;
  coverage: number;
  baseline_coverage: number;
  comparable: boolean;
  prior_start: string;
  prior_end: string;
  detail: boolean;
  truncated: boolean;
  metrics: Measures;
  changes: Measures;
  trend: (Measures & { date: string })[];
  method: string;
  actions?: Action[];
  action_count?: number;
  alert_count?: number;
  estimated_clicks?: number | null;
  top_pages?: Entity[];
  declining_pages?: Entity[];
  market?: Market;
  count?: number;
  rows?: (Entity | Action)[];
  ctr_gain?: number | null;
  rank_gain?: number | null;
  rank_eligible?: number;
  weekly_projection?: number | null;
};
export type Site = {
  role: "admin" | "analyst" | "viewer";
  id: number;
  site: string;
  client: string;
  brand: string;
  category: string;
  types: string[];
};
export type Status = {
  latest: Record<string, string>;
  gsc: string | null;
  sos: string | null;
  generation: number;
  job: { status: string; message: string; touched: string } | null;
};
export type Session = {
  properties?: Site[];
  initial?: { site: number; generation: number; report: Report };
  platform_admin?: boolean;
  username: string | null;
  csrf: string;
};
export type Filters = Record<string, string>;
export const modules: Record<string, [string, string]> = {
  sections: ["Sections", "Compare saved URL segments and frozen cohorts."],
  initiatives: [
    "Initiatives and annotations",
    "Track launches, changes and their observed outcomes.",
  ],
  monitor: [
    "Monitoring and brief",
    "Review daily priorities, manage rules and investigate alerts.",
  ],
  investigations: [
    "Ask organIQ",
    "Investigate performance with scoped evidence and reusable playbooks.",
  ],
  brain: [
    "Website Brain",
    "Review findings and preserve decisions and outcomes for this property.",
  ],
  settings: [
    "Workspace settings",
    "Inspect data quality, ingestion history and workspace access.",
  ],
  views: [
    "Saved views",
    "Save and share filtered reports with your workspace.",
  ],
  overview: [
    "Executive overview",
    "Organic performance and the actions that deserve attention.",
  ],
  keywords: [
    "Keyword intelligence",
    "Find searches where stronger visibility can earn more clicks.",
  ],
  pages: ["Content & pages", "Identify pages to refresh, protect or grow."],
  market: [
    "Market demand",
    "Compare brand demand across India with your observed search visibility.",
  ],
  opportunities: [
    "Opportunity centre",
    "Prioritise actions using search evidence, effort and estimated impact.",
  ],
  forecast: [
    "Traffic forecasting",
    "Explore how a change in click-through rate or position could affect traffic.",
  ],
  alerts: [
    "Insights & alerts",
    "Investigate changes in traffic, visibility and click-through rate.",
  ],
};
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch("/api/" + path, {
    ...init,
    cache: "no-store",
    credentials: "same-origin",
  });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(
      data.detail ||
        data.message ||
        Object.values(data).flat().join(" ") ||
        "The analytics service is unavailable.",
    );
  return data;
}
export const num = (n: number | null | undefined, d = 0) =>
  n == null ? "—" : n.toLocaleString(undefined, { maximumFractionDigits: d });
export const stamp = (s: string | null | undefined) =>
  s
    ? new Date(s).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "Awaiting first sync";
