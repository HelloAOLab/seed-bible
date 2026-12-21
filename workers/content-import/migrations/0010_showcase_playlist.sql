-- The playlist a showcase features as the ministry's current series, by its
-- {recordName}.{address} locator.

ALTER TABLE showcases ADD COLUMN playlist TEXT;
