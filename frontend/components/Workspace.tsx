"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  num,
  stamp,
  type Filters,
  type Site,
  type Session,
} from "../lib/data";
import { Ga4Table, useGa4 } from "./Ga4";

export const workspacePages = [
  "sections",
  "initiatives",
  "monitor",
  "investigations",
  "brain",
  "settings",
  "views",
  "health",
  "conversions",
];
type Section = {
  id: number;
  name: string;
  kind: string;
  version: number;
  definition: string;
  parent_id: number | null;
};
type Note = {
  id: number;
  title: string;
  kind: string;
  day: string;
  note: string;
  section_id: number | null;
  control_id: number | null;
  outcome: string;
};
type Comparison = {
  id: number;
  name: string;
  version: number;
  clicks: number | null;
  impressions: number | null;
  ctr: number | null;
  position: number | null;
  change: number | null;
};
type Saved = {
  audience: string;
  id: number;
  name: string;
  module: string;
  filters: Record<string, string | number>;
  kpis: string[];
};
export type Answer = {
  group_metric?: string;
  launches?: {
    title: string;
    groups: {
      name: string;
      before: { clicks: number | null };
      after: { clicks: number | null };
    }[];
  }[];
  source: string;
  start: string;
  end: string;
  windows: string[][];
  metrics: Record<string, number | null>;
  changes: Record<string, number | null>;
  filters: Record<string, string | number | boolean>;
  confidence: string;
  hypothesis: string;
  next_check: string;
  missing: string[];
  annotations: Note[];
  reviewed_cases: {
    case: number;
    verdict: string;
    cause: string;
    outcome: string;
  }[];
  groups: Record<
    string,
    {
      name: string;
      clicks: number;
      impressions: number;
      change: number | null;
    }[]
  >;
  findings?: { observation: string; next_check: string; fact: string }[];
};
export type Case = {
  id: number;
  question: string;
  playbook: string;
  status: string;
  owner: string;
  message: string;
  created: string;
  actor__username: string;
  answer: Answer;
};
type Health = {
  latest: string | null;
  expected: string;
  stale: boolean;
  missing: string[];
  preliminary?: string[];
  capped: number;
  property_clicks: number | null;
  detail_clicks: number | null;
  runs: { created: string; status: string; message: string }[];
};
type Option = [string, string];
type Field = {
  key: string;
  label: string;
  type?: string;
  options?: Option[];
  optional?: boolean;
  value?: string;
  min?: number;
  max?: number;
  hint?: string;
};
type Values = Record<string, string>;
const choices = (...items: string[]): Option[] => items.map((x) => [x, x]);
const sectionOptions = (
  items: Section[],
  empty = "Entire property",
): Option[] => [
  ["", empty],
  ...items.map((s): Option => [String(s.id), s.name + " · v" + s.version]),
];
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
export function Form({
  fields,
  submit,
  button,
  disabled = false,
}: {
  fields: Field[];
  submit: (values: Values) => Promise<unknown>;
  button: string;
  disabled?: boolean;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError("");
    setDone(false);
    setBusy(true);
    try {
      const data = Object.fromEntries(
        [...new FormData(form)]
          .map(([k, v]) => [k, String(v).trim()])
          .filter(([, v]) => v),
      );
      await submit(data);
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="workspace-form"
      onSubmit={send}
      onChange={() => setDone(false)}
    >
      {fields.map((f) => (
        <label key={f.key}>
          {f.label}
          {f.options ? (
            <select name={f.key} defaultValue={f.value} required={!f.optional}>
              {f.options.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          ) : f.type === "textarea" ? (
            <textarea
              name={f.key}
              defaultValue={f.value}
              required={!f.optional}
              rows={3}
            />
          ) : (
            <input
              name={f.key}
              type={f.type || "text"}
              defaultValue={f.value}
              required={!f.optional}
              min={f.min}
              max={f.max}
              step={f.type === "number" ? "any" : undefined}
            />
          )}
          {f.hint && <small>{f.hint}</small>}
        </label>
      ))}
      <button className="btn btn-primary" disabled={disabled || busy}>
        {busy ? "Saving…" : button}
      </button>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {done && <small role="status">Saved</small>}
    </form>
  );
}
function useResource<T>(
  site: number,
  resource: string,
  enabled: boolean,
  params = "",
) {
  return useQuery({
    queryKey: ["workspace", site, resource, params],
    enabled,
    queryFn: () =>
      api<T>(`properties/${site}/workspace/${resource}/?${params}`),
  });
}
export function AccessTools({
  session,
  onAccepted,
}: {
  session: Session;
  onAccepted: () => void;
}) {
  return (
    <div className="workspace-tools">
      <details>
        <summary>Accept a workspace invitation</summary>
        <Form
          fields={[
            { key: "username", label: "Invited username" },
            { key: "token", label: "Invitation code" },
            {
              key: "password",
              label: "Password for a new account",
              type: "password",
              optional: true,
              hint: "Existing users sign in before accepting.",
            },
          ]}
          button="Accept invitation"
          submit={async (v) => {
            await api("invitations/accept/", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-CSRFToken": session.csrf,
              },
              body: JSON.stringify(v),
            });
            onAccepted();
          }}
        />
      </details>
      {session.platform_admin && (
        <details>
          <summary>Connect a workspace</summary>
          <Form
            fields={[
              { key: "workspace", label: "Client workspace" },
              { key: "category", label: "Industry" },
              { key: "site", label: "Verified GSC property" },
              {
                key: "credential",
                label: "Server credential alias",
                value: "default",
              },
              { key: "admin", label: "Workspace admin username" },
            ]}
            button="Connect verified property"
            submit={async (v) => {
              await api("onboard/", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-CSRFToken": session.csrf,
                },
                body: JSON.stringify(v),
              });
              onAccepted();
            }}
          />
        </details>
      )}
    </div>
  );
}

