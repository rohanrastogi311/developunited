# United Rebooking Desk

A desktop-first prototype for agency agents recovering corporate trips after a United cancellation. Start it with Node 22 or later.

```sh
npm start
```

Open `http://localhost:3000` on the machine running the server. The server uses `PORT` when supplied. Run the decision checks with `npm test`.

## Demo

- **RB-1001 · Marcus Bell.** Review the $0 United nonstop and its early departure trade-off, then place a simulated hold. The earlier flight with an extra hotel night can be routed for approval.
- **RB-1009 · Mateo Castillo.** Confirm either source for the meeting time and compare the results. The Wednesday calendar update makes options available. The Wednesday arrival at 10:45 AM misses the updated 10:00 AM meeting.
- **RB-1003 · Ruth Mensah.** See why the account’s lowest-fare rule favors Delta, then verify the airport and ground transfer before placing the simulated hold.
- **RB-1013 · Group example.** Search by case ID to see why two seats cannot cover four travelers. This is a manual review case.

The app shows all 82 disruption records from the fictional workbook snapshot taken November 10, 2026 at 9 AM Pacific. The three guided cases use prepared evidence examples and a deterministic eligibility and ranking pass scoped to those cases. Other records can be inspected in manual review. The prototype records holds and approval requests in browser storage. **Reset demo** clears that state. Inventory, approvals, and follow-up times are simulated. There are no outbound messages or ticketing calls.

The first assumption to test is whether source-backed recommendations help agents reach a correct next action faster. Compare active handling time on matched cases and check for missed commitments and policy errors. To assess the carrier-share target, measure how many actual off-United rebookings had an available, policy- and traveler-qualified United option at decision time.

The app runs from the checked-in fixture. Use `python scripts/import_sample.py` to regenerate it from the [sample workbook](https://docs.google.com/spreadsheets/d/1ie1-EnDy9Bronskn_WPL6TyGaCQz5-BtpbeHAO6R3cM/edit?gid=213370153#gid=213370153).

## Claude recommendations

Set `ANTHROPIC_API_KEY` as a server-side environment secret and restart the server. For a local checkout, you can also put it in an ignored `.env` file and run `node --env-file=.env server.mjs`. `ANTHROPIC_MODEL` optionally overrides the default `claude-haiku-5-5`.

**Ask Claude** sends the fictional case’s policy, preference fields, timing and evaluated options. The app omits traveler names and agent notes from requests. Recommendations can select among options that already passed the guided case rules or identify a step for manual review. The agent still selects and confirms the decision. Case rules supply the immediate suggestion and remain available if the key is missing or Claude is unavailable. Only use the keyed prototype in a private environment.
