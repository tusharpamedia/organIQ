"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import {
  Activity,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { Shell, Wordmark } from "../components/Shell";
import {
  Workspace,
  AccessTools,
  workspacePages,
} from "../components/Workspace";
import { ReviewQueue } from "../components/ReviewQueue";
import { Today } from "../components/Today";
import { SectionPage } from "../components/SectionPage";
import { Keywords } from "../components/Keywords";
import { Competitors } from "../components/Competitors";
import { Opportunities } from "../components/Opportunities";
import { Recommendations } from "../components/Recommendations";
import { Alerts } from "../components/Alerts";
import { Brain } from "../components/Brain";
import { Ask } from "../components/Ask";
import { CrawlIndexing } from "../components/Health";
import { Vitals } from "../components/Vitals";
import { Page } from "../components/ui";
import PeriodInsights from "../components/PeriodInsights";
import FilterBar from "../components/Filters";
import { Blank, Reports } from "../components/Reports";
import {
  api,
  modules,
  shownNotice,
  stamp,
  type Report,
  type Session,
  type Status,
  type Site,
  type Filters,
} from "../lib/data";

function ErrorBox({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div className="notice error" role="alert">
      {error.message}
      {retry && (
        <button className="btn" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}
function Loading() {
  return (
    <div aria-label="Loading analytics" aria-busy="true">
      <div className="kpi-grid">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="skeleton h-24" />
        ))}
      </div>
      <div className="skeleton h-56" />
    </div>
  );
}
function Access({
  session,
  authenticated,
}: {
  session: Session;
  authenticated: (s: Session) => void;
}) {
  const login = useMutation({
    mutationFn: ({
      username,
      password,
    }: {
      username: string;
      password: string;
    }) =>
      api<Session>("login/", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": session.csrf,
        },
        body: JSON.stringify({ username, password }),
      }),
    onSuccess: authenticated,
  });
  return (
    <main className="access">
      <section className="access-intro">
        <Wordmark />
        <div>
          <span className="access-icon">
            <Activity size={32} />
          </span>
          <h1>
            Search intelligence
            <br />
            for organic growth.
          </h1>
          <p>
            Connect search performance with market demand to decide which pages,
            queries and opportunities to work on next.
          </p>
        </div>
        <span className="access-source">
          Google Search Console <b>+</b> Share of Search
        </span>
      </section>
      <section className="access-form">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget);
            login.mutate({
              username: String(d.get("username")),
              password: String(d.get("password")),
            });
          }}
        >
          <KeyRound size={25} />
          <h2>Sign in to OrganIQ</h2>
          <p>Use your workspace account to open your dashboard.</p>
          <label>
            Email or username
            <input name="username" autoComplete="username" required autoFocus />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          {login.error && <ErrorBox error={login.error} />}
          <button className="btn btn-primary" disabled={login.isPending}>
            {login.isPending ? "Signing in…" : "Sign in"}
          </button>
          <small>
            <ShieldCheck size={15} />
            Access is scoped to your assigned clients.
          </small>
        </form>
        <AccessTools
          session={session}
          onAccepted={() => window.location.reload()}
        />
      </section>
    </main>
  );
}
function Dashboard({
  site,
  sites,
  select,
  session,
  id,
  navigate,
}: {
  site: Site;
  sites: Site[];
  select: (n: number) => void;
  session: Session;
  id: string;
  navigate: (s: string) => void;
}) {
  const client = useQueryClient();
  const [filters, setFilters] = useState<Filters>({});
  const [kpis, setKpis] = useState(["clicks", "impressions", "ctr"]);
  const [filtering, setFiltering] = useState(false);
  const [sharedError, setSharedError] = useState("");
  useEffect(() => {
    const key = "organiq-kpis-" + site.id + "-" + session.username;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (Array.isArray(saved) && saved.length) setKpis(saved);
    } catch {}
  }, [site.id, session.username]);
  function chooseKpis(k: string[]) {
    setKpis(k);
    localStorage.setItem(
      "organiq-kpis-" + site.id + "-" + session.username,
      JSON.stringify(k),
    );
  }
  useEffect(() => {
    const link = new URLSearchParams(location.search);
    if (!link.get("view") || Number(link.get("property")) !== site.id) return;
    let active = true;
    api<
      {
        id: number;
        module: string;
        filters: Record<string, string | number>;
        kpis: string[];
      }[]
    >("properties/" + site.id + "/workspace/views/")
      .then((rows) => {
        if (!active) return;
        const saved = rows.find((x) => String(x.id) === link.get("view"));
        if (!saved) throw Error("This view is unavailable.");
        setFilters(
          Object.fromEntries(
            Object.entries(saved.filters).map(([k, v]) => [k, String(v)]),
          ),
        );
        setKpis(saved.kpis);
        location.hash = saved.module;
      })
      .catch((e) => {
        if (active) setSharedError(e.message);
      });
    return () => {
      active = false;
    };
  }, [site.id]);
  // Pages that load their own data instead of a stored report.
  const own =
    workspacePages.includes(id) ||
    id.startsWith("section-") ||
    id === "vitals" ||
    id === "review";
  const [options, setOptions] = useState<Filters>({});
  const [optionModule, setOptionModule] = useState(id);
  const activeOptions = id === optionModule ? options : {};
  const prefix = "properties/" + site.id + "/";
  const sections = useQuery({
    queryKey: ["workspace", site.id, "sections", ""],
    queryFn: () =>
      api<{ id: number; name: string; version: number }[]>(
        prefix + "workspace/sections/",
      ),
  });
  const status = useQuery({
    queryKey: ["status", site.id],
    queryFn: () => api<Status>(prefix + "status/"),
    refetchInterval: (q) =>
      ["queued", "running"].includes(q.state.data?.job?.status || "")
        ? 3000
        : 60000,
  });
  const running = ["queued", "running"].includes(
    status.data?.job?.status || "",
  );
  const params = new URLSearchParams(
    Object.entries({ ...filters, ...activeOptions }).filter(([, v]) =>
      Boolean(v),
    ),
  );
  const report = useQuery({
    queryKey: [
      "report",
      site.id,
      id,
      params.toString(),
      status.data?.generation ??
        (session.initial?.site === site.id
          ? session.initial.generation
          : undefined),
    ],
    enabled: status.isSuccess && !own,
    queryFn: () => api<Report>(prefix + "reports/" + id + "/?" + params),
  });
  const markers = useQuery({
    queryKey: ["workspace", site.id, "markers", params.toString()],
    enabled: id === "forecast",
    queryFn: () =>
      api<{ id: number; day: string; title: string }[]>(
        prefix + "workspace/markers/?" + params,
      ),
  });
  const refresh = useMutation({
    mutationFn: () =>
      api(prefix + "refresh/", {
        method: "POST",
        headers: { "X-CSRFToken": session.csrf },
      }),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["status", site.id] }),
  });
  const active = Object.values(filters).filter(Boolean).length;
  const tools = (
    <>
      <button
        className="dq-btn small"
        aria-expanded={filtering}
        onClick={() => setFiltering((open) => !open)}
      >
        <SlidersHorizontal size={15} />
        Filters{active ? ` · ${active}` : ""}
      </button>
      {site.role !== "viewer" && (
        <button
          className="dq-btn small"
          disabled={running || refresh.isPending}
          onClick={() => refresh.mutate()}
        >
          <RefreshCw size={15} className={running ? "oq-spin" : undefined} />
          {running ? "Sync in progress" : "Refresh data"}
        </button>
      )}
    </>
  );
  const notices = (
    <>
      {filtering && (
        <div className="dq-expand">
          <FilterBar
            sites={sites}
            site={site}
            setSite={select}
            values={filters}
            latest={status.data?.latest || {}}
            sections={sections.data || []}
            apply={(f) => {
              setFilters(f);
              setOptions({});
            }}
          />
        </div>
      )}
      {shownNotice(refresh.error?.message) && (
        <ErrorBox error={refresh.error!} />
      )}
      {status.error && (
        <ErrorBox error={status.error} retry={() => status.refetch()} />
      )}
      {shownNotice(status.data?.job?.message) && (
        <div className="notice" role="status">
          {shownNotice(status.data?.job?.message)}
        </div>
      )}
      {sharedError && (
        <p role="alert" className="notice error">
          {sharedError}
        </p>
      )}
    </>
  );
  const footer = status.data && (
    <footer className="sync-footer">
      Last successful sync · Search Console: {stamp(status.data.gsc)} · Share
      of Search: {stamp(status.data.sos)}
    </footer>
  );
  const query = params.toString();
  const frame = { site, tools, notices };
  const update = (f: Filters) => {
    setOptionModule(id);
    setOptions(f);
  };
  // Screens from the design, each with its own page heading.
  let screen: ReactNode = null;
  if (id.startsWith("section-"))
    screen = (
      <SectionPage
        id={Number(id.slice(8))}
        params={query}
        navigate={navigate}
        {...frame}
      />
    );
  else if (id === "initiatives")
    screen = <Recommendations session={session} {...frame} />;
  else if (id === "monitor")
    screen = <Alerts session={session} navigate={navigate} {...frame} />;
  else if (id === "brain") screen = <Brain session={session} {...frame} />;
  else if (id === "review")
    screen = <ReviewQueue session={session} {...frame} />;
  else if (id === "investigations")
    screen = (
      <Ask
        session={session}
        filters={filters}
        params={query}
        latest={Object.values(status.data?.latest || {}).sort().pop()}
        navigate={navigate}
        {...frame}
      />
    );
  else if (id === "health")
    screen = <CrawlIndexing session={session} {...frame} />;
  else if (id === "vitals")
    screen = <Vitals {...frame} />;
  else if (report.data && id === "keywords")
    screen = (
      <Keywords
        r={report.data}
        options={activeOptions}
        update={update}
        {...frame}
      />
    );
  else if (report.data && id === "market")
    screen = <Competitors r={report.data} {...frame} />;
  else if (report.data && id === "opportunities")
    screen = (
      <Opportunities
        r={report.data}
        session={session}
        options={activeOptions}
        update={update}
        navigate={navigate}
        {...frame}
      />
    );
  if (screen)
    return (
      <div key={id}>
        {screen}
        {footer}
      </div>
    );
  let body;
  if (workspacePages.includes(id))
    body = (
      <Workspace
        id={id}
        site={site}
        session={session}
        filters={filters}
        apply={setFilters}
        navigate={navigate}
        kpis={kpis}
        setKpis={chooseKpis}
      />
    );
  else if (report.error)
    body = <ErrorBox error={report.error} retry={() => report.refetch()} />;
  else if (!report.data) body = !status.error && <Loading />;
  else if (id === "overview")
    return (
      <div key={id}>
        <Today
          r={report.data}
          site={site}
          session={session}
          params={query}
          navigate={navigate}
          tools={tools}
          notices={notices}
          synced={status.data?.gsc}
          insights={
            <PeriodInsights
              key={report.data.insight_signature || "no-evidence"}
              site={site.id}
              signature={report.data.insight_signature}
              params={query}
              csrf={session.csrf}
              canGenerate={site.role !== "viewer"}
            />
          }
        />
        {footer}
      </div>
    );
  else
    body = (
      <Reports
        id={id}
        r={{ ...report.data, kpis, markers: markers.data }}
        options={activeOptions}
        update={update}
      />
    );
  const [title, sub] = modules[id] || ["", ""];
  return (
    <div key={id}>
      <Page title={title} sub={sub} actions={tools} notices={notices}>
        {body}
      </Page>
      {footer}
    </div>
  );
}
const clientPages =
  /^(overview|keywords|market|health|vitals|conversions|initiatives|section-\d+)$/;
