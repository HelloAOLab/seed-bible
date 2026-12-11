-- Who sees a followed feed's entries: an item filter (always | translation),
-- NULL for the default. See docs/custom-content-database.md §4.4.
ALTER TABLE feeds ADD COLUMN audience_filter TEXT;
-- The translation, when audience_filter is 'translation'.
ALTER TABLE feeds ADD COLUMN audience_translation TEXT;
