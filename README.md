# United Rebooking Desk

A desktop-first prototype for agency agents recovering corporate trips after a United cancellation. Start it with Node 22 or later.

```sh
npm start
npm test
```

Open `http://localhost:3000` on the machine running the server. The server uses `PORT` when supplied.

## Demo

1. In **Ready to approve**, select two or more cases. **Review selected** stages their eligible flights with editable traveler messages. Approval is a separate action.
2. Open **RB-1009 · Mateo Castillo** under **Needs your call**. Choose the meeting source and see options refresh immediately, then apply a note such as “She can’t do connections.” The decision checks update and block a connection. Select an eligible alternative to see the override reason and preference controls.
3. Open **RB-1001 · Marcus Bell** to route the extra hotel cost for approval, or **RB-1003 · Ruth Mensah** to verify the alternate airport before staging the cheapest flight.
4. In **Review and send**, confirm the batch. Traveler offers start a 36-hour simulated hold and approver requests wait for a separate decision. Record simulated booking, commitment, or audit outcomes to update the demo metrics.

The queue contains 82 fictional disruption records from the Nov 10, 2026 inventory snapshot. Three guided cases and five additional reviewed cases support staged actions. Remaining cases support manual review and closure. When the arrival cutoff is missing, record a destination-local cutoff and a verification source to rerun timing. This does not grant policy or itinerary clearance. Everything is a simulation. Holds, messages, preferences, and outcomes are stored in the current browser.

The first assumption to test is whether source-backed recommendations help agents reach a correct next action faster. Compare active handling time on matched cases and check for missed commitments and policy errors. To assess the carrier-share target, measure how many actual off-United rebookings had an available, policy- and traveler-qualified United option at decision time.

## Claude and Vercel

The Vercel deployment serves the static app from `public/` and the Claude endpoints from `api/`. The server reads the `Anthropic_API_Key` secret configured in Vercel and also supports the standard `ANTHROPIC_API_KEY` name. For a local checkout, set it in an ignored `.env` file and run `node --env-file=.env server.mjs`. `ANTHROPIC_MODEL` optionally overrides the default `claude-haiku-5-5`.

The case shows an immediate recommendation from code. Claude can answer case follow-ups, clarify contradictions, draft messages, and propose supported spend or connection thresholds with source quotes. Case checks still gate selection and send. Model-derived policy thresholds require explicit agent sign-off. The prototype validates these thresholds against the reviewed workbook rules for the corresponding account. Use fictional information in agent guidance and review Claude drafts before approval.

The app runs from the checked-in fixture. Use `python scripts/import_sample.py` to regenerate it from the [sample workbook](https://docs.google.com/spreadsheets/d/1ie1-EnDy9Bronskn_WPL6TyGaCQz5-BtpbeHAO6R3cM/edit?gid=213370153#gid=213370153).
