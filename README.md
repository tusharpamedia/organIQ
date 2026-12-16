# OrganIQ

OrganIQ connects fresh and finalised Google Search Console performance with the market demand reported by the planning service used in TestApi. It serves seven decision-making modules from locally managed application services and the configured Neon database.

## Open the installed workspace

Open [the local dashboard](http://127.0.0.1:3000). The foundit workspace has one regular account. Its generated credentials are in the owner-readable, git-ignored `.local/foundit-login.txt` file. The application signing key and local Redis port are in `.local/runtime.env`. Keep both files private.

The foundit setup uses the authorised URL-prefix property for www.foundit.in, the brand foundit and the category Jobs in India. The configured market comparison set is Naukri and Indeed, with India, Delhi and Mumbai requested. The interface shows the upstream coverage and the time of each successful source sync.

## Repository

| Location | Contents |
| --- | --- |
| frontend/ | Next.js App Router, TypeScript, Tailwind, TanStack Query, Recharts and Lucide |
| backend/intelligence/ | DRF API, Django models, Google adapters, analytics engine, Celery tasks, management commands and tests |
| backend/organiq/ | Server, authentication, database pool, cache and scheduler settings |
| docs/design.md | Capability matrix, reference design, architecture and implementation phases |
| docs/openapi.yml | Generated OpenAPI contract; interactive documentation at /api/docs/ |
| docs/verification.md | Live integration results, benchmark method, dataset limits and dates |

## Local installation

Use Python 3.12+, Node 20.9+, Redis, a Neon Postgres URI and a Google OAuth web-client credential file with a refresh token and the webmasters.readonly scope. The backend accepts the supplied JSON shape with separate `web` and `token` objects. `GSC_CREDENTIALS_DEFAULT` resolves relative to the project root or accepts an absolute server-only path. Other clients can use `GSC_CREDENTIALS_<ALIAS>` and the corresponding credential alias during provisioning.

Preserve the existing `.env` on this installation. For a fresh install, copy `.env.example` to `.env`, supply secrets, and generate a strong random `DJANGO_SECRET_KEY`. Environment variables take precedence over `.env`, which takes precedence over the optional local runtime file. The SOS adapter implements TestApi's hosted HTTP integration. Its SearchAPI, Places and service-account credentials belong to separate features and do not configure this endpoint.

From the project root, install dependencies and initialise the dedicated schema.

```sh
python3.12 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.lock
cd backend
.venv/bin/python manage.py init_schema
.venv/bin/python manage.py migrate --noinput
.venv/bin/python manage.py collectstatic --noinput
cd ../frontend
npm ci
npm run build
```

All Django tables, including sessions and migration history, are scoped to the PostgreSQL schema `organiq`. On Neon, the application resolves a pooled hostname to its matching direct endpoint, sets a schema-only search path and uses a bounded psycopg pool per process. The database role needs permission to create the schema on first setup. For deployment, have a database administrator provision the schema and grant the runtime role only its required access.

## Start the services

On this Mac, open **Start-OrganIQ.command** or run `python3 scripts/serve_local.py` from the project root. The launcher reads the API port from the built frontend and reuses the dedicated local Redis if it is already running. This installation uses loopback port 8010 for Django because another application uses port 8000. Rebuild it with `DJANGO_INTERNAL_URL=http://127.0.0.1:8010 npm run build` from `frontend/`. The launcher starts the services on loopback and saves logs in `.local/`. Keep its terminal open. Ctrl-C closes the services it started.

For individual service control, use separate terminals. The installed workspace uses Redis on port 6391. A fresh deployment uses the `REDIS_URL` configured in its environment. Run one scheduler per deployment. Restart these services after rebooting the machine.

```sh
# Dedicated development Redis
redis-server --bind 127.0.0.1 --port 6391 --save '' --appendonly no

# From backend/ in each terminal
.venv/bin/python manage.py runserver 127.0.0.1:8000 --insecure
.venv/bin/celery -A organiq worker --pool=solo --loglevel=INFO
.venv/bin/celery -A organiq beat --loglevel=INFO --schedule ../.local/celerybeat-schedule

# From frontend/
npm run start -- --hostname 127.0.0.1 --port 3000
```

The development API serves Swagger assets with `--insecure`; the flag is for local static file serving. During frontend development use `npm run dev`. Next proxies `/api/` and `/static/` to Django. Set `DJANGO_INTERNAL_URL` before building if the API runs elsewhere.

## Connect a client

Operators can run these commands from `backend/`. Provision a distinct client and assign its members explicitly. The local-account command creates a regular user and writes a random password to an owner-only file. Use Django's `changepassword` for subsequent password resets.

```sh
.venv/bin/python manage.py check_sources
.venv/bin/python manage.py connect_property --list
.venv/bin/python manage.py local_account --username client-owner
.venv/bin/python manage.py connect_property --client "Client name" --user client-owner \
  --site "https://www.example.com/" --brand "Example" --category "Category" \
  --competitor "Comparable brand" --city Delhi --search-type web
.venv/bin/python manage.py refresh_property PROPERTY_ID
```

Replace the example property with the exact URL or sc-domain identifier returned by Google. Use repeated `--search-type` flags for web, image, video or news. Configure an existing market peer set with `configure_market PROPERTY_ID --competitor NAME --city CITY`. Supply the entire desired set. On the dashboard, **Refresh data** enqueues the same Celery job and shows its status. Existing reports remain readable throughout a refresh.

## Reporting and source behaviour

- A first refresh imports 56 daily GSC partitions, ending the day before the current Pacific date. Requests use `dataState: "all"`, so the newest days are Google's fresh, preliminary data and are flagged `preliminary` until Google finalises them (about three days later). Future jobs fill missing partitions and revisit the latest five days plus any partition still flagged preliminary. Alerts and the morning brief use finalised days only. Older successful days remain available for custom comparisons as history accumulates.
- Each daily partition contains raw provider rows, dimensioned property totals and page/query detail. The detail import defaults to the 2,000 highest-click rows per search type and day to control volume. Increase `GSC_DETAIL_ROWS_PER_DAY` up to 50,000 before a new import for greater coverage. The API requests pages of up to 25,000. The dashboard identifies capped periods. Existing historical partitions retain their original coverage.
- Totals use country/device rows grouped at property level. Keyword, landing page and brand filters switch to reported query/page detail. Repeated page appearances, the configured detail limit and Google's anonymisation make the two grains differ. Rankings are impression-weighted, CTR uses the ratio of sums, and comparisons require full date coverage.
- Keyword and page opportunities use position-band peers, estimated recoverable clicks, current impressions and proximity to page one. Each recommendation includes its evidence, next action, confidence and effort. A query missing from the current detail extract has unknown performance. English word cues provide a limited intent classification.
- The market view shows the latest successful SOS snapshot, independent of the GSC date range. Compatible exact seed matches are compared against Indian web query data. City estimates have no GSC city equivalent. Cross-source comparisons retain their different periods. Missing or suppressed rows carry no implied traffic loss. Volume-change alerts require two comparable observations with matching peers, seeds, methodology and a disclosed reporting period.
- Forecasts use a four-week baseline for the next seven days. Separate scenario controls apply a CTR lift or use observed CTR from a higher position band. The results are conditional estimates. Revenue, query difficulty and seasonality require evidence beyond a single demand snapshot.
- Each sync can commit successfully read dates independently. A failed partition retains its previous complete data. A per-property refresh lease prevents duplicate work, and transient upstream failures use bounded retries. Google load-quota failures and long Retry-After values stop the job so a later scheduled or manual refresh can retry. No fixed SOS quota is assumed.

## Period insights

Open **Executive overview → Business insights** and choose **Generate insights**. Set `ANTHROPIC_API` in the project-root `.env`, apply migrations, and run the API and Celery worker with the same settings. The worker uses `claude-sonnet-5`. Anthropic receives the report dates and numeric GSC evidence, including measurements for the leading or declining reported page. Property identifiers, page URLs, query strings and filter text stay on the server.

A complete period with recorded impressions is eligible. Each finding includes its source evidence and a next check. Selecting the same period and filters loads the stored brief. Changes to the supporting facts, model or prompt version produce a new signature. Briefs, their evidence and token usage are stored in the OrganIQ database until the record or its property is deleted. They remain unreviewed AI output. The [PRD coverage assessment](docs/prd-coverage.md) covers the other pilot requirements.

## API

| Method | Path | Behaviour |
| --- | --- | --- |
| GET | /api/session/ | Session identity and CSRF token |
| POST | /api/login/ | Authenticate username/password and return rotated CSRF token |
| POST | /api/logout/ | End the current session |
| GET | /api/properties/ | List properties accessible to the current user's clients |
| GET | /api/properties/{id}/status/ | Last successful timestamps, cache generation and refresh progress |
| POST | /api/properties/{id}/refresh/ | Enqueue or reuse a refresh; returns 202, or 503 if enqueue fails |
| GET | /api/properties/{id}/reports/{module}/ | Filtered, scoped report from the database or cache |
| GET | /api/properties/{id}/insights/{signature}/ | Read saved findings or generation status using the overview's insight signature |
| POST | /api/properties/{id}/insights/{signature}/ | Queue or reuse a brief with the same report filters |
| GET | /api/schema/ and /api/docs/ | OpenAPI schema and interactive Swagger UI |

Send the session cookie and the `X-CSRFToken` header on mutations, including login. Every report and refresh checks current membership. The seven module identifiers are `overview`, `keywords`, `pages`, `market`, `opportunities`, `forecast` and `alerts`. Filters include dates, comparison, country (three letters), device, keyword, landing page, brand and search type. Opportunities accept effort, impact, priority and category. Forecast accepts a percentage-point lift and a position improvement. Offset/limit pagination defaults to 25 rows with a maximum of 100. See the OpenAPI contract for allowed values.

Report cache keys include the property, data generation, module, period and all validated filters. Cache TTL is 15 minutes. After a successful source refresh, the worker precomputes all seven default reports in Neon and warms Redis. Custom filters compute on demand. To rebuild after changing analytics logic, run `manage.py prepare_reports PROPERTY_ID`.

## Deployment

Deploy Next and Django behind one HTTPS origin. Use a TLS reverse proxy to serve `/static/` from the collected files, route `/api/` to Gunicorn and route the UI to Next. Forward the original host, overwrite the forwarded protocol at the trusted proxy and restrict access to the upstream services. Configure exact values for `DJANGO_ALLOWED_HOSTS` and `DJANGO_CSRF_TRUSTED_ORIGINS`, set `ORGANIQ_HTTPS=1`, and provide credentials through a secret store or private mounted files. Only the server receives the database URI and provider credentials.

From `backend/`, run `.venv/bin/gunicorn organiq.wsgi --bind 127.0.0.1:8000 --workers 2 --threads 4`. Run Celery worker and beat as supervised services with the same application configuration. Use authenticated private Redis with persistence for the production broker. Size the database pool across every web process and worker; colocate these services with Neon. Back up the OrganIQ schema. Run migrations and `collectstatic` as a release step. Build the frontend using `npm ci && npm run build` and serve it using `npm start`. A deployment host and public domain are required for a shared production URL.

## Verification

```sh
cd backend
.venv/bin/python manage.py test
ORGANIQ_SQLITE=:memory: .venv/bin/python manage.py spectacular --validate --file ../docs/openapi.yml
.venv/bin/python benchmarks/http_reports.py --login-file ../.local/foundit-login.txt --property 1 --samples 10
cd ../frontend
npm run typecheck
npm run build
```

Tests use an isolated in-memory database and explicit test fixtures. The benchmark signs into the local frontend, verifies all seven authenticated report endpoints, and reports first-read, warm median and warm p95 latency without printing the password or query data. Read the verification notes for the measured results.

## Pilot workspace workflows

The [Foundit pilot assessment](docs/prd-coverage.md) lists the implemented workflows, live evidence and outstanding client inputs. Run Django migrations and rebuild the frontend when updating an existing installation. The worker and beat scheduler must use the same build as the API.

- **Sections** saves immutable definitions. Reusing a name creates a new version. Saved views, annotations, investigations and rules retain their referenced version. Exact URL lists and frozen cohorts take one full URL per line. Parent sections intersect their child’s membership. Use **Filters** to carry the selected version into reports.
- **Initiatives** records launches and comparison cohorts, imports dated GSC sitemap submissions and plots chart markers. An operator can import approved historical events with `manage.py import_annotations PROPERTY_ID changes.csv --actor USERNAME`. Use a CSV header of `day,title,kind,note`, ISO Pacific dates and one of `release,sitemap,content,experiment,initiative,note`. Optional `section` and `control` columns accept property-scoped IDs. Initiatives require a frozen launch cohort.
- **Monitoring and brief** evaluates site or section rules against four previous matching weekdays. CTR thresholds use percentage points and position loss is an increase in average position. The volume gate uses historical impressions. A stale or incomplete period suppresses new movement alerts. Morning scheduling uses 01:30 UTC for refresh and 03:00 UTC for the brief.
- **Ask organIQ** stores deterministic evidence and the analyst’s scope. Users can explicitly choose a local investigation or a Sonnet investigation. The latter includes the question, affected page/query names and relevant notes and reviews. **Website Brain** keeps the history of analyst verdicts and outcomes.
- **Settings** shows source health, missing dates, coverage and access. Existing members retain analyst capabilities unless assigned another role. Platform administrators can connect a verified property. For a legacy workspace an operator can designate its authorized owner with `manage.py workspace_role PROPERTY_ID USERNAME admin`. Admin-issued invitation codes expire in seven days. Existing accounts sign in as the named user to redeem them.
- **Saved views** preserves the resolved dates, module, filters, KPI order and intended audience. A shared link opens for authorized members of that client. Audience labels describe the intended reader. Client membership controls access.

### Optional Search Console BigQuery bulk exports

Configure `GSC_BIGQUERY_<PROPERTY_ID>=project.dataset`, `BIGQUERY_LOCATION_<PROPERTY_ID>` and `BIGQUERY_CREDENTIAL_<PROPERTY_ID>=alias` on the worker. Supply `GSC_CREDENTIALS_<ALIAS>` in the same OAuth file format as the Google connector, with a refresh token authorized for BigQuery, permission to run jobs and read access to the approved export dataset. The worker restricts metric queries to the connected site and requested daily partition, checks both exports, and imports detailed rows in batches. Set `BIGQUERY_MAX_BYTES_BILLED` for a per-query budget. GSC API ingestion remains the default when a dataset is absent. Google starts exporting after the property owner enables bulk export. Older dates may require a Search Analytics API backfill. [Google's export tables](https://support.google.com/webmasters/answer/12917991)