function Conversions({
  site,
  filters,
}: {
  site: number;
  filters: Filters;
}) {
  const params = new URLSearchParams(
    Object.entries(filters).filter(([, value]) => Boolean(value)),
  ).toString();
  const ga4 = useGa4(site, params);
  if (ga4.isLoading) return <p className="panel-body">Loading Analytics…</p>;
  if (ga4.error) return <p className="notice error">{ga4.error.message}</p>;
  if (!ga4.data?.connected) {
    return (
      <article className="panel">
        <div className="panel-head">
          <h2>Organic applications</h2>
        </div>
        <div className="panel-body">
          <p>{ga4.data?.detail || "Google Analytics is not available."}</p>
        </div>
      </article>
    );
  }
  return (
    <>
      <article className="panel">
        <div className="panel-head">
          <h2>Organic applications</h2>
          <span className="badge">{num(ga4.data.applications)}</span>
        </div>
        <div className="panel-body">
          <p>
            {num(ga4.data.sessions)} organic sessions ·{" "}
            {ga4.data.per_session == null
              ? "No application event"
              : `${ga4.data.per_session.toFixed(2)} applications per session`}
            {ga4.data.event ? ` · event ${ga4.data.event}` : ""}.
          </p>
          {ga4.data.detail && <p>{ga4.data.detail}</p>}
        </div>
      </article>
      <Ga4Table report={ga4.data} />
    </>
  );
}

