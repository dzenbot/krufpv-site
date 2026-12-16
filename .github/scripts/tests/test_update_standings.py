"""Regression checks for preserving race deltas during profile-only refreshes."""
import copy
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location("update_standings", SCRIPTS / "update-standings.py")
standings = importlib.util.module_from_spec(spec)
spec.loader.exec_module(standings)


class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "standings.json"
        self.previous = {
            "seriesId": 1054,
            "name": "200G MAX Series",
            "completedRaces": {},
            "pilots": [
                {"position": 1, "pilotId": "1", "username": "First", "avatar": "old.png",
                 "races": 2, "elo": 1500, "points": 20, "positionChange": 2, "pointsChange": 12.0},
                {"position": 2, "pilotId": "49949", "username": "GoSer", "avatar": "old.png",
                 "races": 1, "elo": 1492, "points": 4},
            ],
        }
        self.path.write_text(json.dumps(self.previous))
        self.series = {
            "name": self.previous["name"], "races": [],
            "pilot-results": [
                {"pilotId": p["pilotId"], "userName": p["username"],
                 "profilePictureUrl": p["avatar"], "raceCount": p["races"],
                 "eloScore": p["elo"], "score": p["points"]}
                for p in self.previous["pilots"]
            ],
        }

    def refresh(self, **kwargs):
        with patch.object(standings, "request", return_value=self.series):
            standings.refresh(1054, self.path, **kwargs)
        return json.loads(self.path.read_text())

    def test_avatar_edit_preserves_deltas_and_updates_avatar(self):
        self.series["pilot-results"][1]["profilePictureUrl"] = "new.png"
        result = self.refresh()
        self.assertEqual(result["pilots"][0], self.previous["pilots"][0])
        self.assertEqual(result["pilots"][1]["avatar"], "new.png")
        self.assertNotIn("pointsChange", result["pilots"][1])
        self.assertNotIn("positionChange", result["pilots"][1])

    def test_username_edit_uses_stable_pilot_id(self):
        self.series["pilot-results"][0]["userName"] = "Renamed"
        result = self.refresh()["pilots"][0]
        self.assertEqual(result["username"], "Renamed")
        self.assertEqual(result["positionChange"], 2)
        self.assertEqual(result["pointsChange"], 12.0)

    def test_metadata_edit_preserves_deltas(self):
        self.series["name"] = "Renamed series"
        self.series["races"] = [{"id": "race", "finalized": "1", "endDate": "2026-01-01T12:00:00"}]
        result = self.refresh()
        self.assertEqual(result["pilots"], self.previous["pilots"])
        self.assertEqual(result["completedRaces"], {"race": True})

    def test_real_results_change_recalculates_deltas_even_with_profile_edit(self):
        self.series["pilot-results"].reverse()
        self.series["pilot-results"][0].update(score=25, raceCount=2, profilePictureUrl="new.png")
        pilots = self.refresh()["pilots"]
        self.assertEqual((pilots[0]["positionChange"], pilots[0]["pointsChange"]), (1, 21.0))
        self.assertEqual((pilots[1]["positionChange"], pilots[1]["pointsChange"]), (-1, 0.0))

    def test_new_pilot_has_no_previous_deltas(self):
        pilot = copy.deepcopy(self.series["pilot-results"][1])
        pilot.update(pilotId="new", userName="New pilot")
        self.series["pilot-results"].append(pilot)
        result = self.refresh()["pilots"][-1]
        self.assertNotIn("positionChange", result)
        self.assertNotIn("pointsChange", result)

    def test_baseline_has_no_deltas(self):
        for pilot in self.refresh(baseline=True)["pilots"]:
            self.assertNotIn("positionChange", pilot)
            self.assertNotIn("pointsChange", pilot)

    def test_unchanged_refresh_does_not_write(self):
        with patch.object(standings, "write_snapshot") as write:
            self.refresh()
        write.assert_not_called()


if __name__ == "__main__":
    unittest.main()
