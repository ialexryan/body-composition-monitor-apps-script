# Body Composition Monitor

This project is a standalone Google Apps Script that pulls weight and body-fat data from the Google Health API, writes normalized history and daily metrics into a Google Sheet, and emails a compact cut-monitor digest on a fixed schedule.

The final architecture is:

- Google Health API as the data source
- a standalone Apps Script project as the runtime
- one Google Sheet as the backing store and operator view
- a stored Google OAuth refresh token in Script Properties for unattended API access

## What It Does

Each sync:

- fetches weight and body-fat data from Google Health
- normalizes timestamps and applies a `4:00 AM` day rollover
- collapses each day to one selected weight and one paired body-fat reading
- recomputes trend, pace, noise, and verdict metrics
- refreshes the backing sheets

Each digest email includes:

- 14d pace
- 28d pace
- trend weight
- body-fat trend
- 28d body-fat pace
- recent scale noise
- verdict

## Default Behavior

- Time zone: `America/Los_Angeles`
- Day rollover hour: `4:00 AM`
- Daily sync: every day at `2:00 PM`
- Digest schedule: Wednesday and Sunday at `8:00 AM`
- Weight selection: daily `MIN`
- Body-fat selection: `PAIRED`
- Target pace band: `-0.9` to `-0.6 lb/week`

## Sheets

The script maintains these tabs:

- `raw_weight_logs`
- `raw_body_fat_logs`
- `daily_metrics`
- `digest_log`
- `setup_notes`

`setup_notes` is the main status page. It shows:

- whether Google Health auth is configured and working
- whether the daily sync and digest triggers are installed
- the last auth check, sync, and digest attempt
- the most recent runtime warning, if any
- the active schedule and key config values

## Runtime Model

The script is meant to run unattended.

- Google Health access is done with a stored refresh token, not an interactive Apps Script user session.
- A daily sync trigger keeps the sheet current even on non-digest days.
- The digest trigger performs a fresh sync and then sends the email.
- Runtime health is persisted in Script Properties and surfaced in `setup_notes`.

## Required Configuration

Set these Script Properties:

- `GOOGLE_HEALTH_CLIENT_ID`
- `GOOGLE_HEALTH_CLIENT_SECRET`
- `GOOGLE_HEALTH_REFRESH_TOKEN`
- `SPREADSHEET_ID`

Optional Script Properties:

- `EMAIL_TO`
  If omitted, the script tries to use the effective user email.
- `ENABLE_EMAIL`
  Defaults to `true`.

## Cloud / OAuth Setup

The Apps Script project should be linked to a standard Google Cloud project with these APIs enabled:

- Apps Script API
- Google Sheets API
- Google Drive API
- Google Health API

The Cloud project also needs:

- a published OAuth app
- Google Health scope access for `https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly`
- a desktop OAuth client for minting refresh tokens locally

The Apps Script itself uses the stored refresh token after setup; it does not rely on an interactive Apps Script consent flow for ongoing Google Health access.

## Local Helpers

This repo includes a few local helpers for development and setup:

- `pnpm build`
  Syntax-checks the Apps Script source and validates the manifest JSON.
- `pnpm test`
  Runs unit tests for the pure analytics module.
- `pnpm remote:run <functionName> [args...]`
  Calls Apps Script functions through the Execution API.
- `pnpm oauth:google-health -- --client /path/to/credentials.json`
  Opens a local loopback OAuth flow in Brave and prints a client ID, client secret, and refresh token payload suitable for `configureProject(...)`.

## Main Script Functions

Primary entrypoints:

- `configureProject(settings)`
- `setTrackingSpreadsheet(spreadsheetId)`
- `createTrackingSpreadsheet(name)`
- `getConfigurationStatus()`
- `setupProject()`
- `getGoogleHealthAccessStatus()`
- `syncHealthDataNow()`
- `sendDigestNow()`
- `setupNotes()`

Scheduling entrypoints:

- `scheduledSync()`
- `scheduledDigest()`

## Recommended Setup Flow

1. Create the standalone Apps Script project and link it to a standard Google Cloud project.
2. Enable the required Google APIs in that Cloud project.
3. Create a desktop OAuth client and mint a Google Health refresh token.
4. Create a Google Sheet that will act as the backing store.
5. Set Script Properties with `configureProject(...)`.
6. Bind the sheet with `setTrackingSpreadsheet(...)` or `createTrackingSpreadsheet(...)`.
7. Run `getGoogleHealthAccessStatus()` to validate Google Health access.
8. Run `setupProject()` to create tabs and install triggers.
9. Run `syncHealthDataNow()` and `sendDigestNow()` once as smoke tests.

## Repository Files

- `fitbit_cut_monitor_Code.gs`
  Apps Script runtime, Google Health fetches, sheet writes, digests, triggers, and status tracking
- `fitbit_cut_monitor_analytics.js`
  Pure analytics and normalization logic shared by Apps Script and local tests
- `appsscript.json`
  Apps Script manifest
- `scripts/build.mjs`
  Local syntax/manifest validation
- `scripts/run_apps_script.mjs`
  Execution API runner
- `scripts/google_health_oauth.mjs`
  Local OAuth helper for minting refresh tokens
- `test/fitbit_cut_monitor_analytics.test.js`
  Unit tests for the analytics module
