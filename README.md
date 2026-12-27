# house-check

One page that checks a Houston-area address for flood zone (today's map and the
new draft), reported crime and Superfund sites. Works on a phone or a laptop.

- `site/` is the page. It runs entirely in the browser and has no keys or logins.
- `scripts/build_crime.py` turns Houston police files into counts per map square.
- `.github/workflows/site.yml` rebuilds the crime counts and publishes the page
  on every change and twice a month.

Setup: in Settings → Pages, set **Source** to **GitHub Actions**.

GitHub pauses scheduled jobs after 60 days without repository activity. The page
keeps working; to refresh crime data, open the Actions tab and re-enable or run
"Build and publish".

This is a screening aid, not a flood determination or a safety rating.
