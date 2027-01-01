# Verse image backgrounds

The photos people can put behind a verse in the "Share as image" editor.

All of them are in the public domain (CC0), so they can be shared freely and need no credit on the image. They were published on Unsplash before June 2017, when it still released photos under CC0, and come from Wikimedia Commons' archive of them, which records each one's license. Photos published on Unsplash since then use its own license, which isn't public domain.

| Photo             | By                 | Source                                                                                                                            |
| ----------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `above-clouds`    | Liane Metzler      | <https://commons.wikimedia.org/wiki/File:Summer_above_the_clouds_(Unsplash).jpg>                                                  |
| `autumn-path`     | Lukas H            | <https://commons.wikimedia.org/wiki/File:Autumn_orchard_path_(Unsplash).jpg>                                                      |
| `bible-leaves`    | Aaron Burden       | <https://commons.wikimedia.org/wiki/File:Bokeh_photo_of_an_English_Bible,_opened_at_Psalm_143,_with_fallen_leaves_(Unsplash).jpg> |
| `country-church`  | Lydia Harper       | <https://commons.wikimedia.org/wiki/File:Hellnar_Church,_Iceland_(Unsplash).jpg>                                                  |
| `cross-clouds`    | Aaron Burden       | <https://commons.wikimedia.org/wiki/File:A_silhouette_of_a_cross_at_sunrise_by_Aaron_Burden_(Unsplash).jpg>                       |
| `cross-sunset`    | Aaron Burden       | <https://commons.wikimedia.org/wiki/File:Cross_and_sunset_(Unsplash).jpg>                                                         |
| `desert-dunes`    | Red Morley Hewitt  | <https://commons.wikimedia.org/wiki/File:Desert_Sunrise_(Unsplash).jpg>                                                           |
| `forest-light`    | Kristine Weilert   | <https://commons.wikimedia.org/wiki/File:Sunrise_breaking_into_the_forest_(Unsplash).jpg>                                         |
| `lone-tree`       | Johann Siemens     | <https://commons.wikimedia.org/wiki/File:Tree_in_green_wheat_field_(Unsplash).jpg>                                                |
| `mountain-sunset` | Sam Ferrara        | <https://commons.wikimedia.org/wiki/File:Matterhorn_sunset_2016_(Unsplash).jpg>                                                   |
| `ocean-wave`      | Tim Marshall       | <https://commons.wikimedia.org/wiki/File:Splashing_wave_from_within_(Unsplash).jpg>                                               |
| `open-bible`      | Ben White          | <https://commons.wikimedia.org/wiki/File:Church_Reading_(Unsplash).jpg>                                                           |
| `pink-flowers`    | Chloe Si           | <https://commons.wikimedia.org/wiki/File:Dancing_in_the_meadow_at_dusk_(Unsplash).jpg>                                            |
| `rocky-shore`     | Austin Neill       | <https://commons.wikimedia.org/wiki/File:Little_Corona_Beach_sunrise_(Unsplash).jpg>                                              |
| `sheep`           | Ariana Prestes     | <https://commons.wikimedia.org/wiki/File:Sheep_in_field_(Unsplash).jpg>                                                           |
| `snowy-mountains` | Scott Webb         | <https://commons.wikimedia.org/wiki/File:Green_valley_in_the_white_mountains_(Unsplash).jpg>                                      |
| `starry-sky`      | Vincentiu Solomon  | <https://commons.wikimedia.org/wiki/File:Sublime_purple_night_sky_(Unsplash).jpg>                                                 |
| `sunlit-sea`      | Daniel Delle Donne | <https://commons.wikimedia.org/wiki/File:Sunrise_reflecting_over_ocean_(Unsplash).jpg>                                            |
| `turquoise-lake`  | Rotem Avi-Tal      | <https://commons.wikimedia.org/wiki/File:Peyto_Lake,_Canada.jpg>                                                                  |
| `wheat-field`     | Markus Siemens     | <https://commons.wikimedia.org/wiki/File:Grain_Crop_(Unsplash).jpg>                                                               |

## Adding a photo

1. Check that its license is CC0 or public domain, and add it to the table.
2. Crop it to 1080 × 1920 (9:16), the tallest shape, and save it as `verse-bg-<name>.webp`. The square and portrait shapes use the middle of it, so keep the subject there.
3. Save a 180 × 240 copy as `verse-bg-<name>-thumb.webp`.
4. Add it to `GALLERY_PHOTOS` in `../verseImageBackgrounds.ts`, and its label to `i18n/en.json`.

Keep the `verse-bg-` prefix: it's how `vite.config.ts` leaves these files out of what every visitor downloads for offline use.
