from django.urls import path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from intelligence.api import (
    LoginView,
    LogoutView,
    PropertiesView,
    RefreshView,
    ReportView,
    SessionView,
    StatusView,
)

urlpatterns = [
    path("api/session/", SessionView.as_view()),
    path("api/login/", LoginView.as_view()),
    path("api/logout/", LogoutView.as_view()),
    path("api/properties/", PropertiesView.as_view()),
    path("api/properties/<int:pk>/status/", StatusView.as_view()),
    path("api/properties/<int:pk>/refresh/", RefreshView.as_view()),
    path("api/properties/<int:pk>/reports/<str:module>/", ReportView.as_view()),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema")),
]