export default function Home() {
  const client = useQueryClient();
  const session = useQuery({
    queryKey: ["session"],
    queryFn: async () => {
      const link = new URLSearchParams(location.search);
      const params = new URLSearchParams({
        dashboard:
          !link.get("view") && (!location.hash || location.hash === "#overview")
            ? "overview"
            : "identity",
      });
      if (link.get("property")) params.set("property", link.get("property")!);
      const result = await api<Session>("session/?" + params);
      if (result.properties)
        client.setQueryData(["properties", result.username], {
          properties: result.properties,
        });
      if (result.initial) {
        const i = result.initial;
        client.setQueryData(
          ["report", i.site, "overview", "", i.generation],
          i.report,
        );
      }
      return result;
    },
  });
  const sites = useQuery({
    queryKey: ["properties", session.data?.username],
    queryFn: () => api<{ properties: Site[] }>("properties/"),
    enabled: !!session.data?.username,
  });
  const [selected, select] = useState<number | null>(null);
  const [route, setId] = useState("overview");
  useEffect(() => {
    const sharedSite = Number(
      new URLSearchParams(location.search).get("property"),
    );
    if (sharedSite) select(sharedSite);
    const move = () => {
      const key = location.hash.slice(1);
      setId(
        Object.hasOwn(modules, key) || /^section-\d+$/.test(key)
          ? key
          : "overview",
      );
    };
    move();
    window.addEventListener("hashchange", move);
    return () => window.removeEventListener("hashchange", move);
  }, []);
  const navigate = (s: string) => {
    location.hash = s;
    setId(s);
  };
  const logout = useMutation({
    mutationFn: () =>
      api("logout/", {
        method: "POST",
        headers: { "X-CSRFToken": session.data!.csrf },
      }),
    onSuccess: () => {
      client.clear();
      window.location.reload();
    },
  });
  const site =
    sites.data?.properties.find((s) => s.id === selected) ||
    sites.data?.properties[0];
  // A client login only opens the client's screens, whatever the address says.
  const id =
    site?.role === "viewer" && !clientPages.test(route) ? "overview" : route;
  if (session.data && !session.data.username)
    return (
      <Access
        session={session.data}
        authenticated={(s) => client.setQueryData(["session"], s)}
      />
    );
  return (
    <Shell
      active={id}
      onNavigate={navigate}
      username={session.data?.username || undefined}
      onLogout={() => logout.mutate()}
      site={session.data?.username ? site : undefined}
      sites={sites.data?.properties}
      select={select}
    >
      {logout.error && <ErrorBox error={logout.error} />}
      {session.error ? (
        <ErrorBox error={session.error} retry={() => session.refetch()} />
      ) : sites.error ? (
        <ErrorBox error={sites.error} retry={() => sites.refetch()} />
      ) : site && session.data ? (
        <Dashboard
          key={site.id}
          site={site}
          sites={sites.data!.properties}
          select={select}
          session={session.data}
          id={id}
          navigate={navigate}
        />
      ) : sites.isSuccess ? (
        <>
          <div className="page-heading">
            <h1>{modules[id]?.[0] || "Today"}</h1>
          </div>
          <AccessTools
            session={session.data!}
            onAccepted={() => location.reload()}
          />
          <div className="panel">
            <Blank>
              No properties are assigned to this account. Ask your workspace
              operator to connect a verified Search Console property.
            </Blank>
          </div>
        </>
      ) : (
        <Loading />
      )}
    </Shell>
  );
}
