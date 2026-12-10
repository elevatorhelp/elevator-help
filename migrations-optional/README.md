# Optional D1 scripts (not deployed automatically)

Application deployments must not use this directory. The standard Wrangler
migration directory remains unchanged. Rolling back a Worker does not undo D1
changes.

## Restricted text-search pilot

The production configuration does not enable this pilot. For a separately
reviewed preview, allocate a dedicated empty D1, not the live archive or a
database with a pre-existing `archive_chunks` table. Apply
`0006_isolated_archive_text_pilot.sql` **first**. Seed a reviewed source subset
with a stable snapshot ID, exact publication, edition and citation, and evidence
of permission to use it. Use canonical publicly citable designations in
`public_reference`; a label does not attest that an edition is currently
applicable. Do not copy restricted source material into QA.

Run `0005_archive_text_search.sql` in that dedicated database, verify its index,
and seal the matching snapshot. A sealed snapshot may not be updated; stage a
new reviewed snapshot separately to replace it. Supply the dedicated binding
`ARCHIVE_TEXT_PILOT_DB`, the pinned `ARCHIVE_TEXT_PILOT_SNAPSHOT`, an explicitly
allowed verified Clerk subject in `ARCHIVE_TEXT_PILOT_USER_ID`, and the UTC
`ARCHIVE_TEXT_PILOT_EXPIRES_AT` in YYYY-MM-DDTHH:MM:SSZ format. Leave
`ARCHIVE_TEXT_SEARCH_ENABLED` unset until these checks pass. The pilot allows at
most five attempts per UTC day for that snapshot database, counts misses, and
does not fall back to the live archive when the pilot database fails.

Keep the pilot disabled unless its actual Cloudflare headroom and the approved
source scope are confirmed. Don't run the optional index rebuild on the live
archive as a shortcut. Turning off the flag immediately removes the optional
lookup without altering the ordinary text, exact-evidence and web paths.