export function Workspace({
  id,
  site,
  session,
  filters,
  apply,
  navigate,
  kpis,
  setKpis,
}: {
  id: string;
  site: Site;
  session: Session;
  filters: Filters;
  apply: (f: Filters) => void;
  navigate: (s: string) => void;
  kpis: string[];
  setKpis: (keys: string[]) => void;
}) {
  const qc = useQueryClient(),
    pk = site.id,
    admin = site.role === "admin",
    write = site.role !== "viewer",
    params = new URLSearchParams(filters).toString();
  const sections = useResource<Section[]>(
    pk,
    "sections",
    id === "sections",
  );
  const comparisons = useResource<Comparison[]>(
    pk,
    "comparisons",
    id === "sections",
    params,
  );
  const views = useResource<Saved[]>(pk, "views", id === "views");
  const health = useResource<Health>(pk, "quality", id === "settings", params);
  const members = useResource<{ name: string; role: string }[]>(
    pk,
    "members",
    id === "settings",
  );
  const audit = useResource<
    {
      created: string;
      event: string;
      actor__username: string;
      details: unknown;
    }[]
  >(pk, "audit", id === "settings" && admin);
  const [invite, setInvite] = useState("");
  const [shared, setShared] = useState("");
  const change = useMutation({
    mutationFn: ({ r, data }: { r: string; data: unknown }) =>
      api<{ id?: number; token?: string; added?: number; total?: number }>(
        `properties/${pk}/workspace/${r}/`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": session.csrf,
          },
          body: JSON.stringify(data),
        },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workspace", pk] });
      qc.invalidateQueries({ queryKey: ["report", pk] });
      qc.invalidateQueries({ queryKey: ["status", pk] });
    },
  });
  const save = (r: string, data: unknown) => change.mutateAsync({ r, data });
  const all = sections.data || [],
    opts = sectionOptions(all);
  const selectScope = (section: number, day?: string) => {
    const next = { ...filters, section: String(section) } as Filters;
    if (day) {
      next.start = day;
      if (!next.end || next.end < day) delete next.end;
    }
    apply(next);
    navigate("overview");
  };
  const errors = [
    sections,
    comparisons,
    views,
    health,
    members,
    audit,
  ].filter((q) => q.isError);
  return (
    <div className="workspace-tools">
      {errors.map((q, i) => (
        <p key={i} className="notice error" role="alert">
          {q.error?.message}
        </p>
      ))}
      {change.error && (
        <p className="notice error" role="alert">
          {change.error.message}
        </p>
      )}
      {id === "conversions" && (
        <Conversions site={site.id} filters={filters} />
      )}
      {id === "sections" && (
        <>
          <Panel title="Section comparisons">
            <p>
              Google Search Console · Active dates and filters · Reported
              page/query rows
            </p>
            {comparisons.data?.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Section",
                        "Clicks",
                        "Impressions",
                        "CTR",
                        "Position",
                        "Click change",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {comparisons.data.map((x) => (
                      <tr key={x.id}>
                        <th>
                          <button
                            className="btn"
                            onClick={() => selectScope(x.id)}
                          >
                            {x.name} · v{x.version}
                          </button>
                        </th>
                        {[
                          x.clicks,
                          x.impressions,
                          x.ctr,
                          x.position,
                          x.change,
                        ].map((v, i) => (
                          <td key={i}>{num(v, 2)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No saved sections for this property.</p>
            )}
          </Panel>
          {write && (
            <Panel title="Define a section">
              <Form
                button="Save section version"
                fields={[
                  {
                    key: "name",
                    label: "Section name",
                    hint: "Reuse a name to save a new version.",
                  },
                  {
                    key: "kind",
                    label: "Membership",
                    options: [
                      ["prefix", "URL prefix"],
                      ["exact", "Exact URL list"],
                      ["regex", "URL regex"],
                      ["cohort", "Frozen tagged cohort"],
                    ],
                  },
                  {
                    key: "definition",
                    label: "URL rule or list",
                    type: "textarea",
                    hint: "For a cohort, paste the launch manifest with one full URL per line.",
                  },
                  {
                    key: "parent",
                    label: "Parent section",
                    optional: true,
                    options: sectionOptions(all, "No parent"),
                  },
                ]}
                submit={(v) => save("sections", v)}
              />
            </Panel>
          )}
          <Panel title="Section versions">
            {all.map((x) => (
              <details key={x.id}>
                <summary>
                  {x.name} · v{x.version} · {x.kind}
                </summary>
                <pre>{x.definition}</pre>
                <button className="btn" onClick={() => selectScope(x.id)}>
                  Open scoped dashboard
                </button>
              </details>
            ))}
          </Panel>
        </>
      )}
      {id === "views" && (
        <>
          <Panel title="Saved filtered views">
            {views.data?.map((v) => (
              <article className="action-card" key={v.id}>
                <strong>{v.name}</strong>
                <p>
                  {v.module} · {v.audience} · {v.filters.start} –{" "}
                  {v.filters.end}
                </p>
                <button
                  className="btn"
                  onClick={() => {
                    apply(
                      Object.fromEntries(
                        Object.entries(v.filters).map(([k, val]) => [
                          k,
                          String(val),
                        ]),
                      ),
                    );
                    setKpis(v.kpis);
                    navigate(v.module);
                  }}
                >
                  Open view
                </button>{" "}
                <button
                  className="btn"
                  onClick={() => {
                    const u = new URL(location.origin);
                    u.searchParams.set("property", String(pk));
                    u.searchParams.set("view", String(v.id));
                    setShared(u.href);
                  }}
                >
                  Share link
                </button>
              </article>
            ))}
            {shared && (
              <input
                aria-label="Shareable view link"
                readOnly
                value={shared}
                onFocus={(e) => e.target.select()}
              />
            )}
          </Panel>
          {write && (
            <Panel title="Save this selection">
              <Form
                fields={[
                  { key: "name", label: "View name" },
                  {
                    key: "module",
                    label: "Report",
                    options: choices(
                      "overview",
                      "keywords",
                      "pages",
                      "market",
                      "opportunities",
                      "forecast",
                      "alerts",
                    ),
                  },
                  {
                    key: "audience",
                    label: "Intended audience",
                    options: choices("all", "analyst", "viewer", "admin"),
                  },
                  {
                    key: "kpis",
                    label: "Ordered KPI names",
                    value: kpis.join(", "),
                    hint: "Choose clicks, impressions, ctr or position, separated by commas.",
                  },
                ]}
                button="Save view"
                submit={async (v) => {
                  const keys = v.kpis.split(",").map((s) => s.trim());
                  await save("views", { ...v, kpis: keys, filters });
                  setKpis(keys);
                }}
              />
            </Panel>
          )}
        </>
      )}
      {id === "settings" && (
        <>
          <Panel title="Source health">
            {health.data && (
              <>
                <p>
                  Google Search Console · {filters.search_type || site.types[0]}{" "}
                  · Pacific time · Latest stored{" "}
                  {health.data.latest || "unavailable"} · Expected through{" "}
                  {health.data.expected}
                </p>
                <p>
                  Preliminary dates (Google may still revise) ·{" "}
                  {health.data.preliminary?.join(", ") || "None in selection"}
                </p>
                <p>
                  {health.data.stale ? "Source is stale" : "Source is current"}{" "}
                  · {health.data.capped} capped detail days
                </p>
                <p>
                  Missing dates ·{" "}
                  {health.data.missing.join(", ") || "None in selection"}
                </p>
                <p>
                  Property clicks {num(health.data.property_clicks)} · Reported
                  detail clicks {num(health.data.detail_clicks)}.
                  Privacy-filtered queries, row limits and aggregation affect
                  reconciliation.
                </p>
                {health.data.runs.map((r, i) => (
                  <p key={i}>
                    {stamp(r.created)} · {r.status} {r.message}
                  </p>
                ))}
              </>
            )}
            {admin && (
              <details>
                <summary>Backfill source dates</summary>
                <Form
                  fields={[
                    { key: "start", label: "From", type: "date" },
                    { key: "end", label: "Through", type: "date" },
                  ]}
                  button="Queue backfill"
                  submit={(v) => save("backfill", v)}
                />
              </details>
            )}
          </Panel>
          <Panel title="Workspace access">
            <p>
              {site.client} · {site.category} · Your role is {site.role}
            </p>
            {members.data?.map((m) => (
              <p key={m.name}>
                {m.name} · {m.role}
              </p>
            ))}
            {admin && (
              <>
                <details>
                  <summary>Invite a user</summary>
                  <Form
                    fields={[
                      { key: "username", label: "Invited username" },
                      {
                        key: "role",
                        label: "Role",
                        options: choices("viewer", "analyst", "admin"),
                      },
                    ]}
                    button="Create invitation"
                    submit={async (v) => {
                      const r = await save("invitations", v);
                      setInvite(r.token || "");
                    }}
                  />
                  {invite && (
                    <label>
                      One-time invitation code
                      <input
                        readOnly
                        value={invite}
                        onFocus={(e) => e.target.select()}
                      />
                    </label>
                  )}
                </details>
                <details>
                  <summary>Change a role</summary>
                  <Form
                    fields={[
                      {
                        key: "username",
                        label: "Workspace member",
                        options: (members.data || []).map((m) => [
                          m.name,
                          m.name,
                        ]),
                      },
                      {
                        key: "role",
                        label: "Role",
                        options: choices("viewer", "analyst", "admin"),
                      },
                    ]}
                    button="Save role"
                    submit={(v) => save("roles", v)}
                  />
                </details>
              </>
            )}
            <AccessTools
              session={session}
              onAccepted={() => location.reload()}
            />
          </Panel>
          {admin && (
            <Panel title="Audit history">
              {audit.data?.map((a, i) => (
                <details key={i}>
                  <summary>
                    {a.event} · {a.actor__username || "Scheduler"} ·{" "}
                    {stamp(a.created)}
                  </summary>
                  <pre>{JSON.stringify(a.details, null, 2)}</pre>
                </details>
              ))}
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
export function LaunchMetrics({ site, id }: { site: number; id: number }) {
  const [open, setOpen] = useState(false);
  type Window = {
    start: string;
    end: string;
    complete: number;
    days: number;
    clicks: number | null;
    queries: number | null;
    visible_pages: number | null;
  };
  const q = useResource<{
    through: string;
    groups: {
      name: string;
      version: number;
      members: number;
      before: Window;
      after: Window;
    }[];
  }>(site, "launch", open, "id=" + id);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Launch impact and control</summary>
      {q.error && <p role="alert">{q.error.message}</p>}
      {q.data?.groups.map((r) => (
        <div key={r.name + r.version}>
          <h4>
            {r.name} · {r.members} frozen URLs
          </h4>
          {[r.before, r.after].map((w) => (
            <p key={w.start}>
              {w.start} – {w.end} · {w.complete}/{w.days} synced days ·{" "}
              {num(w.clicks)} clicks · {num(w.queries)} reported queries ·{" "}
              {num(w.visible_pages)} URLs with impressions
            </p>
          ))}
        </div>
      ))}
      <small>
        Visible URLs have reported search impressions. URL Inspection provides
        separate indexation evidence.
      </small>
    </details>
  );
}
