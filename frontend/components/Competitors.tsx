"use client";
import { useState, type ReactNode } from "react";
import { type Report, type Site } from "../lib/data";
import {
  Card,
  Chip,
  Empty,
  Lbl,
  NotConnected,
  Page,
  Row,
  compact,
  day,
  share,
  signed,
  tone,
  whole,
} from "./ui";

const COLORS = ["#2563EB", "#7C3AED", "#0F766E", "#C2410C", "#94A3B8"];
const cols =
  "minmax(0,1.3fr) minmax(0,1.2fr) minmax(0,.9fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1.1fr) minmax(0,2fr)";
const matchCols = "minmax(0,1.4fr) repeat(4,minmax(0,1fr))";

function Mini({ label, value, children }: { label: string; value: ReactNode; children: ReactNode }) {
  return (
    <div className="dq-pop" style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 10, padding: 14 }}>
      <Lbl>{label}</Lbl>
      <div style={{ fontSize: 24, fontWeight: 700, marginTop: 6 }}>{value}</div>
      <div className="dq-note">{children}</div>
    </div>
  );
}

export function Competitors({
  r,
  site,
  tools,
  notices,
}: {
  r: Report;
  site: Site;
  tools: ReactNode;
  notices?: ReactNode;
}) {
  const m = r.market;
  const [picked, setPicked] = useState("");
  const brand = site.brand || "this site";
  const india = m?.regions[0];
  const entities = [...(india?.entities || [])].sort((a, b) => (b.share_pct || 0) - (a.share_pct || 0));
  const color = (name: string) => COLORS[Math.max(0, entities.findIndex((e) => e.name === name)) % COLORS.length];
  const others = (m?.regions || []).slice(1, 3);
  const own = m?.matches.find((x) => x.keyword.toLowerCase() === brand.toLowerCase());
  // Scale the selected days of Search Console impressions to a 30-day month.
  const monthly = own?.impressions ? (own.impressions * 30) / r.days : null;
  const ratio = monthly && own?.demand ? own.demand / monthly : null;
  const head = (
    <>
      <Chip tone="grey">Share of Search</Chip>
      <Chip tone="outline">Semrush · not connected</Chip>
      <Chip tone="outline">Similarweb · not connected</Chip>
      {tools}
    </>
  );
  if (!m?.captured || !india)
    return (
      <Page title="Competitors" actions={head} notices={notices}>
        <Card>
          <Empty>
            No Share of Search snapshot is stored for this property yet. Refresh
            data to capture one.
          </Empty>
        </Card>
      </Page>
    );
  return (
    <Page
      title="Competitors"
      sub={
        <>
          How much India searches for {brand} and the brands you watch (Share
          of Search), checked against what {brand} really earns in Search
          Console. Competitor rankings, traffic and AI answers need Semrush and
          Similarweb, which are not connected.
        </>
      }
      actions={head}
      notices={notices}
    >
      <div className="dq-chips dq-reveal">
        <span className="dq-note" style={{ marginRight: 4 }}>
          Watching
        </span>
        <Chip tone={picked ? "outline" : "dark"} onClick={() => setPicked("")}>
          All {entities.length}
        </Chip>
        {entities.map((e) => (
          <Chip key={e.name} tone={picked === e.name ? "dark" : "outline"} onClick={() => setPicked(e.name)}>
            {e.name}
          </Chip>
        ))}
      </div>

      <Card label="How far to trust the numbers" style={{ borderColor: "#BBF7D0", background: "#FBFEFC", padding: 22 }}>
        <div className="dq-between">
          <h2>How far to trust these numbers</h2>
          <span className="dq-note">
            The estimate for “{brand}” vs {brand}’s own Search Console data
          </span>
        </div>
        <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", marginTop: 14 }}>
          <Mini label="Volume estimate vs actual" value={ratio ? `${ratio.toFixed(2)}× actual` : "—"}>
            {ratio
              ? `${compact(own!.demand)} searches a month estimated for “${own!.keyword}” vs ${compact(monthly)} impressions a month in Search Console. Read shares as relative sizes.`
              : `No exact “${brand}” query row to compare with.`}
          </Mini>
          <Mini label="Latest snapshot" value={day(m.captured)}>
            {m.previous_captured
              ? `Previous comparable snapshot: ${day(m.previous_captured)}.`
              : "No earlier comparable snapshot to measure change."}{" "}
            {m.period ? `Period: ${m.period}.` : ""}
          </Mini>
          <Mini label="Search seed" value={<span style={{ fontSize: 18 }}>{m.seed || m.category || "—"}</span>}>
            Brand names are matched to searches in this category across India
            {others.length ? ` and ${others.map((o) => o.name).join(", ")}` : ""}.
          </Mini>
          <div className="dq-pop" style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 10, padding: 14 }}>
            <Lbl>Used for</Lbl>
            <div style={{ fontSize: 14, marginTop: 6, lineHeight: 1.5 }}>
              Brand demand and share: <b>Share of Search</b>
              <br />
              Your clicks and positions: <b>Search Console</b>
              <br />
              Rankings, traffic, AI answers: <b>not connected</b>
            </div>
          </div>
        </div>
      </Card>

      <Card label="Market at a glance" style={{ padding: 22 }}>
        <h2 style={{ marginBottom: 4 }}>
          Market at a glance · India · {m.period || `snapshot of ${day(m.captured)}`}
        </h2>
        <div className="dq-rows">
          <div style={{ minWidth: 1000 }}>
            <Row head cols={cols}>
              <span>Brand</span>
              <span>Searches / mo (estimate)</span>
              <span>Share of search</span>
              <span>Change since {m.previous_captured ? day(m.previous_captured) : "last"}</span>
              {[0, 1].map((i) => (
                <span key={i}>{others[i] ? `${others[i].name} share` : "—"}</span>
              ))}
              <span>Seed keyword · {brand} in Search Console</span>
            </Row>
            {entities
              .filter((e) => !picked || e.name === picked)
              .map((e) => {
                const move =
                  e.share_pct != null && e.previous_share != null ? e.share_pct - e.previous_share : null;
                const seen = m.matches.find((x) => x.keyword === e.keyword_used);
                return (
                  <div key={e.name} style={e.is_brand ? { background: "#F9FAFB" } : undefined}>
                    <Row cols={cols}>
                      <span style={{ fontWeight: e.is_brand ? 700 : 600 }}>
                        {e.name}
                        {e.is_brand ? " (you)" : ""}
                      </span>
                      <span className="dq-num">{compact(e.tagged_volume)}</span>
                      <span className={"dq-num" + (e.is_brand ? " dq-strong" : "")}>{share(e.share_pct)}</span>
                      <span className={"dq-num dq-strong " + tone(move)}>
                        {move == null ? "—" : move === 0 ? "No change" : signed(move, 1) + " pts"}
                      </span>
                      {[0, 1].map((i) => (
                        <span key={i} className="dq-num">
                          {share(others[i]?.entities.find((x) => x.name === e.name)?.share_pct)}
                        </span>
                      ))}
                      <span>
                        “{e.keyword_used || "—"}”
                        {seen?.impressions != null
                          ? ` · position ${seen.position?.toFixed(1)} · ${whole(seen.clicks)} clicks`
                          : " · not reported"}
                      </span>
                    </Row>
                  </div>
                );
              })}
          </div>
        </div>
      </Card>

      <Card label="Sections that took off at competitors" style={{ padding: 22 }}>
        <div className="dq-between" style={{ marginBottom: 12 }}>
          <h2>Sections that took off at competitors · last 4 weeks</h2>
          <span className="dq-note">Folders with the biggest ranking gains (Semrush)</span>
        </div>
        <NotConnected source="Semrush">
          Once connected, each move shows what changed on the competitor’s
          pages, whether a Google update or their own change explains it, and
          what it means for {brand}. No sample numbers are shown.
        </NotConnected>
      </Card>

      <div className="dq-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,440px),1fr))", gap: 16 }}>
        <Card label="Share of search by region" style={{ padding: 22 }}>
          <h2>Who people search for, by region</h2>
          <p className="dq-lede" style={{ color: "#4B5563", marginBottom: 14 }}>
            Share of brand searches in each region of the latest snapshot.
          </p>
          <div style={{ display: "grid", gap: 12 }}>
            {m.regions.map((region) => (
              <div key={region.name}>
                <div className="dq-between dq-note" style={{ marginBottom: 4 }}>
                  <b style={{ color: "#111827" }}>{region.name}</b>
                  <span>{compact(region.total)} searches / mo</span>
                </div>
                <div className="dq-split" style={{ height: 30, borderRadius: 0 }}>
                  {[...region.entities]
                    .sort((a, b) => (b.share_pct || 0) - (a.share_pct || 0))
                    .map((e) => (
                      <span
                        key={e.name}
                        title={`${e.name}: ${share(e.share_pct)}`}
                        style={{
                          width: (e.share_pct || 0) + "%",
                          background: color(e.name),
                          opacity: picked && picked !== e.name ? 0.35 : 1,
                          color: "#fff",
                          fontSize: 13,
                          fontWeight: 600,
                          padding: (e.share_pct || 0) >= 14 ? "5px 8px" : 0,
                          overflow: "hidden",
                          whiteSpace: "nowrap",
                          transition: "opacity .3s",
                        }}
                      >
                        {(e.share_pct || 0) >= 14 ? `${e.name} ${e.share_pct!.toFixed(0)}%` : ""}
                      </span>
                    ))}
                </div>
              </div>
            ))}
          </div>
          <p style={{ margin: "12px 0 0", fontSize: 14 }}>
            {entities[0]?.name} leads India with {share(entities[0]?.share_pct)};{" "}
            {brand} holds {share(entities.find((e) => e.is_brand)?.share_pct)}.
          </p>
        </Card>
        <Card label="Competitor names in your Search Console" style={{ padding: 22 }}>
          <h2>When people search these names, does {brand} show?</h2>
          <p className="dq-lede" style={{ color: "#4B5563", marginBottom: 6 }}>
            {brand}’s own Search Console rows for each seed keyword, last {r.days} days.
          </p>
          <Row head cols={matchCols}>
            <span>Keyword</span>
            <span>Est. searches</span>
            <span>Impressions</span>
            <span>Clicks</span>
            <span>Position</span>
          </Row>
          {m.matches.map((x) => (
            <Row key={x.keyword} cols={matchCols}>
              <span className="dq-strong">{x.keyword}</span>
              <span className="dq-num">{compact(x.demand)}</span>
              <span className="dq-num">{compact(x.impressions)}</span>
              <span className="dq-num">{whole(x.clicks)}</span>
              <span className="dq-num">{x.position?.toFixed(1) ?? "—"}</span>
            </Row>
          ))}
          {!m.matches.length && <Empty>Clear the filters to compare seed keywords.</Empty>}
        </Card>
      </div>

      <Card label="AI and LLM visibility" style={{ borderColor: "#DDD6FE", padding: 22 }}>
        <div className="dq-between" style={{ marginBottom: 12 }}>
          <h2>AI answers: who gets mentioned</h2>
          <span className="dq-note">ChatGPT · AI Overviews · AI Mode · Gemini</span>
        </div>
        <NotConnected source="Semrush AI Visibility">
          Once connected, this shows each brand’s share of mentions in AI
          answers and the prompts where competitors appear and {brand} does
          not. No sample numbers are shown.
        </NotConnected>
      </Card>

      {m.changes?.map((c) => (
        <div key={c.evidence} className="dq-box amber dq-reveal">
          <b>{c.title}.</b> {c.evidence} {c.action}
        </div>
      ))}
      <p className="dq-foot" style={{ margin: 0, maxWidth: 980 }}>
        About the data: Share of Search estimates monthly Google searches for
        each brand name in the configured category and regions. It measures
        interest in a brand, not visits or rankings. Search Console numbers are
        {" "}{brand}’s own and exact for reported rows. All competitor numbers are
        estimates.
      </p>
    </Page>
  );
}
