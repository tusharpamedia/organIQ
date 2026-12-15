"use client";

import {
  Layers,
  Flag,
  NotebookPen,
  Settings,
  Bookmark,
  ListChecks,
  AudioLines,
  Bell,
  BookOpen,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Activity,
  Files,
  Globe2,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  SquareMousePointer,
  Telescope,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { askOrganiq } from "../lib/data";

const sections = [
  {
    title: "Daily",
    items: [{ id: "overview", label: "Today", Icon: LayoutDashboard }],
  },
  {
    title: "Demand",
    items: [
      { id: "keywords", label: "Keywords", Icon: Search },
      { id: "pages", label: "Pages", Icon: Files },
      { id: "market", label: "Competitors", Icon: Globe2 },
    ],
  },
  {
    title: "Intelligence",
    items: [
      // Chatbot is turned off for now. Set askOrganiq to show this again.
      ...(askOrganiq
        ? [{ id: "investigations", label: "Ask organIQ", Icon: Search }]
        : []),
      { id: "brain", label: "organIQ Brain", Icon: NotebookPen },
    ],
  },
  {
    title: "Site sections",
    items: [{ id: "sections", label: "Site sections", Icon: Layers }],
  },
  {
    title: "Site health",
    items: [
      { id: "health", label: "Crawl & vitals", Icon: Activity },
    ],
  },
  {
    title: "Business",
    items: [
      { id: "conversions", label: "Conversions (GA4)", Icon: SquareMousePointer },
    ],
  },
  {
    title: "Actions",
    items: [
      { id: "opportunities", label: "Opportunities", Icon: Telescope },
      { id: "initiatives", label: "Recommendations", Icon: Flag },
      { id: "monitor", label: "Alerts", Icon: ListChecks },
      { id: "alerts", label: "Insights", Icon: Bell },
      {
        id: "forecast",
        label: "Traffic forecasting",
        Icon: ChartNoAxesCombined,
      },
    ],
  },
  {
    title: "Admin",
    items: [
      { id: "settings", label: "Settings & data health", Icon: Settings },
      { id: "views", label: "Saved views", Icon: Bookmark },
    ],
  },
];

export function Wordmark() {
  return <img className="oq-logo" src="/organiq-logo.png" alt="organIQ" />;
}

type ShellProps = {
  active: string;
  onNavigate: (id: string) => void;
  username?: string;
  onLogout?: () => void;
  children: ReactNode;
};

export function Shell({
  active,
  onNavigate,
  username,
  onLogout,
  children,
}: ShellProps) {
  const drawer = useRef<HTMLDialogElement>(null);
  const guide = useRef<HTMLDialogElement>(null);
  const account = useRef<HTMLDivElement>(null);
  const accountButton = useRef<HTMLButtonElement>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const current = sections
    .flatMap((section) => section.items)
    .find((item) => item.id === active);

  useEffect(() => {
    if (!accountOpen) return;
    function outside(e: PointerEvent) {
      if (!account.current?.contains(e.target as Node)) setAccountOpen(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setAccountOpen(false);
        accountButton.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [accountOpen]);

  function navigate(id: string) {
    drawer.current?.close();
    setAccountOpen(false);
    onNavigate(id);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function navigation(mobile: boolean) {
    return (
      <>
        <div className="oq-sidebar-brand">
          <button
            onClick={() => navigate("overview")}
            aria-label="OrganIQ overview"
          >
            <Wordmark />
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
        <nav className="oq-nav" aria-label="Main navigation">
          {sections.map((section) => (
            <div key={section.title} className="oq-nav-group">
              <h2>{section.title}</h2>
              {section.items.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  onClick={() => navigate(id)}
                  aria-current={active === id ? "page" : undefined}
                  className="oq-nav-item"
                >
                  <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="oq-sidebar-end">
          <button
            className="oq-nav-item"
            onClick={() => {
              drawer.current?.close();
              guide.current?.showModal();
            }}
          >
            <BookOpen size={18} aria-hidden="true" /> Data guide
          </button>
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
            className="oq-icon-button oq-mobile-trigger"
            aria-label="Open navigation"
            onClick={() => drawer.current?.showModal()}
          >
            <Menu size={21} />
          </button>
          <div className="oq-breadcrumb">
            <span className="oq-crumb-parent">
              <SquareMousePointer size={16} aria-hidden="true" />
              Workspace
            </span>
            <ChevronRight size={14} aria-hidden="true" />
            <span aria-current="page">{current?.label ?? "Dashboard"}</span>
          </div>
          {username && (
            <div className="oq-account" ref={account}>
              <button
                ref={accountButton}
                type="button"
                className="oq-user"
                aria-expanded={accountOpen}
                aria-controls="oq-account-panel"
                onClick={() => setAccountOpen((value) => !value)}
              >
                <span className="oq-avatar" aria-hidden="true">
                  {username.trim().slice(0, 1).toLocaleUpperCase() || (
                    <UserRound size={16} />
                  )}
                </span>
                <span className="oq-user-name">{username}</span>
                <ChevronDown size={15} aria-hidden="true" />
              </button>
              {accountOpen && (
                <div id="oq-account-panel" className="oq-account-panel">
                  <small>Signed in as</small>
                  <strong>{username}</strong>
                  {onLogout && (
                    <button
                      onClick={() => {
                        setAccountOpen(false);
                        onLogout();
                      }}
                    >
                      <LogOut size={15} />
                      Sign out
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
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
