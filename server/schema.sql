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
ALTER TABLE members ADD COLUMN IF NOT EXISTS onboarding_stage text NOT NULL DEFAULT 'profile' CHECK (onboarding_stage IN ('profile', 'tour', 'complete'));
UPDATE members SET onboarding_stage='complete' WHERE onboarding_stage='tour';
ALTER TABLE members ADD COLUMN IF NOT EXISTS owner boolean NOT NULL DEFAULT false CHECK (NOT owner OR (admin AND approved));
CREATE UNIQUE INDEX IF NOT EXISTS members_single_owner ON members(owner) WHERE owner;
ALTER TABLE members ADD COLUMN IF NOT EXISTS birthday date;
ALTER TABLE members ADD COLUMN IF NOT EXISTS nicknames text[] NOT NULL DEFAULT '{}';
ALTER TABLE members ADD COLUMN IF NOT EXISTS password_reset_digest text;
ALTER TABLE members ADD COLUMN IF NOT EXISTS password_reset_requested_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS members_password_reset_digest ON members(password_reset_digest)
  WHERE password_reset_digest IS NOT NULL;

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
CREATE INDEX IF NOT EXISTS sessions_member_id ON sessions(member_id);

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
    INSERT INTO lago_groups (id,name) SELECT DISTINCT group_name,group_name FROM group_members WHERE true
      ON CONFLICT DO NOTHING;
    ALTER TABLE group_members DROP CONSTRAINT IF EXISTS group_members_group_name_check;
    ALTER TABLE group_members ADD CONSTRAINT group_members_group_fk
      FOREIGN KEY (group_name) REFERENCES lago_groups(id) ON DELETE CASCADE;
  END IF;
END;
$$;

-- Older addresses retain their per-membership permissions.
CREATE TABLE IF NOT EXISTS member_homes (
  member_id integer PRIMARY KEY REFERENCES members ON DELETE CASCADE,
  revision uuid NOT NULL,
  label text NOT NULL,
  egid bigint NOT NULL,
  lat double precision NOT NULL,
  lon double precision NOT NULL,
  footprint jsonb
);
ALTER TABLE member_homes ADD COLUMN IF NOT EXISTS all_crews boolean NOT NULL DEFAULT false;
ALTER TABLE group_members ADD COLUMN IF NOT EXISTS shared_home_revision uuid;
ALTER TABLE group_members ADD COLUMN IF NOT EXISTS chat_muted boolean NOT NULL DEFAULT false;
ALTER TABLE group_members ADD COLUMN IF NOT EXISTS chat_last_id integer NOT NULL DEFAULT 0;
ALTER TABLE group_members ADD COLUMN IF NOT EXISTS chat_joined_at timestamptz NOT NULL DEFAULT now();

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
ALTER TABLE events ADD COLUMN IF NOT EXISTS plus_one_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS event_plus_one_requests (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  requester_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  companion_id integer REFERENCES members ON DELETE CASCADE,
  guest_name text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  UNIQUE (event_id, requester_id),
  CHECK ((companion_id IS NOT NULL AND guest_name IS NULL) OR
         (companion_id IS NULL AND guest_name IS NOT NULL AND length(guest_name) BETWEEN 1 AND 100))
);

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

