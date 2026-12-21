"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AudioLines,
  CircleHelp,
  LogOut,
  Menu,
  SquareMousePointer,
  X,
} from "lucide-react";
import { useRef, type ReactNode } from "react";
import { api, askOrganiq, type Site, type Status } from "../lib/data";
import { type TeamReview } from "./hooks";

type Item = {
  id: string;
  label: string;
  badge?: number;
  /** An amber count of work waiting, rather than a red count of problems. */
  calm?: boolean;
  quiet?: boolean;
};
type SectionRow = { id: number; name: string; parent_id: number | null };

export function Wordmark() {
  return <img className="oq-logo" src="/organiq-logo.png" alt="organIQ" />;
}

/** The newest version of each top-level saved section, in name order. */
export function latestSections<T extends SectionRow>(rows: T[] = []) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (row.parent_id || seen.has(row.name)) return false;
    seen.add(row.name);
    return true;
  });
}

type ShellProps = {
  active: string;
  onNavigate: (id: string) => void;
  username?: string;
  onLogout?: () => void;
  site?: Site;
  sites?: Site[];
  select?: (id: number) => void;
  children: ReactNode;
};

export function Shell({
  active,
  onNavigate,
  username,
  onLogout,
  site,
  sites = [],
  select,
  children,
}: ShellProps) {
  const drawer = useRef<HTMLDialogElement>(null);
  const guide = useRef<HTMLDialogElement>(null);
  // Same keys as the dashboard, so these reuse its requests.
  const saved = useQuery({
    queryKey: ["workspace", site?.id, "sections", ""],
    enabled: !!site,
    queryFn: () =>
      api<SectionRow[]>(`properties/${site!.id}/workspace/sections/`),
  });
  const status = useQuery({
    queryKey: ["status", site?.id],
    enabled: !!site,
    queryFn: () => api<Status>(`properties/${site!.id}/status/`),
  });
  const team = !!site && site.role !== "viewer";
  // Same key as the review screens, so the badge follows each approval.
  const review = useQuery({
    queryKey: ["workspace", site?.id, "review", ""],
    enabled: team,
    queryFn: () => api<TeamReview>(`properties/${site!.id}/workspace/review/?`),
  });
  const sectionItems = latestSections(saved.data).map((s) => ({
    id: "section-" + s.id,
    label: s.name,
  }));
  const health = {
    title: "Site health",
    items: [
      { id: "health", label: "Crawl & indexing" },
      { id: "vitals", label: "Core Web Vitals" },
    ],
  };
  const business = {
    title: "Business",
    items: [{ id: "conversions", label: "Conversions (GA4)" }],
  };
  // A client sees the reporting screens and the work done for them.
  const clientGroups: { title: string; items: Item[] }[] = [
    { title: "Daily", items: [{ id: "overview", label: "Today" }] },
    {
      title: "Demand",
      items: [
        { id: "keywords", label: "Keywords" },
        { id: "market", label: "Competitors" },
      ],
    },
    ...(sectionItems.length ? [{ title: "Site sections", items: sectionItems }] : []),
    health,
    business,
    {
      title: "Your SEO work",
      items: [{ id: "initiatives", label: "Recommendations" }],
    },
  ];
  const teamGroups: { title: string; items: Item[] }[] = [
    { title: "Daily", items: [{ id: "overview", label: "Today" }] },
    {
      title: "Demand",
      items: [
        { id: "keywords", label: "Keywords" },
        { id: "pages", label: "Pages" },
        { id: "market", label: "Competitors" },
      ],
    },
    {
      title: "Intelligence",
      items: [
        // Set askOrganiq to false to hide the chatbot.
        ...(askOrganiq ? [{ id: "investigations", label: "Ask organIQ" }] : []),
        { id: "brain", label: "organIQ Brain" },
        {
          id: "review",
          label: "Review queue",
          calm: true,
          badge:
            (team &&
              review.data?.items?.filter((item) => item.status === "waiting").length) ||
            undefined,
        },
      ],
    },
    {
      title: "Site sections",
      items: [
        ...sectionItems,
        { id: "sections", label: "Manage sections", quiet: true },
      ],
    },
    health,
    business,
    {
      title: "Actions",
      items: [
        { id: "opportunities", label: "Opportunities" },
        { id: "initiatives", label: "Recommendations" },
        {
          id: "monitor",
          label: "Alerts",
          badge: status.data?.open_alerts || undefined,
        },
        { id: "alerts", label: "Insights" },
        { id: "forecast", label: "Traffic forecasting" },
      ],
    },
    {
      title: "Admin",
      items: [
        { id: "settings", label: "Settings & data health" },
        { id: "views", label: "Saved views" },
      ],
    },
  ];
  const groups = team ? teamGroups : clientGroups;

  function navigate(id: string) {
    drawer.current?.close();
    onNavigate(id);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const host = (s: Site) => s.site.replace(/^(sc-domain:|https?:\/\/)(www\.)?/, "").replace(/\/$/, "");

  function navigation(mobile: boolean) {
    return (
      <>
        <div className="oq-sidebar-brand">
          <button className="oq-brand" onClick={() => navigate("overview")}>
            <i aria-hidden="true" />
            organIQ
          </button>
          {mobile && (
            <button
              className="oq-icon-button"
              aria-label="Close navigation"
              onClick={() => drawer.current?.close()}
            >
              <X size={20} />
            </button>
          )}
        </div>
        {site &&
          (sites.length > 1 ? (
            <select
              className="oq-property"
              aria-label="Property"
              value={site.id}
              onChange={(e) => select?.(Number(e.target.value))}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {host(s)} · {s.category}
                </option>
              ))}
            </select>
          ) : (
            <div className="oq-property" title={site.site}>
              {host(site)} · {site.category}
            </div>
          ))}
        <nav className="oq-nav" aria-label="Main navigation">
          {groups.map((group) => (
            <div key={group.title} className="oq-nav-group">
              <h2>{group.title}</h2>
              {group.items.map(({ id, label, badge, calm, quiet }) => (
                <button
                  key={id}
                  onClick={() => navigate(id)}
                  aria-current={active === id ? "page" : undefined}
                  className={"oq-nav-item" + (quiet ? " quiet" : "")}
                >
                  <span>{label}</span>
                  {badge ? (
                    <span
                      className={"oq-badge" + (calm ? " amber" : "")}
                      aria-label={`${badge} ${calm ? "waiting" : "open"}`}
                    >
                      {badge}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="oq-sidebar-end">
          <button
            className="oq-nav-item quiet"
            onClick={() => {
              drawer.current?.close();
              guide.current?.showModal();
            }}
          >
            <span>Data guide</span>
          </button>
          {username && (
            <div className="oq-user">
              <span className="oq-avatar" aria-hidden="true">
                {username.trim().slice(0, 1).toLocaleUpperCase()}
              </span>
              <span className="oq-user-name" title={username}>
                {username}
              </span>
              {onLogout && (
                <button aria-label="Sign out" title="Sign out" onClick={onLogout}>
                  <LogOut size={16} />
                </button>
              )}
            </div>
          )}
        </div>
      </>
    );
  }

  return (
    <div className="oq-shell">
      <a className="oq-skip" href="#dashboard-content">
        Skip to dashboard
      </a>
      <aside className="oq-sidebar">{navigation(false)}</aside>
      <dialog
        ref={drawer}
        className="oq-drawer"
        aria-label="Navigation"
        onClick={(e) => {
          if (e.target === drawer.current) drawer.current.close();
        }}
      >
        <div className="oq-drawer-inner">{navigation(true)}</div>
      </dialog>
      <div className="oq-workspace">
        <header className="oq-header">
          <button
            className="oq-icon-button"
            aria-label="Open navigation"
            onClick={() => drawer.current?.showModal()}
          >
            <Menu size={21} />
          </button>
          <span className="oq-brand">
            <i aria-hidden="true" />
            organIQ
          </span>
        </header>
        <main id="dashboard-content" className="oq-content" tabIndex={-1}>
          {children}
        </main>
      </div>
      <dialog
        ref={guide}
        className="oq-guide"
        aria-labelledby="oq-guide-title"
        onClick={(e) => {
          if (e.target === guide.current) guide.current.close();
        }}
      >
        <div className="oq-guide-inner">
          <header className="oq-guide-heading">
            <h2 id="oq-guide-title">
              <CircleHelp size={20} /> Data guide
            </h2>
            <button
              className="oq-icon-button"
              aria-label="Close data guide"
              onClick={() => guide.current?.close()}
            >
              <X size={18} />
            </button>
          </header>
          <h3>
            <SquareMousePointer size={17} /> Search Console
          </h3>
          <dl>
            <dt>Clicks and impressions</dt>
            <dd>
              Clicks count visits from search results. Impressions count
              appearances in those results. Google can omit low-volume queries
              from detailed reports.
            </dd>
            <dt>Click-through rate</dt>
            <dd>
              Clicks divided by impressions in the selected period. A lower rate
              can reveal a mismatch between the search and the result.
            </dd>
            <dt>Average position</dt>
            <dd>
              The average position of the highest result for each impression. A
              smaller number means the result appeared closer to the top.
            </dd>
            <dt>Why a change happened</dt>
            <dd>
              For queries reported in both periods, the click change is split
              into search demand (impressions at the same rank), rankings (the
              average position moved a full place) and click-through rate at
              the same rank. Queries reported in only one period are left out.
            </dd>
          </dl>
          <h3>
            <AudioLines size={17} /> Share of Search
          </h3>
          <dl>
            <dt>Competitors</dt>
            <dd>
              Share of Search describes demand for the selected brand and the
              comparison set. It is not Semrush, Similarweb, or AI-answer
              coverage. Check the reported geography and period before comparing
              it with Search Console clicks.
            </dd>
          </dl>
        </div>
      </dialog>
    </div>
  );
}
