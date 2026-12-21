import os
import sys
from pathlib import Path

import dj_database_url
from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv
from celery.schedules import crontab

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")
load_dotenv(ROOT / ".local" / "runtime.env")
TESTING = "test" in sys.argv
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or (
    "isolated-test-key" if TESTING else ""
)
if not SECRET_KEY:
    raise ImproperlyConfigured("Set DJANGO_SECRET_KEY before starting OrganIQ.")
DEBUG = False
ALLOWED_HOSTS = [
    host.strip()
    for host in os.getenv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
    if host.strip()
]
render_host = os.getenv("RENDER_EXTERNAL_HOSTNAME", "").strip()
if render_host and render_host not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append(render_host)
INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.messages",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.staticfiles",
    "rest_framework",
    "drf_spectacular",
    "drf_spectacular_sidecar",
    "intelligence",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
CSRF_TRUSTED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "DJANGO_CSRF_TRUSTED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
    ).split(",")
    if origin.strip()
]
ROOT_URLCONF = "organiq.urls"
WSGI_APPLICATION = "organiq.wsgi.application"
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    }
]
if TESTING or os.getenv("ORGANIQ_SQLITE"):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": os.getenv("ORGANIQ_SQLITE", ":memory:"),
        }
    }
else:
    uri = os.environ.get("NEON_DB_URI")
    if not uri:
        raise ImproperlyConfigured("NEON_DB_URI is required.")
    DATABASES = {
        "default": dj_database_url.parse(uri, conn_max_age=0, conn_health_checks=True)
    }
    # Neon transaction pooling rejects startup search_path. Use the matching direct
    # endpoint for a schema-isolated session; psycopg pools these connections per process.
    host = DATABASES["default"]["HOST"]
    endpoint, _, suffix = host.partition(".")
    if host.endswith(".neon.tech") and endpoint.endswith("-pooler"):
        DATABASES["default"]["HOST"] = endpoint.removesuffix("-pooler") + "." + suffix
    DATABASES["default"].setdefault("OPTIONS", {})["options"] = "-c search_path=organiq"
    DATABASES["default"]["OPTIONS"]["pool"] = {
        "min_size": 0,
        "max_size": int(os.getenv("DB_POOL_SIZE", "4")),
        "timeout": 20,
    }
    DATABASES["default"]["DISABLE_SERVER_SIDE_CURSORS"] = True
REDIS_URL = os.getenv("REDIS_URL", "").strip()
if TESTING or os.getenv("ORGANIQ_LOCAL_CACHE") == "1" or not REDIS_URL:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
else:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": REDIS_URL,
        }
    }
# Port 9 refuses immediately when Redis is not part of this deployment.
CELERY_BROKER_URL = REDIS_URL or "redis://127.0.0.1:9/0"
CELERY_BROKER_CONNECTION_TIMEOUT = 3
CELERY_TASK_PUBLISH_RETRY = False
CELERY_BEAT_SCHEDULE = {
    "daily-refresh": {
        "task": "intelligence.tasks.refresh_all",
        "schedule": crontab(hour=1, minute=30),
    },
    "morning-brief": {
        "task": "intelligence.tasks.morning_briefs",
        "schedule": crontab(hour=3, minute=0),
    },
}
CELERY_TASK_IGNORE_RESULT = True
# Without Redis there is no Celery beat, so the web process runs the daily job
# itself, once a day after ORGANIQ_DAILY_AT (India time, 09:30 unless set).
# ORGANIQ_SCHEDULER=0 turns that off, for when cron runs `manage.py daily_run`.
DAILY_SCHEDULER = (
    not TESTING and not REDIS_URL and os.getenv("ORGANIQ_SCHEDULER", "1") != "0"
)
# The agency whose team reviews organIQ's text before a client sees it.
AGENCY_NAME = os.getenv("AGENCY_NAME", "PerformAce")
USE_TZ = True
TIME_ZONE = "UTC"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
STATIC_URL = "/static/"
STATIC_ROOT = Path(__file__).resolve().parents[1] / "staticfiles"
SESSION_ENGINE = "django.contrib.sessions.backends.cached_db"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = os.getenv("ORGANIQ_HTTPS") == "1"
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication"
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_THROTTLE_RATES": {
        "login": "10/min",
        "refresh": "6/hour",
        "insights": "30/hour",
    },
}
SPECTACULAR_SETTINGS = {
    "TITLE": "OrganIQ Search Intelligence",
    "VERSION": "1.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "SWAGGER_UI_DIST": "SIDECAR",
    "SWAGGER_UI_FAVICON_HREF": "SIDECAR",
}

ANTHROPIC_API = os.getenv("ANTHROPIC_API", "").strip()
INSIGHT_MODEL = "claude-sonnet-5"
