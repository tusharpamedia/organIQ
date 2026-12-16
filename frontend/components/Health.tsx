"use client";
import { useState, type ReactNode } from "react";
import { type Session, type Site } from "../lib/data";
import { useResource, useSave, type Sitemaps } from "./hooks";
import { Card, Chip, Empty, Lbl, NotConnected, Page, Row, Skeleton, Stat, compact, day, path, whole } from "./ui";

const cols = "minmax(0,2.4fr) minmax(0,.8fr) minmax(0,1fr) minmax(0,1fr) minmax(0,.7fr) minmax(0,.7fr) minmax(0,1fr)";
const count = (value: string | number | undefined) => Number(value || 0);

export function CrawlIndexing({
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
  const maps = useResource<Sitemaps>(site.id, "sitemaps");
  const { save, error, busy } = useSave(site.id, session.csrf);
  const [imported, setImported] = useState("");
  const list = maps.data?.sitemaps || [];
  const submitted = list.reduce(
    (sum, m) => sum + (m.isSitemapsIndex ? 0 : (m.contents || []).reduce((n, c) => n + count(c.submitted), 0)),
    0,
  );
  const broken = list.filter((m) => count(m.errors) > 0);
  const warned = list.filter((m) => !count(m.errors) && count(m.warnings) > 0);
  const read = list.map((m) => m.lastDownloaded || "").sort().pop();
  return (
    <Page
      title="Crawl & indexing"
      sub="What Google has on file for this site’s sitemaps, straight from Search Console. Googlebot errors and index coverage need server logs, which are not connected."
      actions={
        <>
          {tools}
          {site.role !== "viewer" && (
            <button
              className="dq-btn small"
              disabled={busy}
              onClick={async () => {
                const out = await save("sitemaps", {}).catch(() => null);
                if (out) setImported(`Added ${out.added} dated markers from ${out.total} submitted sitemaps.`);
              }}
            >
              Add sitemap submissions to charts
            </button>
          )}
        </>
      }
      notices={notices}
    >
      {error && <div className="notice error" role="alert">{error.message}</div>}
      {imported && <div className="notice" role="status">{imported}</div>}
      <section aria-label="Sitemap summary" className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))" }}>
        <Stat label="Sitemaps on file" value={maps.data?.connected ? whole(list.length) : "—"} note={`${list.filter((m) => m.isSitemapsIndex).length} index files`} />
        <Stat label="URLs submitted" value={maps.data?.connected ? compact(submitted) : "—"} note="across all sitemap files" />
        <Stat
          label="With errors"
          value={<span className={broken.length ? "dq-crit" : undefined}>{maps.data?.connected ? broken.length : "—"}</span>}
          note={`${warned.length} more with warnings`}
        />
        <Stat label="Last read by Google" value={read ? day(read, true) : "—"} note="most recent download" />
      </section>

      <Card label="Sitemaps">
        <div className="dq-between">
          <h2>Sitemaps Google has on file</h2>
          <span className="dq-note">Source: Search Console · refreshed hourly</span>
        </div>
        {maps.isLoading ? (
          <div style={{ marginTop: 14 }}><Skeleton rows={5} /></div>
        ) : !maps.data?.connected ? (
          <Empty>{maps.error?.message || maps.data?.detail || "Search Console sitemaps are unavailable."}</Empty>
        ) : list.length ? (
          <div className="dq-rows" style={{ marginTop: 6 }}>
            <div style={{ minWidth: 900 }}>
              <Row head cols={cols}>
                <span>Sitemap</span>
                <span>Type</span>
                <span>URLs submitted</span>
                <span>Last read</span>
                <span>Errors</span>
                <span>Warnings</span>
                <span>Status</span>
              </Row>
              {[...list]
                .sort((a, b) => count(b.errors) - count(a.errors) || count(b.warnings) - count(a.warnings) || a.path.localeCompare(b.path))
                .map((m) => (
                  <Row key={m.path} cols={cols}>
                    <span className="dq-url" style={{ overflowWrap: "anywhere" }}>{path(m.path)}</span>
                    <span>{m.isSitemapsIndex ? "Index" : (m.contents || []).map((c) => c.type).join(", ") || "—"}</span>
                    <span className="dq-num">{whole((m.contents || []).reduce((n, c) => n + count(c.submitted), 0))}</span>
                    <span>{day(m.lastDownloaded)}</span>
                    <span className={"dq-num " + (count(m.errors) ? "dq-crit dq-strong" : "")}>{whole(count(m.errors))}</span>
                    <span className={"dq-num " + (count(m.warnings) ? "dq-down dq-strong" : "")}>{whole(count(m.warnings))}</span>
                    <span>
                      {m.isPending ? (
                        <Chip tone="grey">Pending</Chip>
                      ) : count(m.errors) ? (
                        <Chip tone="red">Has errors</Chip>
                      ) : count(m.warnings) ? (
                        <Chip tone="amber">Has warnings</Chip>
                      ) : (
                        <Chip tone="green">Read OK</Chip>
                      )}
                    </span>
                  </Row>
                ))}
            </div>
          </div>
        ) : (
          <Empty>No sitemap is submitted in Search Console for this property.</Empty>
        )}
      </Card>

      <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,340px),1fr))", gap: 16 }}>
        <Card label="Googlebot crawl">
          <h2 style={{ marginBottom: 12 }}>Googlebot crawl errors</h2>
          <NotConnected source="Server logs (Akamai)">
            Once connected, this shows Googlebot requests by status code, soft
            404s and crawl volume by section. No sample numbers are shown.
          </NotConnected>
        </Card>
        <Card label="Index coverage">
          <h2 style={{ marginBottom: 12 }}>Pages indexed</h2>
          <NotConnected source="Index coverage">
            The Search Console API does not report indexed-page counts. Until a
            source is connected, use each section page’s “pages with clicks”
            as the nearest stored signal.
          </NotConnected>
        </Card>
      </div>
    </Page>
  );
}

const VITALS: [string, string, string, string][] = [
  ["LCP", "Largest Contentful Paint", "≤ 2.5 s", "How long the main content takes to show."],
  ["INP", "Interaction to Next Paint", "≤ 200 ms", "How quickly the page responds to a tap or click."],
  ["CLS", "Cumulative Layout Shift", "≤ 0.1", "How much the layout jumps while loading."],
];
export function Vitals({ tools, notices }: { tools: ReactNode; notices?: ReactNode }) {
  return (
    <Page
      title="Core Web Vitals"
      sub="Real-user speed and stability on mobile and desktop, by section. This needs Chrome UX Report field data, which is not connected."
      actions={tools}
      notices={notices}
    >
      <section aria-label="Core Web Vitals" className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))" }}>
        {VITALS.map(([short, name, good, what]) => (
          <Card key={short} lift>
            <Lbl>{short} · {name}</Lbl>
            <div className="dq-kpi-value small">—</div>
            <div className="dq-kpi-note">Google’s “good” threshold: {good}</div>
            <div className="dq-kpi-note">{what}</div>
          </Card>
        ))}
      </section>
      <Card label="By section">
        <h2 style={{ marginBottom: 12 }}>Pass rate by section</h2>
        <NotConnected source="Chrome UX Report">
          Once connected, each site section shows the share of page loads that
          pass all three thresholds at the 75th percentile, on mobile and
          desktop, with a weekly trend. No sample numbers are shown.
        </NotConnected>
      </Card>
    </Page>
  );
}
