# Explosion Machine

The published page of Explosion Machine, a map of breakthroughs and what they unlock: https://explosionmachine.com

This repository holds only the built page. It is rewritten by an automated job after each run
(daily, plus a weekly review), one commit per update, so any earlier state can be recovered from
the history. The analysis is compiled automatically from public sources by AI models and is not
checked by a person.

The spoken briefs are not stored in this repository. Each one is an asset of a monthly release
(audio-YYYY-MM). When the page is deployed, the workflow in .github/workflows/pages.yml fetches the
episodes listed in audio.json from those releases, checks each one's sha256, and serves them beside
the page under audio/.
