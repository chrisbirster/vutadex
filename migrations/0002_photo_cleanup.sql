-- The revision-checked wardrobe write and photo revocation commit together.
-- Only previously attached photos are candidates. A concurrent upload can
-- exist in photos before a client has had a chance to attach it.
CREATE TABLE photo_cleanup (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
--> statement-breakpoint
CREATE TRIGGER release_wardrobe_photos
AFTER UPDATE OF data ON wardrobes
BEGIN
  DELETE FROM photos
   WHERE user_id = OLD.user_id AND id IN (
     SELECT json_extract(value, '$.photo') FROM json_each(OLD.data, '$.items')
     EXCEPT
     SELECT json_extract(value, '$.photo') FROM json_each(NEW.data, '$.items')
   );
END;
--> statement-breakpoint
-- R2 operations cannot participate in a D1 transaction. Record the work in
-- the same transaction, then acknowledge it only after R2 confirms deletion.
CREATE TRIGGER queue_deleted_photos
AFTER DELETE ON photos
BEGIN
  INSERT OR IGNORE INTO photo_cleanup (user_id, id) VALUES (OLD.user_id, OLD.id);
END;
