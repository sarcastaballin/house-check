# house-check

One page that checks a Houston-area address for flood zone (today's map and the
new draft), reported crime and Superfund sites. Works on a phone or a laptop.

- `site/` is the page. It runs entirely in the browser and has no keys or logins.
- `scripts/build_crime.py` turns Houston police files into counts per map square.
- `.github/workflows/site.yml` rebuilds the crime counts and publishes the page
  on every change and twice a month.

## Sources and limits

- Draft flood zones: Harris County Flood Control District, MAAPnext. Not final.
- Current flood zones: FEMA, from the county's copy, which is dated on the page. Outside Harris
  County the zone is looked up from FEMA directly and not drawn.
- Crime: Houston Police Department public files, latest 12 complete months, counted
  in squares about 100 m wide. Often months behind. A count is not a risk.
  Violent means murder, sexual assault, robbery and serious assault.
- City crime rates outside Houston: FBI figures for 2023-2025, compiled by
  https://github.com/etrnalb/houston-crime-map (MIT license).
- Ground sinking: Harris-Galveston Subsidence District, 2021-2025. The low, some and
  fast cutoffs (0.2 and 0.4 inches a year) are this project's own.
- Superfund: EPA National Priorities List. State cleanup sites are not included.
- Property record: Harris Central Appraisal District. Year built, remodel year, living area and the previous year's value come from the City of Houston's copy of its records. The owner's name is shown as the county lists it and is not stored. Mailing addresses are never shown.
- Drive times: OSRM on OpenStreetMap roads, without traffic. Address lookup: Esri.
- Addresses go to those services from the browser. Saved houses and places stay on
  the device.

## Setup

In Settings → Pages, set **Source** to **GitHub Actions**.

GitHub pauses scheduled jobs after 60 days without repository activity. The page
keeps working; to refresh crime data, open the Actions tab and re-enable or run
"Build and publish".

This is a screening aid, not a flood determination or a safety rating.
