"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/data";

export type SectionRow = {
  id: number;
  name: string;
  kind: string;
  version: number;
  definition: string;
  parent_id: number | null;
};
export type Rec = {
  id: number;
  title: string;
  note: string;
  kind: string;
  section: string;
  section_id: number | null;
  shared: string;
  live: string | null;
  by: string;
  outcome: string;
  state:
    | "waiting"
    | "scheduled"
    | "measuring"
    | "worked"
    | "none"
    | "hurt"
    | "unmeasured";
  live_days?: number;
  change?: number | null;
  reference?: number | null;
  reference_name?: string;
  net?: number | null;
  confounded?: boolean;
  manual?: boolean;
};
export type Sitemaps = {
  connected: boolean;
  detail?: string;
  sitemaps?: {
    path: string;
    lastSubmitted?: string;
    lastDownloaded?: string;
    isPending?: boolean;
    isSitemapsIndex?: boolean;
    warnings?: string | number;
    errors?: string | number;
    contents?: { type: string; submitted?: string; indexed?: string }[];
  }[];
};
export type Rule = {
  id: number;
  name: string;
  severity: string;
  metric: string;
  absolute: number;
  relative: number;
  min_volume: number;
  persistence: number;
  enabled: boolean;
  section_id: number | null;
  section__name: string | null;
};
export type AlertRow = {
  id: number;
  rule_id: number;
  rule__name: string;
  rule__severity: string;
  rule__metric: string;
  rule__section__name: string | null;
  status: string;
  first_day: string;
  last_day: string;
  evidence: { day: string; value: number; baseline: number; loss: number }[];
  owner: string;
  reason: string;
  snooze_until: string | null;
  created: string;
  acknowledged: string | null;
  acknowledged_by: string | null;
  closed: string | null;
  ack_hours: number;
};
export type Backtest = {
  checked: number;
  fired: number;
  dates: string[];
  start: string | null;
  end: string | null;
};
export type Note = {
  id: number;
  title: string;
  kind: string;
  day: string;
  note: string;
  section_id: number | null;
  section__name: string | null;
  control_id: number | null;
  outcome: string;
  actor__username: string | null;
  created: string;
};

/** One piece of organIQ's daily text: a verdict or a signal. */
export type ReviewContent = {
  verdict?: string;
  next?: string;
  headline?: string;
  detail?: string;
  tag?: string;
  source?: string;
  spark?: number[];
  spark_note?: string;
  impact?: string;
  confidence?: number;
  start?: string;
  end?: string;
};
export type ReviewText = {
  id: number;
  kind: "verdict" | "signal";
  day: string;
  content: ReviewContent;
};
export type QueueItem = ReviewText & {
  slot: string;
  family: string;
  reason: string;
  note: string;
  status: "waiting" | "approved" | "auto" | "team";
  edited: boolean;
  written: string;
  decided: string | null;
  decided_by: string | null;
};
/** What a client login is shown: approved text only. */
export type ClientReview = {
  agency: string;
  /** The morning the shown version was written, and the days it is about. */
  day: string | null;
  start: string | null;
  end: string | null;
  verdict: ReviewText | null;
  signals: ReviewText[];
  pending: boolean;
};
export type Question = {
  id: number;
  text: string;
  reply: string;
  replied: string | null;
  created: string;
  replied_by?: string;
  actor__username?: string | null;
};
export type ReviewRule = {
  family: string;
  label: string;
  detail: string;
  enabled: boolean;
  eligible: boolean;
};
/** The team's queue: the latest written text and what the client sees. */
export type TeamReview = {
  day: string | null;
  start: string | null;
  end: string | null;
  today: string;
  written: string | null;
  items: QueueItem[];
  client: ClientReview;
  client_day: string | null;
  client_name: string;
  agency: string;
  rules: ReviewRule[];
  median_minutes: number | null;
  questions: Question[];
};

/** Read one workspace resource for a property. */
export function useResource<T>(
  site: number,
  resource: string,
  enabled = true,
  params = "",
) {
  return useQuery({
    queryKey: ["workspace", site, resource, params],
    enabled,
    queryFn: () => api<T>(`properties/${site}/workspace/${resource}/?${params}`),
  });
}

/** Post to a workspace resource and refresh everything that may depend on it. */
export function useSave(site: number, csrf: string) {
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: ({ resource, data }: { resource: string; data: unknown }) =>
      api<Record<string, unknown>>(`properties/${site}/workspace/${resource}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
        body: JSON.stringify(data),
      }),
    onSuccess: (_, { resource }) => {
      if (resource === "backtest") return;
      client.invalidateQueries({ queryKey: ["workspace", site] });
      client.invalidateQueries({ queryKey: ["report", site] });
      client.invalidateQueries({ queryKey: ["status", site] });
    },
  });
  return {
    save: (resource: string, data: unknown) =>
      change.mutateAsync({ resource, data }),
    error: change.error,
    busy: change.isPending,
  };
}

export const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
