# Organizer dataset

The app imports the organizer archive, not invented records. Download the archive referenced in the project brief (the same URL used in CI) and extract it to `data/twiggy_genie_v1/`. It must contain `restaurants.json`, `dishes.json`, and `intents.json`.

Expected: 120 restaurants, 3,000 dishes and 40 official intents. Run `npm run inspect:data` before seeding. Apply the committed migrations and run `npm run db:seed` only against the intended demo/local database. Raw dataset files are Git-ignored; the application retains stable IDs and excludes raw restaurant description instructions from imported rows. The evaluation runner reads the source JSON independently. Dataset source: https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip (organizer archive referenced by CI).
