"use client";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Activity, KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { Shell, Wordmark } from "../components/Shell";
import {
  Workspace,
  Morning,
  Contributions,
  AccessTools,
  workspacePages,
} from "../components/Workspace";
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
            Username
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
  const [kpis, setKpis] = useState([
    "clicks",
    "impressions",
    "ctr",
    "position",
  ]);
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
    enabled: status.isSuccess && !workspacePages.includes(id),
    queryFn: () => api<Report>(prefix + "reports/" + id + "/?" + params),
  });
  const markers = useQuery({
    queryKey: ["workspace", site.id, "markers", params.toString()],
    enabled: id === "overview" || id === "forecast",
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
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{modules[id][0]}</h1>
          <p>{modules[id][1]}</p>
        </div>
        <button
          className="btn btn-primary"
          disabled={running || refresh.isPending || site.role === "viewer"}
          onClick={() => refresh.mutate()}
        >
          <RefreshCw size={16} />
          {running ? "Sync in progress" : "Refresh data"}
        </button>
      </div>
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
      {id === "overview" && <Morning site={site.id} navigate={navigate} />}
      {workspacePages.includes(id) ? (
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
      ) : report.error ? (
        <ErrorBox error={report.error} retry={() => report.refetch()} />
      ) : report.data ? (
        <Reports
          id={id}
          r={{ ...report.data, kpis, markers: markers.data }}
          insights={
            id === "overview" && (
              <>
                <Contributions site={site.id} params={params.toString()} />
                <PeriodInsights
                  key={report.data.insight_signature || "no-evidence"}
                  site={site.id}
                  signature={report.data.insight_signature}
                  params={params.toString()}
                  csrf={session.csrf}
                  canGenerate={site.role !== "viewer"}
                />
              </>
            )
          }
          options={activeOptions}
          update={(f) => {
            setOptionModule(id);
            setOptions(f);
          }}
          navigate={navigate}
          siteId={site.id}
          filterParams={params.toString()}
        />
      ) : (
        !status.error && <Loading />
      )}
      {status.data && (
        <footer className="sync-footer">
          Last successful sync · Search Console: {stamp(status.data.gsc)} ·
          Share of Search: {stamp(status.data.sos)}
        </footer>
      )}
    </>
  );
}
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
  const [id, setId] = useState("overview");
  useEffect(() => {
    const sharedSite = Number(
      new URLSearchParams(location.search).get("property"),
    );
    if (sharedSite) select(sharedSite);
    const move = () => {
      const key = location.hash.slice(1);
      setId(Object.hasOwn(modules, key) ? key : "overview");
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
            <h1>{modules[id][0]}</h1>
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
