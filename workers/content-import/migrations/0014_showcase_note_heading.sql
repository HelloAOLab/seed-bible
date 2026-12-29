-- The heading of a showcase's note ("Dear Groundwork team,"), which opens the
-- page as a letter. A showcase without one keeps the page's usual headline.

ALTER TABLE showcases ADD COLUMN note_heading TEXT;
