# OrganIQ implementation design

## Capability matrix

| Source | Verified in reference or credentials | Measures and grain | Limits and interpretation |
| --- | --- | --- | --- |
| GSC | Web OAuth client, refresh token and webmasters.readonly scope present. Refresh against Google, list accessible properties, query daily data with `dataState: all` (fresh through yesterday, flagged preliminary until final). | Property/day/country/device/search type totals; separate query/page/country/device/day detail, clicks, impressions, position and CTR. | Reports omit anonymised and lower-volume query rows. Detail grouped by page has different impression semantics. Weighted position uses impressions. Fresh dates are preliminary and can be revised; finalised dates lag about three days. |
| TestApi SOS | The React client posts to the hosted planning service. No client authentication header is present. Its local FastAPI server implements other services. | Brand and product required; optional competitors and cities. Reference contract includes national and city entity rows, tagged volume, share, seed and data period; ok/partial/unavailable. | India scope. Period can be trailing average monthly volume. No verified time series, keyword difficulty, device breakdown, or specific quota. Treat omissions as unknown. |
| Cross-source | Only comparable brand seeds are eligible. | Compare an exact SOS seed with observed Indian web query impressions/clicks over an explicitly labelled GSC window. Flag strong market seeds with little observed coverage. | A missing query can be suppressed. Never subtract traffic from tagged demand or call the difference lost clicks. Estimates depend only on evidence at compatible grain. |

GSC query limits include per-site, per-user, project and load quotas. Daily pagination is bounded by the provider. See [Google's data retrieval guidance](https://developers.google.com/webmaster-tools/v1/how-tos/all-your-data) and [usage limits](https://developers.google.com/webmaster-tools/limits).

## Architecture and development phases

1. Verify available resources, endpoint shape, live authentication and reference UI. Reference palette uses indigo, white cards, slate canvas, Inter/system typography, Lucide controls, subtle borders and shimmer loaders. Extend its navigation to the seven decision-making modules.
2. Isolate all application tables including Django authentication in an OrganIQ PostgreSQL schema. Tenant memberships grant access to their properties. Operators provision properties and associate credentials by server-side aliases. Each property owns raw report batches, compact daily totals, detail facts, date coverage, market snapshots and refresh leases.
3. Celery fetches daily GSC partitions through yesterday, flagging the fresh ones as preliminary, and independent SOS snapshots. Replace each complete partition atomically; overlap recent days on later syncs. Keep prior good snapshots during upstream failures. A successful update advances the cache generation. Use bounded upstream concurrency, quota-aware retries, Redis caching and scheduled refresh.
4. Calculate period totals, weighted rates, period comparisons, peer CTR benchmarks and transparent click scenarios. Rank actionable gaps by observed exposure, proximity to page one and CTR opportunity. Account for missing comparison coverage. Show evidence, confidence and effort for each decision.
5. Serve tenant-scoped, validated reports through session-authenticated DRF endpoints. Cache computed reports by validated filters, tenant property and data version. Page result sets. Next.js queries the same-origin API through a server rewrite. Expose filter semantics, timestamps, empty states and measured versus estimated labels.
6. Verify isolation, accuracy, missing-data behaviour, sync safety, documentation and frontend production build. Benchmark cold and warm reads and disclose the deployment, dataset and transport tested.

The initial implementation plan preceded the schema and UI changes. The live integration results, including the explicit competitor set and omitted period field, are recorded in [verification](verification.md). Normalised facts and persisted default reports share the isolated Neon schema. The first sync imports 56 days and defaults to 2,000 highest-click detail rows per day, separately from the property totals.
