from django.contrib import admin
from django.contrib.auth.forms import UserCreationForm
from django.utils.decorators import method_decorator
from django.views.decorators.debug import sensitive_post_parameters

from .models import DashboardUser


class DashboardUserCreationForm(UserCreationForm):
    class Meta(UserCreationForm.Meta):
        model = DashboardUser


@admin.register(DashboardUser)
class DashboardUserAdmin(admin.ModelAdmin):
    form = DashboardUserCreationForm
    fields = ("username", "password1", "password2")

    @method_decorator(sensitive_post_parameters("password1", "password2"))
    def add_view(self, request, form_url="", extra_context=None):
        return super().add_view(request, form_url, extra_context)

    def has_view_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