CREATE TABLE IF NOT EXISTS event_views (
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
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

CREATE TABLE IF NOT EXISTS event_carpool_departures (
  event_id integer PRIMARY KEY REFERENCES events ON DELETE CASCADE,
  meeting_point text NOT NULL CHECK (length(meeting_point) BETWEEN 1 AND 80)
);

CREATE TABLE IF NOT EXISTS event_carpools (
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  driver_id integer NOT NULL,
  meeting_point text,
  departure time,
  seats integer,
  PRIMARY KEY (event_id, member_id),
  FOREIGN KEY (event_id, driver_id) REFERENCES event_carpools (event_id, member_id) ON DELETE CASCADE,
  CONSTRAINT event_carpools_role_check CHECK (
    (member_id=driver_id AND seats IS NOT NULL AND seats BETWEEN 1 AND 4
      AND (meeting_point IS NULL OR length(meeting_point) BETWEEN 1 AND 80))
    OR (member_id<>driver_id AND meeting_point IS NULL AND departure IS NULL AND seats IS NULL)
  )
);
ALTER TABLE event_carpools DROP CONSTRAINT IF EXISTS event_carpools_check;
ALTER TABLE event_carpools DROP CONSTRAINT IF EXISTS event_carpools_role_check;
ALTER TABLE event_carpools ADD CONSTRAINT event_carpools_role_check CHECK (
  (member_id=driver_id AND seats IS NOT NULL AND seats BETWEEN 1 AND 4
    AND (meeting_point IS NULL OR length(meeting_point) BETWEEN 1 AND 80))
  OR (member_id<>driver_id AND meeting_point IS NULL AND departure IS NULL AND seats IS NULL)
);
ALTER TABLE event_carpools ADD COLUMN IF NOT EXISTS pickup_place text
  CHECK (pickup_place IS NULL OR (member_id<>driver_id AND length(pickup_place) BETWEEN 1 AND 100));
ALTER TABLE event_carpools ADD COLUMN IF NOT EXISTS pickup_time time
  CHECK (pickup_time IS NULL OR member_id<>driver_id);

CREATE TABLE IF NOT EXISTS event_carpool_requests (
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  driver_id integer REFERENCES members ON DELETE SET NULL,
  pickup_place text CHECK (length(pickup_place) BETWEEN 1 AND 100),
  PRIMARY KEY (event_id, member_id),
  CHECK (driver_id IS DISTINCT FROM member_id)
);

ALTER TABLE event_carpools ADD COLUMN IF NOT EXISTS car_nickname text
  CHECK (car_nickname IS NULL OR (member_id=driver_id AND length(car_nickname) BETWEEN 1 AND 35));
CREATE INDEX IF NOT EXISTS event_carpools_driver ON event_carpools (event_id, driver_id);

CREATE OR REPLACE VIEW event_carpool_members AS
  SELECT eh.event_id, m.id AS member_id, m.name FROM event_hosts eh JOIN members m ON m.id=eh.member_id WHERE m.approved
  UNION ALL
  SELECT eg.event_id, m.id, m.name FROM event_guests eg
  JOIN responses r USING (event_id, member_id) JOIN members m ON m.id=eg.member_id WHERE r.status='Going';

CREATE OR REPLACE FUNCTION event_carpool_overview(termin integer) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT coalesce(json_agg(json_build_object(
    'id', car.member_id, 'driver', driver.name,
    'meetingPoint', CASE WHEN car.departure IS NOT NULL THEN coalesce(departure.meeting_point, car.meeting_point) END,
    'departure', to_char(car.departure, 'HH24:MI'), 'seats', car.seats, 'nickname', car.car_nickname,
    'passengers', (SELECT coalesce(json_agg(json_build_object('id', passenger.member_id, 'name', passenger.name,
        'pickupPlace', seat.pickup_place, 'pickupTime', to_char(seat.pickup_time, 'HH24:MI'))
        ORDER BY passenger.name, passenger.member_id), '[]'::json)
      FROM event_carpools seat JOIN event_carpool_members passenger USING (event_id, member_id)
      WHERE seat.event_id=car.event_id AND seat.driver_id=car.member_id AND seat.member_id<>car.member_id)
  ) ORDER BY driver.name, driver.member_id), '[]'::json)
  FROM event_carpools car JOIN event_carpool_members driver USING (event_id, member_id)
  LEFT JOIN event_carpool_departures departure USING (event_id)
  WHERE car.event_id=termin AND car.member_id=car.driver_id;
$$;

CREATE OR REPLACE FUNCTION prune_event_carpools(termin integer) RETURNS void LANGUAGE sql AS $$
  DELETE FROM event_carpools c WHERE c.event_id=termin AND NOT EXISTS (
    SELECT 1 FROM event_carpool_members m WHERE m.event_id=c.event_id AND m.member_id=c.member_id
  );
  DELETE FROM event_carpool_requests r WHERE r.event_id=termin AND NOT EXISTS (
    SELECT 1 FROM event_carpool_members m WHERE m.event_id=r.event_id AND m.member_id=r.member_id
  );
  UPDATE event_carpool_requests r SET driver_id=NULL
  WHERE r.event_id=termin AND r.driver_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM event_carpools c WHERE c.event_id=r.event_id AND c.member_id=r.driver_id AND c.driver_id=c.member_id
  );
