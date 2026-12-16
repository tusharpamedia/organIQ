from django.contrib import admin
from django.urls import path

from organiq.health import health, liveness
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from intelligence.api import (
    InsightView,
    LoginView,
    LogoutView,
    PropertiesView,
    RefreshView,
    Ga4View,
    ReportView,
    SessionView,
    StatusView,
    VitalsView,
)

from intelligence.workspace_api import WorkspaceView, OnboardView, RedeemView

urlpatterns = [
    path("", health),
    path("health", liveness),
    path("health/", liveness),
    path("api/health/", health),
    path("admin/", admin.site.urls),
    path("api/onboard/", OnboardView.as_view()),
    path("api/invitations/accept/", RedeemView.as_view()),
    path("api/properties/<int:pk>/workspace/<slug:resource>/", WorkspaceView.as_view()),
    path("api/session/", SessionView.as_view()),
    path("api/login/", LoginView.as_view()),
    path("api/logout/", LogoutView.as_view()),
    path("api/properties/", PropertiesView.as_view()),
    path("api/properties/<int:pk>/status/", StatusView.as_view()),
    path("api/properties/<int:pk>/refresh/", RefreshView.as_view()),
    path("api/properties/<int:pk>/reports/<str:module>/", ReportView.as_view()),
    path("api/properties/<int:pk>/ga4/", Ga4View.as_view()),
    path("api/properties/<int:pk>/vitals/", VitalsView.as_view()),
    path("api/properties/<int:pk>/insights/<slug:signature>/", InsightView.as_view()),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema")),
]
