Fonts installs precompiled font families on your reader. Browse the catalogue in the web UI, where each family is shown in its own type, filter by purpose or accessibility, install straight to the SD card and switch the reading font without leaving the page.

Install
-------

Get Fonts from the Plugin Hub (Home > Plugins on the reader, or the Plugin Hub card in the web UI). To install by hand, copy this folder to /.crosspoint/plugins/fonts/ on the SD card.

Use
---

1. Start File Transfer on the reader and open its web page in a browser on your phone or computer.
2. Open the Plugins page of that site. The Fonts panel is on it.
3. Under Add a font, most families start with two lines of a page set in the family, as the reader draws them. Search takes a name, a purpose or a licence; the chips narrow the list to Reading, Interface, Mono, Script or Display, to what is Installed, or to Accessibility when the catalogue tags families for it.
4. Press Install. It brings the Reader set (12, 14, 16 and 18 pt) from GitHub into the family's folder under /.fonts/ on the card, without the files passing through your browser. For other sizes, open Sizes first: every size from 6 to 18 pt is listed with its file size, and Reader and All tick a whole set at once.
5. Under On your reader, press Use on a family to read with it. It applies at once when the reader takes it; when it could not, the row says that a restart is needed. The line under a fresh install has Use this font, which does the same. The built-in font has a Use of its own, to go back to it.
6. Remove takes a whole family off the card. It asks first when that family is the one you read with.

Good to know
------------

- The reader holds at most 128 installed families, and the line at the top counts them. At the limit Install says so: remove a family first.
- A family removed under On your reader leaves a Reinstall button, which brings it back with the sizes chosen in its row.
- When cp-fonts renames a family you have, its row says so and offers Replace. Press Replace to install the new family and then take the old one off; Replace all does it for every renamed family at once.
- More, under a family, holds its description, a few pages set in it, its licence and where it comes from.
- The catalogue is rebuilt on its own, so new families appear without a plugin update. Under Use another catalogue, paste the URL of another catalog/fonts.json (a fork of josmerod/cp-fonts, for example) and press Save. A catalogue hosted behind a redirect works too.
- Fonts keep their upstream licences; each family links to its licence text. This plugin's code is MIT.
