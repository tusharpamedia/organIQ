"use client";

import { useQuery } from "@tanstack/react-query";
import { SquareMousePointer } from "lucide-react";
import { api, num } from "../lib/data";

export type Ga4Section = {
  name: string;
  sessions: number;
  applications: number | null;
  sessions_change: number | null;
  applications_change: number | null;
  per_session: number | null;
};

export type Ga4Report = {
  connected: boolean;
  detail?: string;
  event?: string | null;
  start?: string;
  end?: string;
  prior_start?: string;
  prior_end?: string;
  sessions?: number;
  applications?: number | null;
  sessions_change?: number | null;
  applications_change?: number | null;
  per_session?: number | null;
  sections?: Ga4Section[];
};

export function useGa4(site: number, params: string, enabled = true) {
  return useQuery({
    queryKey: ["ga4", site, params],
    enabled,
    queryFn: () => api<Ga4Report>(`properties/${site}/ga4/?${params}`),
  });
}

function percent(value: number | null | undefined) {
  if (value == null) return "—";
  const points = value * 100;
  return `${points > 0 ? "+" : ""}${points.toFixed(1)}%`;
}

export function pace(applications: number | null | undefined, clicks: number | null) {
  if (applications == null || clicks == null) return "Organic Search · Google Analytics";
  if (applications < 0 && clicks < 0 && applications > clicks)
    return "Falling slower than clicks";
  if (applications < 0 && clicks < 0 && applications < clicks)
    return "Falling faster than clicks";
  if (applications > 0 && clicks < 0) return "Applications rose while clicks fell";
  if (applications < 0 && clicks > 0) return "Applications fell while clicks rose";
  return "Compared with the previous period";
}

export function Ga4Card({
  report,
  loading,
  error,
  clickChange,
}: {
  report?: Ga4Report;
  loading?: boolean;
  error?: string;
  clickChange?: number | null;
}) {
  const value = report?.connected ? report.applications : null;
  return (
    <article className="kpi metric tone-3">
      <div className="metric-top">
        <span className="kpi-label">Organic applications</span>
        <span className="metric-icon">
          <SquareMousePointer size={17} />
        </span>
      </div>
      <strong className="kpi-value">{loading ? "…" : num(value)}</strong>
      <div className="kpi-note">
        {error || (report && !report.connected) ? (
          <span>{error || report?.detail}</span>
        ) : report?.connected ? (
          <>
            <div>
              <span
                className={
                  (report.applications_change || 0) > 0
                    ? "positive"
                    : (report.applications_change || 0) < 0
                      ? "negative"
                      : "muted"
                }
              >
                {percent(report.applications_change)}
              </span>{" "}
              vs previous period
            </div>
            <div>{pace(report.applications_change, clickChange ?? null)}</div>
            {report.per_session != null && (
              <div>{report.per_session.toFixed(2)} per organic session</div>
            )}
          </>
        ) : (
          <span>Google Analytics</span>
        )}
      </div>
    </article>
  );
}

export function Ga4Table({ report }: { report?: Ga4Report }) {
  if (!report?.connected) return null;
  return (
    <article className="panel">
      <div className="panel-head">
        <div>
          <h2>Traffic vs conversions</h2>
          <p>
            Organic Search · {report.start} – {report.end}
            {report.prior_start
              ? ` · compared with ${report.prior_start} – ${report.prior_end}`
              : ""}
            {report.event ? ` · ${report.event}` : ""}
          </p>
        </div>
      </div>
      <div className="panel-body">
        <p>
          {num(report.sessions)} organic sessions
          {report.sessions_change != null
            ? ` (${percent(report.sessions_change)} vs the previous period)`
            : ""}
          .
          {report.detail ? ` ${report.detail}` : ""}
        </p>
      </div>
      {report.sections?.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Section</th>
                <th>Sessions</th>
                <th>Applications</th>
                <th>Per session</th>
              </tr>
            </thead>
            <tbody>
              {report.sections.map((section) => (
                <tr key={section.name}>
                  <td>{section.name}</td>
                  <td>
                    {num(section.sessions)} · {percent(section.sessions_change)}
                  </td>
                  <td>
                    {num(section.applications)} · {percent(section.applications_change)}
                  </td>
                  <td>
                    {section.per_session == null
                      ? "—"
                      : section.per_session.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="panel-body">No saved section could be matched to a page path.</p>
      )}
    </article>
  );
}
