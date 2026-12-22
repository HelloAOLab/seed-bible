-- How a showcase's letter opens ("Dear Groundwork team,"). A showcase without
-- one keeps the page's usual headline.

ALTER TABLE showcases ADD COLUMN greeting TEXT;
