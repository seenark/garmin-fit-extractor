-- Paper-cut pattern and colour of a Run Type. The key sets are mirrored in routes/run_types.rs and the web table.
ALTER TABLE run_types ADD COLUMN pattern TEXT, ADD COLUMN color TEXT;

-- The i-th pair of the default sequence (hills/sage, peaks/sky, ...): 60 distinct pairs.
CREATE FUNCTION run_type_pair(i INTEGER) RETURNS TABLE(pattern TEXT, color TEXT) AS $$
    SELECT (ARRAY['hills','peaks','waves','zigzag','dunes','steps','pulse','leaves','circles','stripes','cloud','track'])[1 + i % 12],
           (ARRAY['sage','sky','sand','clay','rose','plum','teal','ink','sun','moss'])[1 + i % 10]
$$ LANGUAGE sql IMMUTABLE;

-- The first pair no other Run Type of the owner uses; past 60 types the sequence wraps.
CREATE FUNCTION unused_run_type_pair(owner TEXT) RETURNS TABLE(pattern TEXT, color TEXT) AS $$
    SELECT p.pattern, p.color
    FROM generate_series(0, 59) AS i, LATERAL run_type_pair(i) AS p
    WHERE NOT EXISTS (SELECT 1 FROM run_types r WHERE r.owner_id = owner AND r.pattern = p.pattern AND r.color = p.color)
    ORDER BY i
    LIMIT 1
$$ LANGUAGE sql STABLE;

-- Defaults by name, same order as the web emblem rules; a pair already taken by another type is skipped.
DO $$
DECLARE
    t RECORD;
    named RECORD;
    fallback RECORD;
BEGIN
    FOR t IN SELECT id, owner_id, lower(name) AS lname FROM run_types ORDER BY owner_id, position, id LOOP
        SELECT * INTO named FROM (VALUES
            ('\mlt\M|lthr|threshold|เทสต์\s*lt', 'pulse', 'rose'),
            ('hill|เนิน|ขึ้นเขา', 'peaks', 'moss'),
            ('interval|fartlek|repeat|อินเทอร์วัล|อินเตอร์วัล', 'zigzag', 'clay'),
            ('tempo|เทมโป', 'dunes', 'sand'),
            ('long|ยาว', 'peaks', 'sky'),
            ('recover|ฟื้น', 'waves', 'plum'),
            ('easy|เบา|สบาย', 'hills', 'sage'),
            ('race|แข่ง', 'steps', 'sun')
        ) AS rule(re, pattern, color)
        WHERE t.lname ~ rule.re LIMIT 1;
        IF FOUND AND NOT EXISTS (SELECT 1 FROM run_types r WHERE r.owner_id = t.owner_id AND r.pattern = named.pattern AND r.color = named.color) THEN
            UPDATE run_types SET pattern = named.pattern, color = named.color WHERE id = t.id;
        END IF;
    END LOOP;
    FOR t IN SELECT id, owner_id FROM run_types WHERE pattern IS NULL ORDER BY owner_id, position, id LOOP
        SELECT * INTO fallback FROM unused_run_type_pair(t.owner_id);
        IF NOT FOUND THEN
            SELECT * INTO fallback FROM run_type_pair((SELECT count(*)::int FROM run_types WHERE owner_id = t.owner_id AND pattern IS NOT NULL) % 60);
        END IF;
        UPDATE run_types SET pattern = fallback.pattern, color = fallback.color WHERE id = t.id;
    END LOOP;
END $$;

ALTER TABLE run_types
    ALTER COLUMN pattern SET NOT NULL,
    ALTER COLUMN color SET NOT NULL,
    ADD CONSTRAINT run_types_pattern_check CHECK (pattern IN ('hills','peaks','waves','zigzag','dunes','steps','pulse','leaves','circles','stripes','cloud','track')),
    ADD CONSTRAINT run_types_color_check CHECK (color IN ('sage','sky','sand','clay','rose','plum','teal','ink','sun','moss'));

-- Starter types for a new user carry their name defaults.
CREATE OR REPLACE FUNCTION seed_run_types(owner TEXT) RETURNS void AS $$
    INSERT INTO run_types(id, owner_id, name, position, pattern, color)
    SELECT gen_random_uuid()::text, owner, t.name, t.ord, t.pattern, t.color
    FROM unnest(
        ARRAY['Easy','Recovery','Long Run','Tempo','Interval','Hill','Race'],
        ARRAY['hills','waves','peaks','dunes','zigzag','peaks','steps'],
        ARRAY['sage','plum','sky','sand','clay','moss','sun']
    ) WITH ORDINALITY AS t(name, pattern, color, ord)
$$ LANGUAGE sql;
