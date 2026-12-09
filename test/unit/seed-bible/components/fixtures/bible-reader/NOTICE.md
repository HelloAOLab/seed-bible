These are unchanged standard-format Free Use Bible API chapter responses fetched
on 2026-12-07, copied from Bible Core's test fixtures. JSON whitespace is the only
formatting applied to the original responses.

- `bsb-jhn-3.json`, `bsb-psa-23.json`, `bsb-luk-2.json`: Berean Standard Bible
  (`BSB`), https://berean.bible/. The API reports public domain, attribution not
  required. This status has not been independently confirmed with the publisher.
- `arb-vdv-psa-23.json`: Arabic Van Dyck Bible (`arb_vdv`),
  https://ebible.org/Scriptures/details.php?id=arb-vd. The API reports public domain,
  attribution not required. This status has not been independently confirmed with
  the publisher.
- `ukr-pan-gen-25.json`: Ukrainian Bible by P. Kulish (`ukr_pan`), translated by
  Panteleimon Kulish, with Ivan Semenovych Nechui-Levytsky and Ivan Pavlovych Puluj.
  Public domain according to both the API and the source at
  https://ebible.org/Scriptures/details.php?id=ukr1871.

Source endpoints: `https://bible.helloao.org/api/{translation}/{book}/{chapter}.json`.
The response files retain the original translation and license metadata. These
data have their own terms, separate from Bible Core's MIT code license.
