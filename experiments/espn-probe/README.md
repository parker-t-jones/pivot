# ESPN league probe

Run from the repo root after `pnpm install`. Enter the season, NFL week, and space-separated league IDs when prompted. Use IDs from league participants who agreed to the capture. Include a public league and a private league if available, and an undrafted league if you want to capture that state.

```bash
printf 'ESPN season: '; read -r season
printf 'NFL week: '; read -r week
printf 'ESPN league IDs (space-separated): '; read -r league_ids
printf '%s\n' "$league_ids" | xargs pnpm exec tsx experiments/espn-probe/probe.ts --season "$season" --week "$week"
```

The probe sends five unauthenticated GETs per league, one per view and one with all four views. Every request uses the supplied scoring period. An HTTP error such as a private league's 401 is captured as a response and the probe continues.

- Find the response fixtures in `services/api/src/providers/__fixtures__/espn/`. Each fixture contains the HTTP status, body format, and redacted body.
- Find the shape and lineup observations in `experiments/espn-probe/out/summary.md`. The report includes each observed slot and its player position ID, plus schedule pairings. Starter values are provisional guesses from slot IDs. A null value means the slot was unclassified.
- Before committing, format the generated files with `pnpm exec prettier --write services/api/src/providers/__fixtures__/espn` so `pnpm format:check` stays green.
- Review the generated files before committing them. Text values are replaced with keyed hashes (HMAC with a random key made fresh for each run and never saved), except for a small set of recognized generic error messages. ESPN's numeric player, team, and matchup IDs remain available to correlate lineups and pairings. Aliases are consistent within one run but change between runs, and they can't be reversed into real names or league IDs, so capture all your leagues in a single run.
