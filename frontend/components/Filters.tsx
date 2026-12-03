"use client";
import { useState } from "react";
import { CalendarDays, SlidersHorizontal, Globe2 } from "lucide-react";
import type { Filters, Site } from "../lib/data";
export default function FilterBar({
  sites,
  site,
  setSite,
  values,
  apply,
}: {
  sites: Site[];
  site: Site;
  setSite: (id: number) => void;
  values: Filters;
  apply: (f: Filters) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Filters>(values);
  const [error, setError] = useState("");
  const change = (k: string, v: string) => setDraft({ ...draft, [k]: v });
  return (
    <div className="filter-box">
      <div className="filter-line">
        <label className="select-group">
          <Globe2 size={16} />
          <select
            aria-label="Client and website property"
            value={site.id}
            onChange={(e) => setSite(Number(e.target.value))}
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.client} · {s.site}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn"
          onClick={() => {
            setDraft(values);
            setOpen(!open);
          }}
        >
          <CalendarDays size={16} />
          {values.start || values.end ? "Custom dates" : "Latest 28 days"}
        </button>
        <button
          className="btn"
          aria-expanded={open}
          onClick={() => {
            setDraft(values);
            setOpen(!open);
          }}
        >
          <SlidersHorizontal size={16} />
          Filters
          {Object.keys(values).length > 0
            ? " · " + Object.keys(values).length
            : ""}
        </button>
      </div>
      {open && (
        <form
          className="filter-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              (draft.start && !draft.end) ||
              (!draft.start && draft.end) ||
              draft.start > draft.end
            ) {
              setError("Choose a start and end date in chronological order.");
              return;
            }
            setError("");
            apply(
              Object.fromEntries(Object.entries(draft).filter(([, v]) => v)),
            );
            setOpen(false);
          }}
        >
          {(["start", "end"] as const).map((k) => (
            <label key={k}>
              {k === "start" ? "From" : "Through"}
              <input
                type="date"
                value={draft[k] || ""}
                onChange={(e) => change(k, e.target.value)}
              />
            </label>
          ))}
          {Object.entries({
            comparison: [
              ["previous", "Previous period"],
              ["year", "52 weeks earlier"],
              ["none", "No comparison"],
            ],
            device: [
              ["", "All devices"],
              ["desktop", "Desktop"],
              ["mobile", "Mobile"],
              ["tablet", "Tablet"],
            ],
            brand: [
              ["all", "All searches"],
              ...(site.brand
                ? [
                    ["branded", "Branded"],
                    ["non-branded", "Non-branded"],
                  ]
                : []),
            ],
            search_type: site.types.map((s) => [s, s]),
          }).map(([k, options]) => (
            <label key={k}>
              {
                {
                  comparison: "Compare with",
                  device: "Device",
                  brand: "Brand",
                  search_type: "Search type",
                }[k]
              }
              <select
                value={draft[k] || options[0][0]}
                onChange={(e) => change(k, e.target.value)}
              >
                {options.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {Object.entries({
            country: "Country (3-letter code)",
            keyword: "Query contains",
            landing: "Page URL contains",
          }).map(([k, l]) => (
            <label key={k}>
              {l}
              <input
                value={draft[k] || ""}
                maxLength={k === "country" ? 3 : 300}
                pattern={k === "country" ? "[A-Za-z]{3}" : undefined}
                onChange={(e) => change(k, e.target.value)}
              />
            </label>
          ))}
          <div className="filter-submit">
            <button className="btn btn-primary">Apply filters</button>
            <button
              className="btn"
              type="button"
              onClick={() => {
                apply({});
                setDraft({});
                setOpen(false);
              }}
            >
              Reset
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}
