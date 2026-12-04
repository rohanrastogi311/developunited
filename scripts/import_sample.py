"""Download the fictional workbook and keep the fields the demo displays."""
from concurrent.futures import ThreadPoolExecutor
import csv
import io
import json
from pathlib import Path
from urllib.request import urlopen

WORKBOOK = "https://docs.google.com/spreadsheets/d/1ie1-EnDy9Bronskn_WPL6TyGaCQz5-BtpbeHAO6R3cM"
TABLES = {
    "cases": (1379825102, "case_id traveler_id company_id disruption_type trip_group_id first_affected_departure days_until_departure trip_purpose commitment commitment_constraint commitment_start_local commitment_end_local commitment_location commitment_source agent_notes case_status"),
    "segments": (136150267, "case_id seq flight carrier origin destination depart_local arrive_local cabin segment_status connection_minutes_to_next"),
    "travelers": (1207918704, "traveler_id name earliest_departure_pref nonstop_pref accessibility_needs prefs_last_updated profile_notes preferred_contact mobile_on_file email_status"),
    "policies": (1489064274, "company_id company policy_text policy_last_updated approver_role approver_status"),
    "options": (943168634, "option_id case_id flights route depart_local arrive_local stops shortest_connection_min operating network cabin seats_left fare_difference_usd other_cost_usd other_cost_note inventory_checked_at option_note"),
}


def load(table):
    name, (gid, fields) = table
    with urlopen(f"{WORKBOOK}/export?format=csv&gid={gid}", timeout=20) as response:
        source = csv.DictReader(io.StringIO(response.read().decode("utf-8-sig")))
    return name, [{field: row[field] for field in fields.split()} for row in source]


if __name__ == "__main__":
    with ThreadPoolExecutor() as executor:
        tables = dict(executor.map(load, TABLES.items()))
    target = Path(__file__).resolve().parents[1] / "public" / "sample.json"
    target.write_text(json.dumps(tables, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
