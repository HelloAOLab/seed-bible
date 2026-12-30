-- The reading plan a showcase features, beside or instead of its playlist, by
-- its `{recordName}.{address}` locator. The page reads the plan itself.

ALTER TABLE showcases ADD COLUMN reading_plan TEXT;
