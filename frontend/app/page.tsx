"use client";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Activity, KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { Shell, Wordmark } from "../components/Shell";
import FilterBar from "../components/Filters";
import { Blank, Reports } from "../components/Reports";
import {
  api,
  modules,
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
  const [options, setOptions] = useState<Filters>({});
  const [optionModule, setOptionModule] = useState(id);
  const activeOptions = id === optionModule ? options : {};
  const prefix = "properties/" + site.id + "/";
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
      status.data?.generation,
    ],
    enabled: status.isSuccess,
    queryFn: () => api<Report>(prefix + "reports/" + id + "/?" + params),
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
          disabled={running || refresh.isPending}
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
        apply={(f) => {
          setFilters(f);
          setOptions({});
        }}
      />
      {refresh.error && <ErrorBox error={refresh.error} />}
      {status.error && (
        <ErrorBox error={status.error} retry={() => status.refetch()} />
      )}
      {status.data?.job?.message && (
        <div className="notice" role="status">
          {status.data.job.message}
        </div>
      )}
      {report.error ? (
        <ErrorBox error={report.error} retry={() => report.refetch()} />
      ) : report.data ? (
        <Reports
          id={id}
          r={report.data}
          options={activeOptions}
          update={(f) => {
            setOptionModule(id);
            setOptions(f);
          }}
          navigate={navigate}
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
    queryFn: () => api<Session>("session/"),
  });
  const sites = useQuery({
    queryKey: ["properties", session.data?.username],
    queryFn: () => api<{ properties: Site[] }>("properties/"),
    enabled: !!session.data?.username,
  });
  const [selected, select] = useState<number | null>(null);
  const [id, setId] = useState("overview");
  useEffect(() => {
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
