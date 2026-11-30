# CS2 Sites

**https://cs2sites.github.io/** — an open directory of the best Counter-Strike 2 websites and tools.

Case opening simulators, esports news and stats, demo review, Steam ID and cheater checkers, grenade lineups, crosshair and settings tools, team finders, skin marketplaces, price trackers, float checkers, trade-up calculators and more. Every site has its own page with alternatives and comments.

CS2 Sites is a directory, not a review site. Being listed is not an endorsement. Not affiliated with Valve.

## Add a site (free)

Anyone can add a site: **[open the "Add a site" form](https://github.com/cs2sites/cs2sites.github.io/issues/new?template=add-site.yml)**. Every submission is checked automatically and, if it passes, goes live within a few minutes.

- **One listing per domain.** Other pages or subdomains of a listed site can't be added.
- The site must be about CS2, load over HTTPS and not redirect to another domain.
- Description 20–160 characters, plain text, no links.
- Up to 3 sites per person; GitHub account at least 7 days old.
- No phishing, fake Steam logins, malware or "free skins" scams.
- Gambling and betting sites only in the 18+ categories; their links are nofollow.

Broken, wrong or scam listing? **[Report it](https://github.com/cs2sites/cs2sites.github.io/issues/new?template=report.yml)**.

## How it works

- `sites.json` holds every listing.
- `build.mjs` generates the site (home, category pages, a page per tool, sitemap) into `_site/`.
- `add-site.mjs` checks "Add a site" submissions in GitHub Actions and adds approved sites to `sites.json`.
- Comments on tool pages use GitHub Discussions.
