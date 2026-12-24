-- How a showcase's contact signs the note: their title, and the address of an
-- image of their signature.

ALTER TABLE showcases ADD COLUMN contact_title TEXT;
ALTER TABLE showcases ADD COLUMN contact_signature_url TEXT;
