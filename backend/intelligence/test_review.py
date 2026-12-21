from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from . import review, scheduler
from .analytics import default_filters
from .models import (
    AuditEntry,
    AutoApprove,
    Client,
    ClientQuestion,
    Property,
    Refresh,
    ReviewItem,
    Section,
    WorkspaceRole,
)
from .tasks import save_partition
from .tests import google_row

DAY = date(2026, 11, 29)


class ReviewQueueTests(TestCase):
    def setUp(self):
        cache.clear()
        org = Client.objects.create(name="Recruitment")
        self.prop = Property.objects.create(
            client=org, site="https://jobs.example/", category="Recruitment"
        )
        users = get_user_model().objects
        self.lead = users.create_user("lead")
        self.analyst = users.create_user("analyst")
        self.viewer = users.create_user("client")
        org.members.add(self.lead, self.analyst, self.viewer)
        for user, role in ((self.lead, "admin"), (self.viewer, "viewer")):
            WorkspaceRole.objects.create(client=org, user=user, role=role)
        Section.objects.create(
            prop=self.prop, name="Jobs", kind="prefix", definition="https://jobs.example/job/"
        )
        job = Refresh.objects.create(prop=self.prop, status="running")
        # Clicks halve in the latest week, so the verdict has a clear fall to explain.
        for offset in range(35):
            clicks = 50 if offset < 7 else 100
            save_partition(
                job,
                DAY - timedelta(days=offset),
                "web",
                {
                    "totals": [google_row(["ind", "MOBILE"], clicks, 1000, 5)],
                    "detail": [
                        google_row(
                            ["job", "https://jobs.example/job/a", "ind", "MOBILE"],
                            clicks,
                            800,
                            6,
                        )
                    ],
                },
            )
        self.prop.refresh_from_db()
        self.base = f"/api/properties/{self.prop.id}/workspace/"

    def api(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def test_client_sees_text_only_once_the_team_approves_it(self):
        review.write_daily(self.prop)
        verdict = ReviewItem.objects.get(prop=self.prop, slot=review.VERDICT)
        self.assertEqual(verdict.status, "waiting")
        self.assertIn("fell", verdict.content["verdict"])

        seen = self.api(self.viewer).get(self.base + "review/").json()
        self.assertIsNone(seen["verdict"])
        self.assertTrue(seen["pending"])
        # A client login gets the client's version, never the queue.
        self.assertNotIn("items", seen)

        queue = self.api(self.analyst).get(self.base + "review/").json()
        self.assertEqual(queue["items"][0]["status"], "waiting")
        self.assertIsNone(queue["client_day"])

        done = self.api(self.analyst).post(
            self.base + "review/",
            {"action": "approve", "id": verdict.pk, "content": {"next": "Hold for a week."}},
            format="json",
        )
        self.assertEqual(done.status_code, 200)
        verdict.refresh_from_db()
        self.assertTrue(verdict.edited)
        seen = self.api(self.viewer).get(self.base + "review/").json()
        self.assertEqual(seen["verdict"]["content"]["next"], "Hold for a week.")
        self.assertNotIn("reason", seen["verdict"])

    def test_client_keeps_the_last_approved_version_while_new_text_waits(self):
        review.write_daily(self.prop, now=timezone.now() - timedelta(days=1))
        old = ReviewItem.objects.get(prop=self.prop, slot=review.VERDICT)
        review.decide(self.prop, self.analyst, {"id": old.pk, "action": "approve"})
        review.write_daily(self.prop)

        seen = review.client_view(self.prop)
        self.assertEqual(seen["verdict"]["id"], old.pk)
        self.assertTrue(seen["pending"])
        self.assertEqual(review.team_view(self.prop)["client_day"], old.day)

    def test_client_is_shown_one_version_text_numbers_and_date_together(self):
        yesterday = timezone.now() - timedelta(days=1)
        window = {
            **default_filters(self.prop),
            "start": DAY - timedelta(days=7),
            "end": DAY - timedelta(days=1),
        }
        review.write_daily(self.prop, f=window, now=yesterday, recs=[])
        review.approve_all(self.prop, self.analyst)
        review.write_daily(self.prop)
        # A signal approved today waits for today's verdict before a client sees it.
        ReviewItem.objects.create(
            prop=self.prop,
            day=review.today_ist(),
            slot=review.SIGNAL + "early",
            family="review",
            reason="New pattern",
            content={"headline": "Early", "detail": "Not yet."},
            status="approved",
            decided_by=self.analyst,
            decided=timezone.now(),
            written=timezone.now(),
        )

        version = review.today_ist(yesterday).isoformat()
        seen = self.api(self.viewer).get(self.base + "review/").json()
        self.assertEqual(seen["day"], version)
        self.assertEqual(seen["verdict"]["day"], version)
        self.assertEqual(seen["end"], str(DAY - timedelta(days=1)))
        self.assertTrue(all(row["day"] == version for row in seen["signals"]))
        self.assertTrue(seen["pending"])

        reports = f"/api/properties/{self.prop.id}/reports/overview/"
        client = self.api(self.viewer).get(reports).json()
        self.assertEqual(client["end"], str(DAY - timedelta(days=1)))
        self.assertEqual(self.api(self.analyst).get(reports).json()["end"], str(DAY))
        # Asking for later days still stops at the version's last day.
        later = self.api(self.viewer).get(
            reports, {"start": str(DAY - timedelta(days=3)), "end": str(DAY)}
        )
        self.assertEqual(later.json()["end"], str(DAY - timedelta(days=1)))

        # Approving today's verdict moves the client to today's version, whole.
        verdict = ReviewItem.objects.get(
            prop=self.prop, day=review.today_ist(), slot=review.VERDICT
        )
        review.decide(self.prop, self.analyst, {"id": verdict.pk, "action": "approve"})
        seen = review.client_view(self.prop)
        self.assertEqual(seen["day"], review.today_ist())
        self.assertIn("Early", [row["content"]["headline"] for row in seen["signals"]])
        self.assertEqual(self.api(self.viewer).get(reports).json()["end"], str(DAY))

    def test_daily_run_is_taken_once_a_day_after_its_time(self):
        early = datetime(2026, 12, 1, 3, 0, tzinfo=UTC)  # 08:30 in India.
        self.assertIsNone(scheduler.claim(self.prop, early))
        due = early + timedelta(hours=2)
        first = scheduler.claim(self.prop, due)
        self.assertEqual(first.details["status"], "started")
        # A second server looking a little later leaves the run alone.
        self.assertIsNone(scheduler.claim(self.prop, due + timedelta(minutes=10)))
        first.details["status"] = "complete"
        first.save()
        self.assertIsNone(scheduler.claim(self.prop, due + timedelta(hours=6)))
        self.assertIsNotNone(scheduler.claim(self.prop, due + timedelta(days=1)))
        self.assertEqual(AuditEntry.objects.filter(event=scheduler.EVENT).count(), 2)

    def test_text_kept_for_the_team_never_reaches_the_client(self):
        review.write_daily(self.prop)
        verdict = ReviewItem.objects.get(prop=self.prop, slot=review.VERDICT)
        review.decide(self.prop, self.analyst, {"id": verdict.pk, "action": "team"})
        self.assertIsNone(review.client_view(self.prop)["verdict"])

    def test_writing_again_keeps_what_was_already_decided(self):
        review.write_daily(self.prop)
        verdict = ReviewItem.objects.get(prop=self.prop, slot=review.VERDICT)
        review.decide(self.prop, self.analyst, {"id": verdict.pk, "action": "approve"})
        review.write_daily(self.prop)
        verdict.refresh_from_db()
        self.assertEqual(verdict.status, "approved")
        self.assertEqual(
            ReviewItem.objects.filter(prop=self.prop, slot=review.VERDICT).count(), 1
        )

    def test_client_login_cannot_review_or_read_team_screens(self):
        review.write_daily(self.prop)
        verdict = ReviewItem.objects.get(prop=self.prop, slot=review.VERDICT)
        client = self.api(self.viewer)
        denied = client.post(
            self.base + "review/", {"action": "approve", "id": verdict.pk}, format="json"
        )
        self.assertEqual(denied.status_code, 403)
        for resource in ("alerts", "rules", "cases", "annotations"):
            self.assertEqual(client.get(self.base + resource + "/").status_code, 403)
        self.assertEqual(client.get(self.base + "recommendations/").status_code, 200)

    def test_rule_needs_four_clean_weeks_and_the_admin(self):
        api = self.api(self.lead)
        on = {"action": "rule", "family": "demand", "enabled": True}
        self.assertEqual(api.post(self.base + "review/", on, format="json").status_code, 400)
        today = review.today_ist()
        for week in range(1, 5):
            ReviewItem.objects.create(
                prop=self.prop,
                day=today - timedelta(weeks=week),
                slot=review.VERDICT,
                family="demand",
                reason="Demand-only change",
                content={"verdict": "x", "next": "y"},
                status="approved",
                decided_by=self.analyst,
                decided=timezone.now(),
                written=timezone.now(),
            )
        denied = self.api(self.analyst).post(self.base + "review/", on, format="json")
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(api.post(self.base + "review/", on, format="json").status_code, 200)
        self.assertTrue(AutoApprove.objects.get(prop=self.prop, family="demand").enabled)

    def test_edited_approval_breaks_eligibility(self):
        today = review.today_ist()
        for week in range(1, 5):
            ReviewItem.objects.create(
                prop=self.prop,
                day=today - timedelta(weeks=week),
                slot=review.VERDICT,
                family="noise",
                reason="Normal-noise week",
                content={},
                status="approved",
                edited=week == 1,
                decided_by=self.analyst,
                decided=timezone.now(),
                written=timezone.now(),
            )
        row = next(r for r in review.rule_rows(self.prop) if r["family"] == "noise")
        self.assertFalse(row["eligible"])
        self.assertEqual(row["detail"], "Approved unchanged 3 of 4 weeks, not eligible yet")

    def test_rule_approves_matching_text_as_it_is_written(self):
        AutoApprove.objects.create(prop=self.prop, family="noise", enabled=True)
        draft = {
            "slot": review.VERDICT,
            "family": "noise",
            "reason": "Normal-noise week",
            "content": {"verdict": "Level.", "next": "Nothing."},
        }
        with patch("intelligence.review.verdict_draft", return_value=draft):
            review.write_daily(self.prop)
        item = ReviewItem.objects.get(prop=self.prop, slot=review.VERDICT)
        self.assertEqual(item.status, "auto")
        self.assertEqual(review.client_view(self.prop)["verdict"]["id"], item.pk)

    def test_client_can_ask_and_the_team_can_reply(self):
        sent = self.api(self.viewer).post(
            self.base + "questions/", {"text": "Why did job pages drop?"}, format="json"
        )
        self.assertEqual(sent.status_code, 201)
        question = ClientQuestion.objects.get()
        reply = self.api(self.analyst).post(
            self.base + "questions/",
            {"id": question.pk, "reply": "Fewer searches this week."},
            format="json",
        )
        self.assertEqual(reply.status_code, 200)
        rows = self.api(self.viewer).get(self.base + "questions/").json()
        self.assertEqual(rows[0]["reply"], "Fewer searches this week.")
        self.assertNotIn("replied_by", rows[0])
