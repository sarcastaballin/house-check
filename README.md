# house-check

One page that checks a Houston-area address for flood zone (today's map and the
new draft), reported crime and Superfund sites. Works on a phone or a laptop.

- `site/` is the page. It runs entirely in the browser and has no keys or logins.
- `scripts/build_crime.py` turns Houston police files into counts per address.
- Crime bubbles: police pin each crime to the street in front of the address. The map moves it onto the matching lot using the city's property records. If the number isn't listed but one big complex sits right in front on the same side, it goes there. Otherwise it stays on the street.
- `.github/workflows/site.yml` rebuilds the crime counts and publishes the page
  on every change and twice a month.

## One-tap checks

### iPhone

1. Open the Shortcuts app, tap **+**, and name the shortcut **Check this House**.
2. Tap **ⓘ** and turn on **Show in Share Sheet**. Set it to receive **URLs** and **Text**.
   Set "If there's no input" to **Get Clipboard**.
3. Add **Expand URL** with **Shortcut Input**. The HAR app shares short links, and this opens them up.
4. Add **URL Encode** (set to Encode) with **Expanded URL**.
5. Add **Open URLs** with this address, followed directly by **URL Encoded Text**:
   `https://sarcastaballin.github.io/house-check/#q=`

Then in HAR, tap Share, scroll down and choose Check this House. If it isn't there,
tap Edit Actions and add it. To give it to someone else, press and hold the
shortcut, then Share, then Copy iCloud Link.

### Laptop

Make a new bookmark named "Check this house" and paste this as its address. Click
it on any HAR listing.

```
javascript:void(window.open('https://sarcastaballin.github.io/house-check/#q='+encodeURIComponent(location.href)))
```

## Sources and limits

- Draft flood zones: Harris County Flood Control District, MAAPnext. Not final.
- Current flood zones: FEMA, from the county's copy, which is dated on the page. Outside Harris
  County the zone is looked up from FEMA directly and not drawn.
- Crime: Houston Police Department public files, latest 12 complete months, at the address
  police publish. The card and the map count the same reports within half a mile. About 2%
  of reports have no map point, and hours can be the earliest possible time. Often months
  behind. A count is not a risk. "Typical" is the middle Houston area, counted in squares.
  Violent means murder, sexual assault, robbery and serious assault.
- City crime rates outside Houston: FBI figures for 2023-2025, compiled by
  https://github.com/etrnalb/houston-crime-map (MIT license).
- Ground sinking: Harris-Galveston Subsidence District, 2021-2025. The low, some and
  fast cutoffs (0.2 and 0.4 inches a year) are this project's own.
- Superfund: EPA National Priorities List. State cleanup sites are not included.
- Property record: Harris Central Appraisal District. Year built, remodel year, living area and the previous year's value come from the City of Houston's copy of its records. The owner's name is shown as the county lists it and is not stored. Mailing addresses are never shown.
- Next door: the City of Houston's copy of the appraisal records, which can be a year or
  more old. New means built in the last four years. Private streets, retention land,
  utility land and thin strips are left out. Covers a quarter mile in Harris County. Shop names in the popups come from OpenStreetMap (© OpenStreetMap contributors, ODbL), refreshed with the twice-monthly build; volunteers keep it up, so some places are missing or out of date. "Builder's empty lot" is land held as homebuilder inventory.
- Drive times: OSRM on OpenStreetMap roads, without traffic. Address lookup: Esri.
- Addresses go to those services from the browser. Saved houses and places stay on
  the device.

## Setup

In Settings → Pages, set **Source** to **GitHub Actions**.

GitHub pauses scheduled jobs after 60 days without repository activity. The page
keeps working; to refresh crime data, open the Actions tab and re-enable or run
"Build and publish".

This is a screening aid, not a flood determination or a safety rating.
