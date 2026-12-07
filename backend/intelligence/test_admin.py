from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.test import TestCase
from django.urls import reverse


class DashboardUserAdminTests(TestCase):
    def test_staff_can_create_an_ordinary_login_without_granting_privileges(self):
        users = get_user_model().objects
        creator = users.create_user("creator", is_staff=True)
        creator.user_permissions.add(Permission.objects.get(
            content_type__app_label="intelligence", codename="add_dashboarduser"
        ))
        self.client.force_login(creator)
        add_url = reverse("admin:intelligence_dashboarduser_add")
        self.assertContains(self.client.get(reverse("admin:index")), add_url)
        response = self.client.post(add_url, {
            "username": "new-user", "password1": "test-password-only",
            "password2": "test-password-only", "is_superuser": "on", "is_staff": "on",
        })
        self.assertEqual(response.status_code, 302)
        target = users.get(username="new-user")
        self.assertTrue(target.check_password("test-password-only"))
        self.assertFalse(target.is_superuser or target.is_staff)
        self.assertEqual(self.client.get(reverse("admin:auth_user_change", args=[creator.pk])).status_code, 403)
        self.assertEqual(self.client.get(reverse("admin:intelligence_dashboarduser_change", args=[target.pk])).status_code, 403)

    def test_user_creation_requires_permission(self):
        staff = get_user_model().objects.create_user("staff", is_staff=True)
        self.client.force_login(staff)
        self.assertEqual(self.client.get(reverse("admin:intelligence_dashboarduser_add")).status_code, 403)
