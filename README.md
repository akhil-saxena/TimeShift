<img src="icons/icon128.png" width="72" alt="TimeShift icon">

# TimeShift — Global Timezone Converter

Chrome extension that converts any time between timezones. Type it, paste it, or right-click a time on any page. Open it with `Alt+Shift+T` (`Option+Shift+T` on Mac).

## Install

**[Download TimeShift.zip](https://github.com/akhil-saxena/TimeShift/releases/latest/download/TimeShift.zip)**

1. Download and unzip
2. Open `chrome://extensions`
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** and select the unzipped folder
5. Pin the TimeShift icon to your toolbar

## Features

- **Type, paste or right-click** — enter a time in the popup, or select text like `3 PM EST` on any page and right-click to convert it
- **Reads messy text** — handles lines such as `12 PM (GMT-5:00) Eastern [US & Canada]` and tells CST (US Central or China), IST (India or Israel) and BST (British or Bangladesh) apart from context
- **Live clock** — with nothing typed, the popup shows the current time in your target zone
- **Extra zones** — keep up to five zones you check often; every conversion shows in all of them
- **Time ranges** — converts `2 PM - 4 PM EST`, including ranges that cross midnight
- **Several times at once** — for `Doors 7pm, show 8pm CST` the first is the main result and the rest are listed below it
- **Relative days** — understands `tomorrow 9:30 Berlin` and `next Friday 3pm CET`
- **Forgiving about EST and EDT** — `3pm EST` in July is read as New York time, with a note that New York is on EDT then
- **Day changes** — shows the date in the target zone and marks `+1 day` or `-1 day`
- **Click to copy** — click the result, or any extra zone, to copy it
- **Keyboard** — open with `Alt+Shift+T` (`Option+Shift+T` on Mac); in the zone picker use the arrow keys and Enter
- **Light and dark** — follows the system theme, or pick one

## Settings

Open them with the sliders button at the top right of the popup.

| Setting | What it does |
| --- | --- |
| Theme | System, light or dark |
| Time format | 12-hour or 24-hour |
| Show seconds | Adds seconds to every time |
| Home timezone | Detected from your computer, or one you choose |
| Remember the zones I pick | Keeps the last From and To for next time |
| Right-click converts to my home zone | Times selected on a page always show in your home zone |
| Copy | Both times (`3:00 PM New York → 1:30 AM Kolkata`) or the result only |
| Clear settings and saved zones | Returns the extension to how it was installed |

## Supported Formats

Works with messy real-world text from emails, calendars, sports sites, and more:

```
3:00 PM EST
12 PM (GMT-5:00) Eastern [US & Canada]
Webinar at 2:00 PM EST
The ceremony begins at 7:00 PM CET on March 20th
Kickoff: 8 PM ET (Saturday, March 15)
3pm BST / 10am ET
14:00 - 15:30 CET
9-5 PST
tomorrow 9:30 Berlin
half past 3 pm GMT
0900 UTC
2026-03-08T02:30:00-05:00
```

## Privacy

TimeShift collects nothing and never connects to the internet. Your settings and saved zones are kept in your browser only, and it asks for two permissions: `contextMenus` for the right-click option and `storage` for those preferences. See the full [privacy policy](PRIVACY_POLICY.md).

## Development

```bash
npm install
npm test          # unit tests
npm run build     # builds libs/chrono.bundle.js
npm run package   # builds TimeShift.zip
```

## License

[MIT](LICENSE). The bundled Geist and Geist Mono fonts are under the [SIL Open Font License](fonts/OFL.txt).
