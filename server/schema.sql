CREATE TABLE IF NOT EXISTS members (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password text NOT NULL,
  name text NOT NULL,
  approved boolean NOT NULL DEFAULT false,
  admin boolean NOT NULL DEFAULT false,
  photo text NOT NULL DEFAULT '',
  email_updates boolean NOT NULL DEFAULT true,
  push_updates boolean NOT NULL DEFAULT true,
  calendar_token text NOT NULL UNIQUE
);

ALTER TABLE members ADD COLUMN IF NOT EXISTS calendar_prompt_seen boolean NOT NULL DEFAULT false;
ALTER TABLE members ADD COLUMN IF NOT EXISTS owner boolean NOT NULL DEFAULT false CHECK (NOT owner OR (admin AND approved));
CREATE UNIQUE INDEX IF NOT EXISTS members_single_owner ON members(owner) WHERE owner;
ALTER TABLE members ADD COLUMN IF NOT EXISTS birthday date;
ALTER TABLE members ADD COLUMN IF NOT EXISTS nicknames text[] NOT NULL DEFAULT '{}';
ALTER TABLE members ADD COLUMN IF NOT EXISTS category text CHECK (category IN ('core', 'ad_on', 'circle'));

CREATE TABLE IF NOT EXISTS crew_race_points (
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  season integer NOT NULL,
  points integer NOT NULL CHECK (points >= 0),
  PRIMARY KEY (member_id, season)
);

CREATE TABLE IF NOT EXISTS sessions (
  token text PRIMARY KEY,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  expires timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS lago_groups (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE
);

ALTER TABLE lago_groups ADD COLUMN IF NOT EXISTS photo text;

CREATE TABLE IF NOT EXISTS group_members (
  group_name text NOT NULL,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  PRIMARY KEY (group_name, member_id)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='group_members'::regclass AND conname='group_members_group_fk') THEN
    INSERT INTO lago_groups (id,name) VALUES ('Lago Nostre','Lago Nostre'),('Lago Plus','Lago Plus')
      ON CONFLICT DO NOTHING;
    ALTER TABLE group_members DROP CONSTRAINT IF EXISTS group_members_group_name_check;
    ALTER TABLE group_members ADD CONSTRAINT group_members_group_fk
      FOREIGN KEY (group_name) REFERENCES lago_groups(id) ON DELETE CASCADE;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS events (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  host_id integer NOT NULL REFERENCES members,
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  place text NOT NULL,
  note text NOT NULL,
  people integer[] NOT NULL,
  groups text[] NOT NULL,
  cancelled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE events ADD COLUMN IF NOT EXISTS ends_at timestamptz CHECK (ends_at > starts_at);
ALTER TABLE events ADD COLUMN IF NOT EXISTS photo text NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN IF NOT EXISTS rsvp_deadline timestamptz;

CREATE TABLE IF NOT EXISTS event_hosts (
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  PRIMARY KEY (event_id, member_id)
);
INSERT INTO event_hosts (event_id, member_id) SELECT id, host_id FROM events ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS responses (
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('Going', 'Maybe', 'Declined')),
  PRIMARY KEY (event_id, member_id)
);

CREATE TABLE IF NOT EXISTS event_attendance (
  event_id integer PRIMARY KEY REFERENCES events ON DELETE CASCADE,
  host_ids integer[] NOT NULL,
  guest_ids integer[] NOT NULL,
  revision integer NOT NULL DEFAULT 1
);
ALTER TABLE event_attendance ADD COLUMN IF NOT EXISTS confirmed boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS member_points (
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  category text NOT NULL CHECK (category <> ''),
  source_type text NOT NULL CHECK (source_type <> ''),
  source_id text NOT NULL CHECK (source_id <> ''),
  event_id integer REFERENCES events ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount <> 0),
  earned_at timestamptz NOT NULL,
  PRIMARY KEY (source_type, source_id, category, member_id)
);

