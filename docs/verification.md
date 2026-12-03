# Verification on 2 December 2026

## Live sources and persisted data

- Google accepted the supplied read-only OAuth refresh token and returned 13 verified properties. The connected foundit workspace contains the authorised www.foundit.in URL-prefix property.
- The worker persisted 56 daily web-search partitions from 5 October through 29 November 2026, with 133,134 normalised rows across property totals and query/page detail. Both 28-day comparison windows have complete daily coverage. Detailed reports carry the configured daily top-row limit.
- For 2–29 November, the overview returned 267,354 measured clicks on 9,331,395 impressions, CTR of 2.865%, and an impression-weighted position of 10.589. Clicks fell by 99,321 versus the preceding 28 days. The default detail report contains 28,827 distinct reported queries and 25,290 landing pages.
- The initial foundit SOS discovery request returned HTTP 500. Supplying Naukri and Indeed as explicit competitors succeeded. The verified snapshot returned status `ok`, three national entities, and Delhi and Mumbai breakdowns. Entity fields included brand identity, tagged volume, share and the keyword used. The adapter joined the three reported seeds to Indian web query coverage. A missing GSC observation is displayed as unavailable.
- The live market response omitted its reporting period and volume method. The UI labels the period unavailable. A single snapshot supplies no historical demand trend or seasonal forecast. No fixed numeric SOS rate limit was established. Search Console and SOS finished synchronising at approximately 1:53 p.m. IST.
- The seven default reports were stored in Neon with signatures matching the live property generation. The new `organiq` PostgreSQL schema contains application data, authentication, sessions, migration history and prepared reports.

## Functional checks

The Next.js production build, TypeScript checks, Django tests and OpenAPI validation passed. The thirteen backend tests cover tenant-scoped reads and refreshes, membership revocation, session and login CSRF, filter validation, weighted ratios, partial coverage, paginated recommendations, exact-seed comparisons, duplicate refreshes, rollback, missing rows, forecast guards and persisted report invalidation. Requests through the running Next proxy verified sign-in, all seven authenticated report responses and sign-out. A second live smoke test exercised the built JavaScript assets, Swagger and schema routes, India/mobile pagination, opportunity filters, rank and CTR scenarios, and HTTP 400 handling for invalid filters. The 21 built client assets were scanned for the supplied OAuth, database and Django secrets. None were present. Interactive browser inspection was unavailable because the browser control host could not open a tab.

## End-to-end latency

The benchmark used the production Next build, local Django development server, local Redis, and remote Neon with a psycopg pool. It sent requests sequentially for the fully populated default report window through the same-origin frontend proxy. Each row contains one first request after starting the local Redis instance, followed by ten repeated requests using an authenticated session. The first read uses the prepared Neon report, and later reads use Redis while still checking current access against the database. Times are elapsed milliseconds. Small-sample p95 here is the slowest of ten warm requests.

| Report | First | Warm median | Warm p95 |
| --- | ---: | ---: | ---: |
| Overview | 1,608 | 979 | 1,265 |
| Keywords | 1,446 | 1,016 | 1,160 |
| Pages | 1,391 | 1,026 | 1,208 |
| Market | 1,380 | 985 | 1,231 |
| Opportunities | 1,348 | 995 | 1,086 |
| Forecast | 1,470 | 969 | 1,150 |
| Alerts | 1,330 | 980 | 1,013 |

These timings exceed the requested 200 ms cached and 500 ms database-backed targets on this workstation-to-Neon path. Ten sequential SELECT 1 operations on an established Neon connection had a median round trip of 307.6 ms. Previously, without the prepared default reports and application connection pool, first reads for keywords and opportunities took 18.4 and 10.1 seconds respectively. For a deployment benchmark, run the same script with the web process, Redis and workers in the Neon region. This test measures sequential requests and does not establish concurrent production capacity.
