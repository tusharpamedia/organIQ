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
export type Facts = Measures & {
  peer_ctr: number | null;
  delta: number | null;
  prev_position: number | null;
  prev_ctr: number | null;
  prev_impressions: number | null;
};
export type Action = {
  play?: string;
  facts?: Facts | null;
  score?: number;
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
export type Driver = {
  id: number;
  name: string;
  clicks: number;
  change: number | null;
  base: number | null;
  falls: number;
  status: string;
  split: { demand: number; rankings: number; ctr: number; matched: number } | null;
};
export type Loss = {
  name: string;
  section: string;
  query: string;
  delta: number;
  clicks: number;
  kind: string;
  cause: string;
  check: string;
};
export type Gain = {
  name: string;
  section: string;
  delta: number;
  clicks: number;
  kind: string;
  cause: string;
};
export type Phrase = {
  label: string;
  clicks: (number | null)[];
  impressions: (number | null)[];
  position: (number | null)[];
  queries: number;
  urls_per_query: number | null;
};
export type KeywordSummary = {
  queries: number;
  previous_queries: number | null;
  page_one: number | null;
  previous_page_one: number | null;
  brand_share: number | null;
  windows: string[][];
  site: { clicks: number | null; impressions: number | null }[];
  phrases: Phrase[];
  gaps: { name: string; impressions: number; position: number; clicks: number }[];
  rising: { name: string; impressions: number; change: number; position: number }[];
  falling: { name: string; impressions: number; change: number; position: number }[];
  devices: ({ device: string } & Measures)[];
};
export type OpportunitySummary = {
  total: number;
  plays: Record<string, number>;
  sized: number;
  impact: number;
  quick: number;
  quick_impact: number;
  high: number;
};
export type Market = {
  captured: string | null;
  previous_captured?: string | null;
  seed?: string | null;
  changes?: { title: string; evidence: string; action: string }[];
  period: string | null;
  status?: string;
  category?: string;
  regions: {
    name: string;
    total?: number | null;
    entities: {
      name: string;
      share_pct: number | null;
      tagged_volume: number | null;
      keyword_used?: string;
      is_brand?: boolean;
      previous_share?: number | null;
      previous_volume?: number | null;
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
  preliminary_days?: string[];
  metrics: Measures;
  changes: Measures;
  trend: (Measures & { date: string; preliminary?: boolean })[];
  method: string;
  actions?: Action[];
  action_count?: number;
  alert_count?: number;
  baselines?: {
    comparison: string;
    label: string;
    comparable: boolean;
    windows: string[][];
    changes: Measures;
  }[];
  section_trends?: {
    id: number;
    name: string;
    points: { date: string; clicks: number | null }[];
  }[];
  trend_markers?: { id: number; day: string; title: string; kind?: string }[];
  drivers?: Driver[];
  losses?: Loss[];
  gains?: Gain[];
  summary?: KeywordSummary | OpportunitySummary;
  ctr_curve?: (number | null)[];
  outliers?: {
    name: string;
    position: number;
    ctr: number;
    expected: number;
    impressions: number;
  }[];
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
  open_alerts?: number;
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
/** Shows Ask organIQ in the sidebar and its shortcuts on other screens. */
export const askOrganiq = true;
export const modules: Record<string, [string, string]> = {
  sections: [
    "Site sections",
    "Compare saved URL groups, such as search listings, job pages, and guides.",
  ],
  initiatives: [
    "Recommendations",
    "Log launches, sitemap submissions, and what happened after they went live.",
  ],
  monitor: [
    "Alerts",
    "Rules that compare a day with the four previous matching weekdays.",
  ],
  investigations: [
    "Ask organIQ",
    "Ask about the dates and section you selected. Numbers come from stored Search Console evidence.",
  ],
  review: [
    "Review queue",
    "Approve organIQ's daily text before the client sees it.",
  ],
  brain: [
    "organIQ Brain",
    "Decisions, causes, and outcomes this workspace can reuse.",
  ],
  settings: [
    "Settings & data health",
    "Latest imported day, missing dates, members, and roles.",
  ],
  views: ["Saved views", "Reopen a filter setup you use often."],
  overview: [
    "Today",
    "What changed in the selected dates, and which checks still need a source we do not have.",
  ],
  keywords: [
    "Keywords",
    "Queries Foundit captured in Search Console. Google Ads search volume is not connected.",
  ],
  pages: ["Pages", "Landing pages to refresh, protect, or investigate."],
  market: [
    "Competitors",
    "Share of Search for the configured brands. Semrush and Similarweb are not connected.",
  ],
  opportunities: [
    "Opportunities",
    "Actions ranked from Search Console evidence, effort, and estimated clicks.",
  ],
  forecast: [
    "Traffic forecasting",
    "One change at a time, using impressions already observed.",
  ],
  alerts: [
    "Insights",
    "Click, ranking, and click-through changes in the selected comparison.",
  ],
  health: [
    "Crawl & indexing",
    "Sitemaps Google has read for this property. Server logs are not connected.",
  ],
  vitals: [
    "Core Web Vitals",
    "Real-user loading, responsiveness and layout stability from the Chrome UX Report.",
  ],
  conversions: [
    "Conversions (GA4)",
    "Organic Search sessions and applications from Google Analytics.",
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
export function shownNotice(message?: string | null) {
  if (!message) return "";
  if (/redis|queue unavailable|worker queue|check the worker/i.test(message))
    return "";
  return message;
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
