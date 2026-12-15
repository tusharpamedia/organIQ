"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, shownNotice, stamp, type Filters } from "../lib/data";

type Insight =
  | {
      status: "ready";
      generated: string;
      findings: { observation: string; next_check: string; fact: string }[];
      evidence: {
        source: string;
        start: string;
        end: string;
        comparison_period: string[];
        filters: Filters;
        facts: Record<string, { measurement: string; page?: string }>;
      };
    }
  | {
      status:
        | "missing"
        | "unconfigured"
        | "queued"
        | "running"
        | "failed"
        | "expired";
      message?: string;
    };

export default function PeriodInsights({
  site,
  signature,
  params,
  csrf,
  canGenerate: authorized,
}: {
  site: number;
  signature?: string | null;
  params: string;
  csrf: string;
  canGenerate: boolean;
}) {
  const client = useQueryClient();
  const queryKey = ["period-insight", site, signature];
  const path = `properties/${site}/insights/${signature}/`;
  const saved = useQuery({
    queryKey,
    enabled: !!signature,
    queryFn: () => api<Insight>(path),
    refetchInterval: (q) =>
      ["queued", "running"].includes(q.state.data?.status || "") ? 2500 : false,
  });
  const generate = useMutation({
    mutationFn: () =>
      api<Insight>(path + "?" + params, {
        method: "POST",
        headers: { "X-CSRFToken": csrf },
      }),
    onSuccess: (value) => client.setQueryData(queryKey, value),
  });
  const result = saved.data;
  const busy =
    generate.isPending ||
    result?.status === "queued" ||
    result?.status === "running";
  const canGenerate =
    authorized &&
    result &&
    ["missing", "failed", "expired"].includes(result.status);
  const message = !signature
    ? "Insights need a fully synced period with recorded impressions."
    : saved.error?.message ||
      generate.error?.message ||
      (busy
        ? "Preparing insights in the background. You can keep exploring the dashboard."
        : result?.status === "unconfigured"
          ? "Set ANTHROPIC_API on the server to enable period insights."
          : result?.status === "missing"
            ? !authorized
              ? "An analyst can generate a brief for this period."
              : "Generate a brief with Claude Sonnet 5. Anthropic receives dates, search KPIs and page-level metrics. Page URLs and query text stay in OrganIQ."
            : (result?.status !== "ready" &&
                shownNotice(result?.message)) ||
              "Checking for saved insights…");

  return (
    <section className="panel" aria-label="Business insights">
      <div className="panel-head">
        <h2>Business insights</h2>
        {canGenerate && (
          <button
            className="btn"
            disabled={busy}
            onClick={() => generate.mutate()}
          >
            {result.status === "missing"
              ? "Generate insights"
              : "Retry generation"}
          </button>
        )}
        {saved.isError && (
          <button className="btn" onClick={() => saved.refetch()}>
            Retry loading
          </button>
        )}
      </div>
      {result?.status === "ready" ? (
        <>
          <div className="panel-body">
            <p>
              {result.evidence.source} · {result.evidence.start} –{" "}
              {result.evidence.end} (Pacific time)
              {result.evidence.comparison_period.length > 0
                ? " · Compared with " +
                  result.evidence.comparison_period.join(" – ")
                : " · No complete comparison"}
            </p>
            <p className="muted">
              {Object.entries(result.evidence.filters)
                .filter(([k, v]) => v && k !== "comparison")
                .map(([k, v]) => `${k.replace("_", " ")}: ${v}`)
                .join(" · ")}
            </p>
          </div>
          {result.findings.map((finding, index) => {
            const fact = result.evidence.facts[finding.fact];
            return (
              <article className="action-card" key={index}>
                <h3>{finding.observation}</h3>
                <p className="entity-name">
                  {fact.page && <>{fact.page} · </>}
                  {fact.measurement}
                </p>
                <p>
                  <strong>Next check</strong> {finding.next_check}
                </p>
              </article>
            );
          })}
          <div className="panel-body">
            <small>
              Generated with Claude Sonnet 5 · {stamp(result.generated)}
            </small>
          </div>
        </>
      ) : (
        <p className="panel-body" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
