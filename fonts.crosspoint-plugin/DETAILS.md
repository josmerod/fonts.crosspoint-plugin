**Precompiled font families for your reader, each shown in its own type, installed and switched from the web UI.**

## What it does

- Browse the catalogue of `.cpfont` families as a specimen sheet: most rows start with two lines of a page set in the family, as the reader draws it.
- Filter by purpose (Reading, Interface, Mono, Script, Display), by what is Installed, or by Accessibility when the catalogue tags families for it; or search by name, purpose or licence.
- Install straight to the SD card with the Reader set (12, 14, 16 and 18 pt) by default, or pick sizes from 6 to 18 pt.
- Switch the reading font from the page: at once when the reader takes it, else with a note that a restart is needed.
- Remove families, reinstall one you took off, and replace a family the catalogue renamed.

## How to use it

This plugin works in the web UI; the reader only needs it installed.

- Start File Transfer on the reader and open its web page in a browser.
- Open the Plugins page of that site. The Fonts panel is on it.
- Under **Add a font**, search or pick a chip, then press **Install**. For other sizes, open **Sizes** first.
- Under **On your reader**, press **Use** on a family to read with it. The line under a fresh install has **Use this font**, which does the same.
- **Remove** takes a whole family off the card. It asks first when that family is the one you read with.

## Good to know

- The reader holds at most 128 installed families; the line at the top counts them, and **Install** says so at the limit.
- A family removed under **On your reader** leaves a **Reinstall** button, which brings it back with the sizes chosen in its row.
- When cp-fonts renames a family you have, its row says so and offers **Replace**. Press **Replace** to install the new family and then take the old one off; **Replace all** does it for every renamed family at once.
- **More**, under a family, holds its description, a few pages set in it, its licence and where it comes from.
- The catalogue is rebuilt on its own, so new families appear without a plugin update. Under **Use another catalogue**, paste the URL of another `catalog/fonts.json` and press **Save**.
- Fonts keep their upstream licences; each family links to its licence text. This plugin's code is MIT.