CREATE INDEX IF NOT EXISTS member_points_history ON member_points(member_id, earned_at);
CREATE INDEX IF NOT EXISTS member_points_reporting ON member_points(earned_at, category, member_id);
CREATE INDEX IF NOT EXISTS member_points_event ON member_points(event_id);

CREATE OR REPLACE VIEW confirmed_event_point_awards AS
SELECT a.event_id, m.id AS member_id, award.category, e.ends_at AS earned_at
FROM event_attendance a
JOIN events e ON e.id = a.event_id
CROSS JOIN LATERAL (
  SELECT unnest(a.guest_ids) AS member_id, 'attendance' AS category
  UNION ALL
  SELECT unnest(a.host_ids), 'hosting'
) award
JOIN members m ON m.id = award.member_id
WHERE a.confirmed AND e.ends_at IS NOT NULL;

CREATE OR REPLACE FUNCTION sync_event_point_awards() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM member_points p
  WHERE p.source_type = 'event_attendance' AND p.source_id = NEW.event_id::text
    AND p.category IN ('attendance', 'hosting')
    AND NOT EXISTS (
      SELECT 1 FROM confirmed_event_point_awards a
      WHERE a.event_id = NEW.event_id AND a.member_id = p.member_id AND a.category = p.category
    );

  INSERT INTO member_points (member_id, category, source_type, source_id, event_id, amount, earned_at)
  SELECT member_id, category, 'event_attendance', event_id::text, event_id, 1, earned_at
  FROM confirmed_event_point_awards
  WHERE event_id = NEW.event_id
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_event_point_awards ON event_attendance;
CREATE TRIGGER sync_event_point_awards AFTER INSERT OR UPDATE ON event_attendance
FOR EACH ROW EXECUTE FUNCTION sync_event_point_awards();

INSERT INTO member_points (member_id, category, source_type, source_id, event_id, amount, earned_at)
SELECT member_id, category, 'event_attendance', event_id::text, event_id, 1, earned_at
FROM confirmed_event_point_awards
ON CONFLICT DO NOTHING;

CREATE OR REPLACE VIEW active_member_points AS
SELECT p.*
FROM member_points p
LEFT JOIN events e ON e.id = p.event_id
WHERE p.event_id IS NULL OR NOT e.cancelled;

CREATE OR REPLACE VIEW event_guests AS
SELECT e.id AS event_id, m.id AS member_id
FROM events e
JOIN members m ON m.approved AND m.id <> e.host_id
  AND NOT EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id=e.id AND h.member_id=m.id)
  AND (m.id = ANY(e.people) OR EXISTS (
    SELECT 1 FROM group_members g WHERE g.member_id = m.id AND g.group_name = ANY(e.groups)
  ));

CREATE TABLE IF NOT EXISTS push_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  public_key text NOT NULL,
  private_key text NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint text PRIMARY KEY,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  subscription jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS push_jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  kind text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE push_jobs ALTER COLUMN event_id DROP NOT NULL;
