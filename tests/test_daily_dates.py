import unittest
from datetime import datetime

from app.cli import daily_dates


class DailyDateTests(unittest.TestCase):
    def test_scheduled_2359_produces_next_day_edition(self):
        edition, weekly = daily_dates(datetime(2026, 12, 30, 23, 59), scheduled=True)
        self.assertEqual(edition.isoformat(), "2026-12-31")
        self.assertEqual(weekly.isoformat(), "2026-12-30")

    def test_scheduled_run_after_midnight_keeps_same_next_day_edition(self):
        # GitHub/Task Scheduler may start a 23:59 run a little late.
        edition, weekly = daily_dates(datetime(2026, 12, 31, 0, 5), scheduled=True)
        self.assertEqual(edition.isoformat(), "2026-12-31")
        self.assertEqual(weekly.isoformat(), "2026-12-30")

    def test_scheduled_sunday_weekly_anchor_is_the_sunday(self):
        edition, weekly = daily_dates(datetime(2026, 12, 27, 23, 59), scheduled=True)
        self.assertEqual(edition.isoformat(), "2026-12-28")
        self.assertEqual(weekly.isoformat(), "2026-12-27")
        self.assertEqual(weekly.weekday(), 6)

    def test_manual_default_and_explicit_date(self):
        edition, weekly = daily_dates(datetime(2026, 12, 30, 23, 59))
        self.assertEqual(edition.isoformat(), "2026-12-30")
        self.assertEqual(weekly.isoformat(), "2026-12-30")
        explicit_edition, explicit_weekly = daily_dates(
            datetime(2026, 12, 30, 23, 59), explicit_date="2027-01-02", scheduled=True
        )
        self.assertEqual(explicit_edition.isoformat(), "2027-01-02")
        self.assertEqual(explicit_weekly.isoformat(), "2027-01-02")


if __name__ == "__main__":
    unittest.main()