$$;

CREATE OR REPLACE FUNCTION remove_ineligible_carpools() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event_id_to_prune integer;
BEGIN
  IF TG_TABLE_NAME='responses' THEN
    PERFORM prune_event_carpools(NEW.event_id);
  ELSE
    FOR event_id_to_prune IN
      SELECT e.id FROM events e WHERE OLD.group_name=ANY(e.groups)
      ORDER BY e.id FOR UPDATE OF e
    LOOP
      PERFORM prune_event_carpools(event_id_to_prune);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS carpool_response ON responses;
CREATE TRIGGER carpool_response AFTER INSERT OR UPDATE ON responses FOR EACH ROW
  WHEN (NEW.status <> 'Going') EXECUTE FUNCTION remove_ineligible_carpools();
DROP TRIGGER IF EXISTS carpool_group_membership ON group_members;
CREATE CONSTRAINT TRIGGER carpool_group_membership AFTER DELETE ON group_members
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION remove_ineligible_carpools();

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
CREATE TABLE IF NOT EXISTS push_release_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  version integer NOT NULL
);
INSERT INTO push_release_state (version) VALUES (1) ON CONFLICT DO NOTHING;
ALTER TABLE push_jobs ADD COLUMN IF NOT EXISTS release_version integer;
-- Reaction notifications retain the emoji and the sender identity until delivery.
ALTER TABLE push_jobs ADD COLUMN IF NOT EXISTS reaction_member_id integer REFERENCES members ON DELETE CASCADE;
ALTER TABLE push_jobs ADD COLUMN IF NOT EXISTS reaction_emoji text;
ALTER TABLE push_jobs ADD COLUMN IF NOT EXISTS crew_id text;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid='push_jobs'::regclass AND conname='push_jobs_target_check'
      AND pg_get_constraintdef(oid) LIKE '%crew_id%'
  ) THEN
    ALTER TABLE push_jobs ADD CONSTRAINT push_jobs_crew_membership_fk
      FOREIGN KEY (crew_id,member_id) REFERENCES group_members(group_name,member_id) ON DELETE CASCADE;
    ALTER TABLE push_jobs DROP CONSTRAINT IF EXISTS push_jobs_check;
    ALTER TABLE push_jobs DROP CONSTRAINT IF EXISTS push_jobs_target_check;
    ALTER TABLE push_jobs ADD CONSTRAINT push_jobs_target_check CHECK (
      (crew_id IS NOT NULL AND kind IN ('chat','reaction') AND event_id IS NULL
        AND registration_id IS NULL AND release_version IS NULL AND deleted_event_id IS NULL AND deleted_event_title IS NULL)
      OR (crew_id IS NULL AND (
        (kind = 'release' AND release_version IS NOT NULL AND event_id IS NULL
          AND registration_id IS NULL AND deleted_event_id IS NULL AND deleted_event_title IS NULL)
        OR (kind <> 'release' AND release_version IS NULL AND (
          (deleted_event_id IS NULL AND deleted_event_title IS NULL AND (
            (kind = 'registration' AND registration_id IS NOT NULL AND event_id IS NULL)
            OR (kind <> 'registration' AND registration_id IS NULL AND event_id IS NOT NULL)
          ))
          OR (kind = 'cancelled' AND event_id IS NULL AND registration_id IS NULL
            AND deleted_event_id IS NOT NULL AND deleted_event_title IS NOT NULL)
        ))
      ))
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
      UNION SELECT member_id FROM group_members WHERE group_name=coalesce(NEW.group_name, OLD.group_name)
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
ALTER TABLE chat_messages ALTER COLUMN event_id DROP NOT NULL;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS crew_id text REFERENCES lago_groups ON DELETE CASCADE
  CHECK (num_nonnulls(event_id, crew_id) = 1);
CREATE UNIQUE INDEX IF NOT EXISTS crew_chat_client ON chat_messages(crew_id, sender_id, client_id);
CREATE INDEX IF NOT EXISTS crew_chat_history ON chat_messages(crew_id, id) WHERE crew_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS chat_history ON chat_messages(event_id, id);
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS reply_to_id integer REFERENCES chat_messages ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS chat_replies ON chat_messages(reply_to_id) WHERE reply_to_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS chat_reactions (
  message_id integer NOT NULL REFERENCES chat_messages ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  emoji text NOT NULL,
  PRIMARY KEY(message_id, member_id)
);
-- Existing reactions are already seen; only new or changed reactions create activity.
ALTER TABLE chat_reactions ADD COLUMN IF NOT EXISTS activity_id uuid;
ALTER TABLE chat_reactions ADD COLUMN IF NOT EXISTS reacted_at timestamptz;
ALTER TABLE chat_reactions ADD COLUMN IF NOT EXISTS unseen boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS chat_reaction_unseen ON chat_reactions(message_id) WHERE unseen;
CREATE TABLE IF NOT EXISTS chat_reads (
  event_id integer NOT NULL REFERENCES events ON DELETE CASCADE,
  member_id integer NOT NULL REFERENCES members ON DELETE CASCADE,
  last_id integer NOT NULL,
  PRIMARY KEY(event_id, member_id)
);
DROP TRIGGER IF EXISTS message_change ON chat_messages;
CREATE TRIGGER message_change AFTER INSERT ON chat_messages FOR EACH ROW
  WHEN (NEW.event_id IS NOT NULL) EXECUTE FUNCTION signal_event_change();

CREATE OR REPLACE FUNCTION signal_crew_chat() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('lago_changes', gm.member_id::text)
    FROM group_members gm WHERE gm.group_name=NEW.crew_id;
  INSERT INTO push_jobs(crew_id,member_id,kind)
    SELECT NEW.crew_id,gm.member_id,'chat' FROM group_members gm JOIN members m ON m.id=gm.member_id
    WHERE gm.group_name=NEW.crew_id AND gm.member_id<>NEW.sender_id AND m.approved AND NOT gm.chat_muted;
  PERFORM pg_notify('lago_changes', 'push');
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS crew_message_change ON chat_messages;
CREATE TRIGGER crew_message_change AFTER INSERT ON chat_messages FOR EACH ROW
  WHEN (NEW.crew_id IS NOT NULL) EXECUTE FUNCTION signal_crew_chat();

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

-- A saved review replaces the automatic awards, including a review with no results.
CREATE OR REPLACE VIEW crew_effective_event_results AS
SELECT result.event_id, result.member_id, result.outcome, result.drove, result.points
FROM crew_event_results result JOIN events e ON e.id=result.event_id
WHERE NOT e.cancelled AND coalesce(e.ends_at,e.starts_at)<=now()
UNION ALL
SELECT r.event_id, r.member_id, 'attended', false, 5
FROM responses r JOIN events e ON e.id=r.event_id
JOIN event_guests g ON g.event_id=r.event_id AND g.member_id=r.member_id
WHERE r.status='Going' AND e.race_score_revision=0
  AND NOT e.cancelled AND coalesce(e.ends_at,e.starts_at)<=now();