ALTER TABLE push_jobs ADD COLUMN IF NOT EXISTS registration_id integer REFERENCES members ON DELETE CASCADE;
ALTER TABLE push_jobs ADD COLUMN IF NOT EXISTS deleted_event_id integer;
ALTER TABLE push_jobs ADD COLUMN IF NOT EXISTS deleted_event_title text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='push_jobs'::regclass AND conname='push_jobs_target_check') THEN
    ALTER TABLE push_jobs DROP CONSTRAINT IF EXISTS push_jobs_check;
    ALTER TABLE push_jobs ADD CONSTRAINT push_jobs_target_check CHECK (
      (deleted_event_id IS NULL AND deleted_event_title IS NULL AND (
        (kind = 'registration' AND registration_id IS NOT NULL AND event_id IS NULL)
        OR (kind <> 'registration' AND registration_id IS NULL AND event_id IS NOT NULL)
      ))
      OR (kind = 'cancelled' AND event_id IS NULL AND registration_id IS NULL
        AND deleted_event_id IS NOT NULL AND deleted_event_title IS NOT NULL)
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION queue_registration_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO push_jobs (registration_id,member_id,kind)
    SELECT NEW.id,id,'registration' FROM members WHERE approved AND admin;
  PERFORM pg_notify('lago_changes', 'push');
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS registration_push ON members;
CREATE TRIGGER registration_push AFTER INSERT ON members FOR EACH ROW
  WHEN (NOT NEW.approved) EXECUTE FUNCTION queue_registration_push();
CREATE OR REPLACE FUNCTION queue_event_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO push_jobs (event_id,member_id,kind)
    SELECT NEW.id,g.member_id,CASE WHEN TG_OP='INSERT' THEN 'invitation'
      WHEN NEW.cancelled THEN 'cancelled' ELSE 'updated' END
    FROM event_guests g WHERE g.event_id=NEW.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS event_push ON events;
CREATE TRIGGER event_push AFTER INSERT OR UPDATE ON events FOR EACH ROW EXECUTE FUNCTION queue_event_push();

CREATE OR REPLACE FUNCTION signal_event_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  recipient integer;
BEGIN
  IF TG_TABLE_NAME = 'group_members' THEN
    FOR recipient IN SELECT coalesce(NEW.member_id, OLD.member_id)
      UNION SELECT e.host_id FROM events e WHERE coalesce(NEW.group_name, OLD.group_name)=ANY(e.groups)
      UNION SELECT eh.member_id FROM event_hosts eh JOIN events e ON e.id=eh.event_id WHERE coalesce(NEW.group_name, OLD.group_name)=ANY(e.groups)
      UNION SELECT g.member_id FROM event_guests g JOIN events e ON e.id=g.event_id
        WHERE coalesce(NEW.group_name, OLD.group_name)=ANY(e.groups) LOOP
      PERFORM pg_notify('lago_changes', recipient::text);
    END LOOP;
  ELSIF TG_TABLE_NAME IN ('responses', 'chat_messages') THEN
    FOR recipient IN SELECT member_id FROM event_guests WHERE event_id=NEW.event_id
      UNION SELECT member_id FROM event_hosts WHERE event_id=NEW.event_id LOOP
      PERFORM pg_notify('lago_changes', recipient::text);
    END LOOP;
    IF TG_TABLE_NAME = 'chat_messages' THEN
      INSERT INTO push_jobs(event_id,member_id,kind)
        SELECT NEW.event_id,participants.member_id,'chat' FROM (
          SELECT member_id FROM event_hosts WHERE event_id=NEW.event_id
          UNION SELECT member_id FROM event_guests WHERE event_id=NEW.event_id
        ) participants WHERE participants.member_id<>NEW.sender_id;
      PERFORM pg_notify('lago_changes', 'push');
    END IF;
  ELSE
    FOR recipient IN SELECT member_id FROM event_guests WHERE event_id=NEW.id
      UNION SELECT member_id FROM event_hosts WHERE event_id=NEW.id
      UNION SELECT NEW.host_id
      UNION SELECT unnest(OLD.people)
      UNION SELECT unnest(a.guest_ids || a.host_ids) FROM event_attendance a WHERE a.event_id=NEW.id
      UNION SELECT member_id FROM group_members WHERE group_name=ANY(OLD.groups) LOOP
      PERFORM pg_notify('lago_changes', recipient::text);
    END LOOP;
    IF TG_OP='INSERT' THEN
      INSERT INTO event_hosts (event_id,member_id) VALUES (NEW.id,NEW.host_id) ON CONFLICT DO NOTHING;
      INSERT INTO push_jobs (event_id,member_id,kind) VALUES (NEW.id,NEW.host_id,'created');
    END IF;
    PERFORM pg_notify('lago_changes', 'push');
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS event_change ON events;
CREATE TRIGGER event_change AFTER INSERT OR UPDATE ON events FOR EACH ROW EXECUTE FUNCTION signal_event_change();

CREATE OR REPLACE FUNCTION signal_event_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  recipient integer;
BEGIN
  FOR recipient IN SELECT member_id FROM event_guests WHERE event_id=OLD.id
    UNION SELECT member_id FROM event_hosts WHERE event_id=OLD.id LOOP
    PERFORM pg_notify('lago_changes', recipient::text);
  END LOOP;
  IF OLD.cancelled THEN
    -- Detach pending cancellations before the event's foreign-key cascade.
    UPDATE push_jobs j SET event_id=NULL,deleted_event_id=OLD.id,deleted_event_title=OLD.title
      WHERE j.event_id=OLD.id AND j.kind='cancelled'
        AND EXISTS (SELECT 1 FROM event_guests g WHERE g.event_id=OLD.id AND g.member_id=j.member_id);
    IF FOUND THEN PERFORM pg_notify('lago_changes', 'push'); END IF;
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS event_deletion ON events;
CREATE TRIGGER event_deletion BEFORE DELETE ON events FOR EACH ROW EXECUTE FUNCTION signal_event_deletion();

CREATE OR REPLACE FUNCTION signal_event_host_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('lago_changes', coalesce(NEW.member_id, OLD.member_id)::text);
  PERFORM pg_notify('lago_changes', 'push');
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS event_host_change ON event_hosts;
CREATE TRIGGER event_host_change AFTER INSERT OR DELETE ON event_hosts FOR EACH ROW EXECUTE FUNCTION signal_event_host_change();
DROP TRIGGER IF EXISTS response_change ON responses;
CREATE TRIGGER response_change AFTER INSERT OR UPDATE ON responses FOR EACH ROW EXECUTE FUNCTION signal_event_change();
DROP TRIGGER IF EXISTS membership_change ON group_members;
CREATE TRIGGER membership_change AFTER INSERT OR DELETE ON group_members FOR EACH ROW EXECUTE FUNCTION signal_event_change();

CREATE TABLE IF NOT EXISTS chat_messages (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  sender_id integer NOT NULL REFERENCES members,
  client_id uuid NOT NULL,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(event_id, sender_id, client_id)
);
CREATE INDEX IF NOT EXISTS chat_history ON chat_messages(event_id, id);
CREATE TABLE IF NOT EXISTS chat_reads (
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  last_id integer NOT NULL,
  PRIMARY KEY(event_id, member_id)
);
DROP TRIGGER IF EXISTS message_change ON chat_messages;
CREATE TRIGGER message_change AFTER INSERT ON chat_messages FOR EACH ROW EXECUTE FUNCTION signal_event_change();

-- RSVP history preserves the commitment at the scoring cutoff.
CREATE TABLE IF NOT EXISTS race_rsvp_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  status text NOT NULL,
  recorded_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS race_rsvp_history_lookup
  ON race_rsvp_history(event_id,member_id,recorded_at DESC,id DESC);
INSERT INTO race_rsvp_history (event_id,member_id,status,recorded_at)
SELECT r.event_id,r.member_id,r.status,'-infinity'::timestamptz FROM responses r
WHERE NOT EXISTS (SELECT 1 FROM race_rsvp_history h WHERE h.event_id=r.event_id AND h.member_id=r.member_id);

CREATE OR REPLACE FUNCTION record_race_rsvp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN RETURN NEW; END IF;
  INSERT INTO race_rsvp_history (event_id,member_id,status,recorded_at)
  VALUES (NEW.event_id,NEW.member_id,NEW.status,clock_timestamp());
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER race_rsvp_changed AFTER INSERT OR UPDATE ON responses
FOR EACH ROW EXECUTE FUNCTION record_race_rsvp();

ALTER TABLE events ADD COLUMN IF NOT EXISTS race_score_revision integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS crew_event_results (
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('attended','organized','hosted','no_show')),
  drove boolean NOT NULL CHECK (NOT drove OR outcome <> 'no_show'),
  points integer GENERATED ALWAYS AS (
    CASE outcome WHEN 'attended' THEN 5 WHEN 'organized' THEN 6 WHEN 'hosted' THEN 12 ELSE -4 END
      + CASE WHEN drove THEN 2 ELSE 0 END
  ) STORED,
  PRIMARY KEY (event_id,member_id)
);

CREATE INDEX IF NOT EXISTS crew_event_results_member ON crew_event_results(member_id);
