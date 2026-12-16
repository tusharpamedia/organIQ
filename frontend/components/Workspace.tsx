"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  askOrganiq,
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
type Rule = {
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
};
type Event = {
  id: number;
  rule__name: string;
  rule__severity: string;
  first_day: string;
  last_day: string;
  status: string;
  owner: string;
  reason: string;
  evidence: { day: string; value: number; baseline: number }[];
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
type Brief = {
  day?: string;
  generated?: string;
  data_through?: string;
  stale: boolean;
  metrics?: { clicks: number };
  baseline_clicks: number | null;
  alerts: Event[];
  initiatives: Note[];
  next_actions: string[];
  false_positives: { rule__name: string; reason: string }[];
};
type Saved = {
  audience: string;
  id: number;
  name: string;
  module: string;
  filters: Record<string, string | number>;
  kpis: string[];
};
type Review = {
  id: number;
  case_id: number;
  case__question: string;
  verdict: string;
  cause: string;
  action: string;
  owner: string;
  outcome: string;
  evaluate_on: string;
  action_date: string;
  actor__username: string;
  created: string;
};
type Answer = {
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
type Case = {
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
const dayNow = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
function Form({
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
    refetchInterval: (q) =>
      resource === "cases" &&
      (q.state.data as Case[] | undefined)?.some((c) =>
        ["queued", "running"].includes(c.status),
      )
        ? 3000
        : false,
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

export function Morning({
  site,
  navigate,
}: {
  site: number;
  navigate: (id: string) => void;
}) {
  const q = useResource<Brief>(site, "brief", true);
  if (q.error) return <p role="alert">{q.error.message}</p>;
  if (!q.data?.day)
    return (
      <section className="panel">
        <h2>Morning brief</h2>
        <p>
          {q.isLoading
            ? "Loading priorities…"
            : "The first scheduled brief is pending."}
        </p>
        <button className="btn" onClick={() => navigate("monitor")}>
          Open monitoring
        </button>
      </section>
    );
  const b = q.data;
  return (
    <Panel title="Morning brief">
      <p>
        GSC through {b.data_through || "awaiting sync"} · Prepared{" "}
        {stamp(b.generated)}
      </p>
      {b.stale && (
        <p className="notice">
          The source is behind its expected date. Check freshness before
          investigating movement.
        </p>
      )}
      {b.metrics && (
        <p>
          <strong>{num(b.metrics.clicks)} clicks</strong> on the latest source
          day · Prior four matching weekdays averaged{" "}
          {num(b.baseline_clicks, 1)}.
        </p>
      )}
      {b.alerts?.length ? (
        <ul>
          {b.alerts.slice(0, 4).map((x) => (
            <li key={x.id}>
              <strong>{x.rule__severity}</strong> · {x.rule__name} ·{" "}
              {x.owner || "Unassigned"}
            </li>
          ))}
        </ul>
      ) : (
        <p>No open rule alerts in this brief.</p>
      )}
      {b.next_actions?.map((x) => (
        <p key={x}>{x}</p>
      ))}
      {b.false_positives?.map((x, i) => (
        <small key={i}>
          {x.rule__name} · Dismissed because {x.reason}
        </small>
      ))}
      <button className="btn" onClick={() => navigate("monitor")}>
        Review monitoring
      </button>
    </Panel>
  );
}

export function Contributions({
  site,
  params,
}: {
  site: number;
  params: string;
}) {
  const q = useResource<Comparison[]>(site, "comparisons", true, params);
  if (!q.data?.length) return null;
  return (
    <Panel title="Sections driving change">
      <p>Observed detail rows · Sections may overlap.</p>
      <div className="simple-list">
        {q.data.slice(0, 5).map((x) => (
          <div key={x.id}>
            <span>{x.name}</span>
            <strong>{num(x.change, 1)} click change</strong>
          </div>
        ))}
      </div>
    </Panel>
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
    ["sections", "initiatives", "monitor", "investigations"].includes(id),
  );
  const comparisons = useResource<Comparison[]>(
    pk,
    "comparisons",
    id === "sections",
    params,
  );
  const notes = useResource<Note[]>(pk, "annotations", id === "initiatives");
  const rules = useResource<Rule[]>(pk, "rules", id === "monitor");
  const events = useResource<Event[]>(
    pk,
    "alerts",
    id === "monitor" || id === "investigations",
  );
  const cases = useResource<Case[]>(
    pk,
    "cases",
    id === "investigations" || id === "brain",
  );
  const reviews = useResource<Review[]>(pk, "reviews", id === "brain");
  const views = useResource<Saved[]>(pk, "views", id === "views");
  const health = useResource<Health>(pk, "quality", id === "settings", params);
  const members = useResource<{ name: string; role: string }[]>(
    pk,
    "members",
    ["settings", "investigations", "monitor", "brain"].includes(id),
  );
  const audit = useResource<
    {
      created: string;
      event: string;
      actor__username: string;
      details: unknown;
    }[]
  >(pk, "audit", id === "settings" && admin);
  const [imported, setImported] = useState("");
  const [invite, setInvite] = useState("");
  const [opened, setOpened] = useState<number | null>(null);
  const [alertId, setAlertId] = useState("");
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
  const owner: Field = {
    key: "owner",
    label: "Action owner",
    optional: true,
    options: [
      ["", "Unassigned"],
      ...(members.data || []).map((x): Option => [x.name, x.name]),
    ],
  };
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
    notes,
    rules,
    events,
    cases,
    reviews,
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
      {id === "health" && (
        <article className="panel">
          <div className="panel-head">
            <h2>Crawl, indexing, and Core Web Vitals</h2>
          </div>
          <div className="panel-body">
            <p>
              The daily view can show Googlebot errors, soft 404s, sitemap
              failures, and mobile LCP, INP, and CLS once those sources are
              connected. Search Console does not include server logs or Chrome
              UX Report field data.
            </p>
            <p className="muted">
              No sample numbers are shown. Connect the source before using this
              page in a review.
            </p>
          </div>
        </article>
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
      {id === "initiatives" && (
        <>
          <Panel title="Launches and annotations">
            {write && (
              <>
                <button
                  disabled={change.isPending}
                  className="btn"
                  onClick={async () => {
                    try {
                      const r = await save("sitemaps", {});
                      setImported(
                        "Added " +
                          r.added +
                          " dated events from " +
                          r.total +
                          " submitted sitemaps.",
                      );
                    } catch {}
                  }}
                >
                  Import GSC sitemap submissions
                </button>
                {imported && <p role="status">{imported}</p>}
              </>
            )}
            {(notes.data || []).length === 0 && <p>No recorded events.</p>}
            {notes.data?.map((n) => (
              <article className="action-card" key={n.id}>
                <small>
                  {n.day} · {n.kind}
                </small>
                <h3>{n.title}</h3>
                <p>{n.note}</p>
                {n.section_id && (
                  <button
                    className="btn"
                    onClick={() => selectScope(n.section_id!, n.day)}
                  >
                    Launch dashboard
                  </button>
                )}{" "}
                {n.control_id && (
                  <button
                    className="btn"
                    onClick={() => selectScope(n.control_id!, n.day)}
                  >
                    Comparison cohort
                  </button>
                )}
                {n.kind === "initiative" && (
                  <>
                    <LaunchMetrics site={pk} id={n.id} />
                    <p>{n.outcome || "Outcome pending"}</p>
                    {write && (
                      <details>
                        <summary>Record outcome</summary>
                        <Form
                          fields={[
                            {
                              key: "outcome",
                              label: "Observed outcome",
                              type: "textarea",
                            },
                          ]}
                          button="Save outcome"
                          submit={(v) => save("outcomes", { ...v, id: n.id })}
                        />
                      </details>
                    )}
                  </>
                )}
              </article>
            ))}
          </Panel>
          {write && (
            <Panel title="Add an event">
              <Form
                fields={[
                  { key: "title", label: "Event or initiative name" },
                  { key: "day", label: "Source date (Pacific)", type: "date" },
                  {
                    key: "kind",
                    label: "Event type",
                    options: choices(
                      "release",
                      "sitemap",
                      "content",
                      "experiment",
                      "initiative",
                      "note",
                    ),
                  },
                  {
                    key: "section",
                    label: "Affected section or launch cohort",
                    optional: true,
                    options: opts,
                  },
                  {
                    key: "control",
                    label: "Comparison cohort",
                    optional: true,
                    options: sectionOptions(
                      all.filter((x) => x.kind === "cohort"),
                      "None",
                    ),
                  },
                  {
                    key: "note",
                    label: "Release context or initiative goal",
                    type: "textarea",
                    optional: true,
                  },
                ]}
                button="Add to timeline"
                submit={(v) => save("annotations", v)}
              />
            </Panel>
          )}
        </>
      )}
      {id === "monitor" && (
        <>
          <Morning site={pk} navigate={navigate} />
          {write && (
            <button
              className="btn"
              disabled={change.isPending}
              onClick={() => change.mutate({ r: "evaluate", data: {} })}
            >
              Evaluate rules and refresh brief
            </button>
          )}
          <Panel title="Alert history">
            {!events.data?.length && <p>No configured rule has fired.</p>}
            {events.data?.map((e) => (
              <article className="action-card" key={e.id}>
                <h3>{e.rule__name}</h3>
                <p>
                  {e.rule__severity} · {e.status} · {e.first_day} – {e.last_day}{" "}
                  · {e.owner || "Unassigned"}
                </p>
                {e.evidence.map((x) => (
                  <p key={x.day}>
                    {x.day} · {num(x.value, 2)} observed · {num(x.baseline, 2)}{" "}
                    weekday baseline
                  </p>
                ))}
                {e.reason && <p>{e.reason}</p>}
                {write && (
                  <>
                    <button
                      className="btn"
                      onClick={() => {
                        setAlertId(String(e.id));
                        navigate("investigations");
                      }}
                    >
                      Investigate alert
                    </button>
                    <details>
                      <summary>Update alert</summary>
                      <Form
                        fields={[
                          {
                            key: "status",
                            label: "Status",
                            options: choices(
                              "open",
                              "dismissed",
                              "snoozed",
                              "resolved",
                            ),
                            value: e.status,
                          },
                          { ...owner, value: e.owner },
                          {
                            key: "reason",
                            label: "What happened (required to dismiss or resolve)",
                            optional: true,
                          },
                          {
                            key: "snooze_until",
                            label: "Snooze until",
                            type: "date",
                            optional: true,
                          },
                        ]}
                        button="Update"
                        submit={(v) =>
                          save("alerts", {
                            ...v,
                            id: e.id,
                            owner: v.owner || "",
                          })
                        }
                      />
                    </details>
                  </>
                )}
              </article>
            ))}
          </Panel>
          <Panel title="Monitoring rules">
            {rules.data?.map((r) => (
              <div className="action-card" key={r.id}>
                <strong>{r.name}</strong>
                <p>
                  {r.metric} · {r.severity} · Minimum change {r.absolute} and{" "}
                  {r.relative}% across {r.persistence} day(s) · Minimum baseline
                  impressions {r.min_volume} ·{" "}
                  {r.enabled ? "Enabled" : "Paused"}
                </p>
                {write && (
                  <button
                    className="btn"
                    onClick={() =>
                      change.mutate({
                        r: "toggle-rule",
                        data: { id: r.id, enabled: !r.enabled },
                      })
                    }
                  >
                    {r.enabled ? "Pause rule" : "Enable rule"}
                  </button>
                )}
              </div>
            ))}
            {write && (
              <Form
                fields={[
                  { key: "name", label: "Rule name" },
                  {
                    key: "metric",
                    label: "Metric",
                    options: choices(
                      "clicks",
                      "ctr",
                      "position",
                      "impressions",
                    ),
                  },
                  {
                    key: "section",
                    label: "Scope",
                    optional: true,
                    options: opts,
                  },
                  {
                    key: "absolute",
                    label: "Minimum absolute loss (CTR in points)",
                    type: "number",
                    min: 0,
                    value: "10",
                  },
                  {
                    key: "relative",
                    label: "Minimum relative loss (%)",
                    type: "number",
                    min: 0,
                    value: "8",
                  },
                  {
                    key: "min_volume",
                    label: "Minimum average baseline impressions",
                    type: "number",
                    min: 1,
                    value: "100",
                  },
                  {
                    key: "persistence",
                    label: "Consecutive days",
                    type: "number",
                    min: 1,
                    max: 7,
                    value: "2",
                  },
                  {
                    key: "severity",
                    label: "Severity",
                    options: choices("medium", "high", "low"),
                  },
                ]}
                button="Create rule"
                submit={(v) => save("rules", v)}
              />
            )}
          </Panel>
        </>
      )}
      {id === "investigations" && !askOrganiq && (
        <article className="panel">
          <div className="panel-head">
            <h2>Ask organIQ</h2>
          </div>
          <div className="panel-body">
            <p>The chatbot is turned off for now.</p>
          </div>
        </article>
      )}
      {id === "investigations" && askOrganiq && (
        <>
          {write && (
            <Panel title="Ask organIQ">
              <Form
                fields={[
                  {
                    key: "question",
                    label: "Question about this property",
                    type: "textarea",
                    hint: "Uses the active report filters. Mention a saved section, device or matching weekdays to narrow the investigation.",
                  },
                  {
                    key: "playbook",
                    label: "Investigation playbook",
                    options: [
                      ["auto", "Select from question"],
                      ["clicks", "Click decline"],
                      ["ctr", "CTR decline"],
                      ["position", "Ranking change"],
                      ["launch", "Section launch"],
                      ["discovery", "Discovery and indexation"],
                    ],
                  },
                  {
                    key: "alert",
                    label: "Related alert",
                    optional: true,
                    value: alertId,
                    options: [
                      ["", "No linked alert"],
                      ...(events.data || []).map((e): Option => [
                        String(e.id),
                        e.rule__name,
                      ]),
                    ],
                  },
                  { ...owner },
                  {
                    key: "engine",
                    label: "Analysis",
                    options: [
                      ["local", "Calculated evidence and playbook"],
                      ["sonnet", "Ask Claude Sonnet 5"],
                    ],
                    hint: "Ask Claude sends this question, scoped GSC evidence including page/query names, relevant notes and reviewed cases to Anthropic.",
                  },
                ]}
                button="Run investigation"
                submit={async (v) => {
                  const { engine, ...data } = v;
                  const out = await save("cases", {
                    ...data,
                    filters,
                    ask_sonnet: engine === "sonnet",
                  });
                  setOpened(out.id || null);
                }}
              />
            </Panel>
          )}
          <Panel title="Saved investigations">
            {!cases.data?.length && <p>No saved investigations.</p>}
            {cases.data?.map((c) => (
              <details
                key={c.id}
                open={opened === c.id}
                onToggle={(e) => {
                  if (e.currentTarget.open) setOpened(c.id);
                }}
              >
                <summary>
                  {c.question} · {c.status}
                </summary>
                <p>
                  {c.playbook} · {c.actor__username} · {stamp(c.created)} ·{" "}
                  {c.owner || "Unassigned"}
                </p>
                {c.message && <p>{c.message}</p>}
                {c.status === "ready" && <CaseAnswer a={c.answer} />}
              </details>
            ))}
          </Panel>
        </>
      )}
      {id === "brain" && (
        <>
          <Panel title="Reviewed website learnings">
            {!reviews.data?.length && (
              <p>No specialist verdicts have been recorded.</p>
            )}
            {reviews.data?.map((r) => (
              <article className="action-card" key={r.id}>
                <h3>{r.case__question}</h3>
                <p>
                  {r.verdict} · {r.actor__username} · {stamp(r.created)}
                </p>
                {r.cause && (
                  <p>
                    {r.verdict === "confirmed"
                      ? "Confirmed cause"
                      : "Analyst note"}{" "}
                    · {r.cause}
                  </p>
                )}
                <p>
                  {r.action} · {r.owner || "Unassigned"} · Evaluate{" "}
                  {r.evaluate_on}
                </p>
                {r.outcome && <p>{r.outcome}</p>}
              </article>
            ))}
          </Panel>
          {write && cases.data?.some((c) => c.status === "ready") && (
            <Panel title="Review a finding">
              <Form
                fields={[
                  {
                    key: "case",
                    label: "Investigation",
                    options: cases.data
                      .filter((c) => c.status === "ready")
                      .map((c) => [String(c.id), c.question]),
                  },
                  {
                    key: "verdict",
                    label: "Verdict",
                    options: choices("uncertain", "confirmed", "rejected"),
                  },
                  {
                    key: "cause",
                    label: "Verified cause or reviewer note",
                    optional: true,
                    type: "textarea",
                  },
                  { key: "action", label: "Action or correction" },
                  owner,
                  {
                    key: "action_date",
                    label: "Action date",
                    type: "date",
                    value: dayNow(),
                  },
                  {
                    key: "evaluate_on",
                    label: "Evaluate outcome on",
                    type: "date",
                  },
                  { key: "outcome", label: "Observed result", optional: true },
                ]}
                button="Record reviewed learning"
                submit={(v) => save("reviews", v)}
              />
            </Panel>
          )}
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
function CaseAnswer({ a }: { a: Answer }) {
  return (
    <div className="case-answer">
      <p>
        {a.source} · {a.start} – {a.end} · Confidence {a.confidence}
      </p>
      <p>
        Scope ·{" "}
        {Object.entries(a.filters)
          .filter(([k, v]) => v && k !== "ask_sonnet")
          .map(([k, v]) => k + " " + v)
          .join(" · ")}
      </p>
      <p>
        Comparison windows ·{" "}
        {a.windows.map((w) => w.join(" – ")).join(" / ") || "None"}
      </p>
      <div className="simple-list">
        {Object.entries(a.metrics).map(([k, v]) => (
          <div key={k}>
            <span>{k}</span>
            <strong>
              {num(v, 2)} · change {num(a.changes[k], 2)}
            </strong>
          </div>
        ))}
      </div>
      <p>
        <b>Possible explanation</b> · {a.hypothesis}
      </p>
      <p>
        <b>Next check</b> · {a.next_check}
      </p>
      {a.findings?.map((f, i) => (
        <p key={i}>
          {f.observation} {f.next_check} · Evidence {f.fact}{" "}
          {num(a.metrics[f.fact], 2)}
        </p>
      ))}
      {Object.entries(a.groups).map(([k, rows]) => (
        <details key={k}>
          <summary>Affected {k === "keyword" ? "queries" : k + "s"}</summary>
          {rows.map((r) => (
            <p key={r.name}>
              {r.name} · {num(r.clicks)} clicks · {num(r.impressions)}{" "}
              impressions · {a.group_metric || "clicks"} change{" "}
              {num(r.change, 2)}
            </p>
          ))}
        </details>
      ))}
      {a.launches?.map((l, i) => (
        <div key={i}>
          <strong>{l.title}</strong>
          {l.groups.map((g) => (
            <p key={g.name}>
              {g.name} · Before {num(g.before.clicks)} clicks · After{" "}
              {num(g.after.clicks)} clicks
            </p>
          ))}
        </div>
      ))}
      {a.annotations.map((n) => (
        <p key={n.id}>
          {n.day} · {n.title} · {n.note}
        </p>
      ))}
      {a.reviewed_cases.map((r) => (
        <p key={r.case}>
          Reviewed case #{r.case} · {r.verdict} · {r.cause || r.outcome}
        </p>
      ))}
      {a.missing.map((m) => (
        <p className="muted" key={m}>
          {m}
        </p>
      ))}
    </div>
  );
}

function LaunchMetrics({ site, id }: { site: number; id: number }) {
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
