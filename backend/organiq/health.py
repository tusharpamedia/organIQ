from django.db import connection
from django.http import JsonResponse


def health(request):
    """Confirm the process and database are reachable without reading tenant data."""
    try:
        connection.ensure_connection()
    except Exception:
        return JsonResponse({"status": "database_unavailable"}, status=503)
    return JsonResponse({"status": "ok"})
