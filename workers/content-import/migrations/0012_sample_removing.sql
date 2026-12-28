-- Set while a showcase's "remove" is deleting the sample, so a claim can't
-- take it over halfway. A removal that never finished stops counting after
-- a short while (REMOVAL_HOLD_MS), so the sample can be claimed again.

ALTER TABLE samples ADD COLUMN removing_at INTEGER;
