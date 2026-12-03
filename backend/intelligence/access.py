from rest_framework.exceptions import PermissionDenied

from .models import WorkspaceRole


def role_for(prop, user):
    if user.is_superuser:
        return "admin"
    return (
        WorkspaceRole.objects.filter(client_id=prop.client_id, user=user)
        .values_list("role", flat=True)
        .first()
        or "analyst"
    )


def require_role(prop, user, admin=False):
    role = role_for(prop, user)
    if role == "viewer" or admin and role != "admin":
        raise PermissionDenied(
            "This action requires a workspace "
            + ("admin." if admin else "analyst or admin.")
        )
