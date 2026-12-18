-- Sakon Nakhon Hospital Navigation System — PostgreSQL + PostGIS Schema
-- Idempotent script: safe to run on both fresh and existing `hospital_nav` databases.
-- Note: `go run main.go` automatically runs non-destructive migrations and seeds
-- an initial admin account from `ADMIN_DEFAULT_USERNAME` / `ADMIN_DEFAULT_PASSWORD`
-- (generating a one-time random password in production when unset), along with
-- buildings, edges, categories, departments, service points, and announcements when empty.

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS admins (
    id SERIAL PRIMARY KEY,
    username VARCHAR(100) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS admin_sessions (
    id VARCHAR(64) PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    remember_me BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin_id ON admin_sessions (admin_id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at ON admin_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_revoked ON admin_sessions (revoked);

CREATE TABLE IF NOT EXISTS map_versions (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    description TEXT DEFAULT '',
    is_live BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS map_nodes (
    id SERIAL PRIMARY KEY,
    version_id INTEGER REFERENCES map_versions(id) ON DELETE CASCADE,
    name VARCHAR(255) DEFAULT '',
    name_en TEXT NOT NULL DEFAULT '',
    is_building BOOLEAN DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    node_type VARCHAR(40) NOT NULL DEFAULT 'junction',
    floor VARCHAR(40) NOT NULL DEFAULT '',
    building_node_id INTEGER REFERENCES map_nodes(id) ON DELETE SET NULL,
    source_node_id INTEGER NULL,
    badge_label VARCHAR(50) NOT NULL DEFAULT '',
    floor_range VARCHAR(50) NOT NULL DEFAULT '',
    service_status VARCHAR(120) NOT NULL DEFAULT 'open',
    status_color TEXT NOT NULL DEFAULT '',
    category_id INTEGER NULL,
    keywords TEXT DEFAULT '',
    indoor_guide TEXT DEFAULT '',
    image_url TEXT DEFAULT '',
    image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    geom GEOMETRY(Point, 4326) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS map_edges (
    id SERIAL PRIMARY KEY,
    version_id INTEGER REFERENCES map_versions(id) ON DELETE CASCADE,
    from_node INTEGER NOT NULL REFERENCES map_nodes(id) ON DELETE CASCADE,
    to_node INTEGER NOT NULL REFERENCES map_nodes(id) ON DELETE CASCADE,
    distance_m DOUBLE PRECISION NOT NULL,
    instruction TEXT DEFAULT '',
    is_wheelchair_friendly BOOLEAN DEFAULT TRUE,
    is_active BOOLEAN DEFAULT TRUE,
    is_covered BOOLEAN DEFAULT FALSE,
    is_indoor_passthrough BOOLEAN DEFAULT FALSE,
    closure_reason TEXT DEFAULT '',
    geom GEOMETRY(LineString, 4326) NOT NULL,
    CONSTRAINT chk_map_edges_no_self_loop CHECK (from_node <> to_node)
);

-- Upgrade existing map_nodes and map_edges safely without dropping data
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS version_id INTEGER;
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS name_en TEXT NOT NULL DEFAULT '';
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS node_type VARCHAR(40) NOT NULL DEFAULT 'junction';
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS floor VARCHAR(40) NOT NULL DEFAULT '';
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS building_node_id INTEGER REFERENCES map_nodes(id) ON DELETE SET NULL;
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS source_node_id INTEGER NULL;
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS badge_label VARCHAR(50) NOT NULL DEFAULT '';
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS floor_range VARCHAR(50) NOT NULL DEFAULT '';
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS service_status VARCHAR(120) NOT NULL DEFAULT 'open';
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS status_color TEXT NOT NULL DEFAULT '';
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS category_id INTEGER NULL;
ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS image_urls JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE map_edges ADD COLUMN IF NOT EXISTS version_id INTEGER;
ALTER TABLE map_edges ADD COLUMN IF NOT EXISTS is_covered BOOLEAN DEFAULT FALSE;
ALTER TABLE map_edges ADD COLUMN IF NOT EXISTS is_indoor_passthrough BOOLEAN DEFAULT FALSE;
ALTER TABLE map_edges ADD COLUMN IF NOT EXISTS closure_reason TEXT DEFAULT '';

CREATE TABLE IF NOT EXISTS survey_tracks (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    zone VARCHAR(120) DEFAULT '',
    status VARCHAR(30) NOT NULL DEFAULT 'in_progress',
    color_hex VARCHAR(20) DEFAULT '',
    points_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE survey_tracks ADD COLUMN IF NOT EXISTS zone VARCHAR(120) DEFAULT '';
ALTER TABLE survey_tracks ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'in_progress';
ALTER TABLE survey_tracks ADD COLUMN IF NOT EXISTS color_hex VARCHAR(20) DEFAULT '';

CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    slug VARCHAR(100) UNIQUE NOT NULL,
    color_hex VARCHAR(20) NOT NULL DEFAULT '#0F766E',
    badge_bg VARCHAR(20) NOT NULL DEFAULT '#CCFBF1',
    sort_order INTEGER NOT NULL DEFAULT 0,
    show_in_legend BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS departments (
    id SERIAL PRIMARY KEY,
    node_id INTEGER NOT NULL REFERENCES map_nodes(id) ON DELETE CASCADE,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    name VARCHAR(255) NOT NULL,
    floor VARCHAR(100) DEFAULT '',
    operating_hours VARCHAR(255) DEFAULT '',
    phone VARCHAR(100) DEFAULT '',
    keywords TEXT DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS service_points (
    id SERIAL PRIMARY KEY,
    node_id INTEGER REFERENCES map_nodes(id) ON DELETE SET NULL,
    type VARCHAR(80) NOT NULL DEFAULT 'general',
    name VARCHAR(255) NOT NULL,
    description TEXT DEFAULT '',
    phone VARCHAR(100) DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS announcements (
    id SERIAL PRIMARY KEY,
    title VARCHAR(255) NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    level VARCHAR(40) NOT NULL DEFAULT 'info',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    images JSONB NOT NULL DEFAULT '[]'::jsonb,
    target_building_id TEXT NOT NULL DEFAULT '',
    starts_at TIMESTAMP WITH TIME ZONE NULL,
    expires_at TIMESTAMP WITH TIME ZONE NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE announcements ADD COLUMN IF NOT EXISTS images JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS target_building_id TEXT NOT NULL DEFAULT '';
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS starts_at TIMESTAMP WITH TIME ZONE NULL;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP WITH TIME ZONE NULL;

CREATE TABLE IF NOT EXISTS audit_logs (
    id SERIAL PRIMARY KEY,
    action_type VARCHAR(60) NOT NULL,
    action_label VARCHAR(100) NOT NULL,
    entity_type VARCHAR(50) NOT NULL,
    entity_id INTEGER NOT NULL DEFAULT 0,
    badge_text VARCHAR(60) DEFAULT '',
    target_title VARCHAR(255) NOT NULL,
    summary TEXT NOT NULL,
    actor_name VARCHAR(120) NOT NULL DEFAULT 'admin',
    before_json JSONB,
    after_json JSONB,
    is_rolled_back BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS map_legend_items (
    id SERIAL PRIMARY KEY,
    label_th TEXT NOT NULL,
    label_en TEXT NOT NULL DEFAULT '',
    color VARCHAR(16) NOT NULL DEFAULT '#0F766E',
    sort_order INT NOT NULL DEFAULT 0,
    is_visible BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quick_menu_buttons (
    id SERIAL PRIMARY KEY,
    label TEXT NOT NULL,
    label_en TEXT DEFAULT '',
    icon TEXT NOT NULL DEFAULT 'Building2',
    icon_color TEXT NOT NULL DEFAULT '#0f766e',
    building_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS system_migrations (
    key TEXT PRIMARY KEY,
    applied_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Idempotent integrity constraints for existing databases
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_map_nodes_category_id'
    ) THEN
        ALTER TABLE map_nodes
            ADD CONSTRAINT fk_map_nodes_category_id
            FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_map_edges_no_self_loop'
    ) THEN
        ALTER TABLE map_edges
            ADD CONSTRAINT chk_map_edges_no_self_loop
            CHECK (from_node <> to_node);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_map_nodes_geom ON map_nodes USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_map_nodes_version_id ON map_nodes (version_id);
CREATE INDEX IF NOT EXISTS idx_map_nodes_version_building ON map_nodes (version_id, is_building);
CREATE INDEX IF NOT EXISTS idx_map_nodes_category_id ON map_nodes (category_id);
CREATE INDEX IF NOT EXISTS idx_map_nodes_building_node_id ON map_nodes (building_node_id);
CREATE INDEX IF NOT EXISTS idx_map_nodes_source_node_id ON map_nodes (source_node_id);
CREATE INDEX IF NOT EXISTS idx_map_edges_geom ON map_edges USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_map_edges_version_id ON map_edges (version_id);
CREATE INDEX IF NOT EXISTS idx_map_edges_from_node ON map_edges (from_node);
CREATE INDEX IF NOT EXISTS idx_map_edges_to_node ON map_edges (to_node);
CREATE INDEX IF NOT EXISTS idx_map_edges_from_to ON map_edges (from_node, to_node);
CREATE INDEX IF NOT EXISTS idx_map_edges_version_active ON map_edges (version_id, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS idx_map_edges_unique_undirected ON map_edges (version_id, LEAST(from_node, to_node), GREATEST(from_node, to_node));
CREATE INDEX IF NOT EXISTS idx_map_versions_is_live ON map_versions (is_live);
CREATE UNIQUE INDEX IF NOT EXISTS idx_map_versions_single_live ON map_versions (is_live) WHERE is_live = true;
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_type ON audit_logs (action_type);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_type ON audit_logs (entity_type);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at);

CREATE TABLE IF NOT EXISTS node_id_aliases (
    old_node_id INTEGER PRIMARY KEY,
    current_node_id INTEGER NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_node_id_aliases_current_node_id ON node_id_aliases (current_node_id);
CREATE INDEX IF NOT EXISTS idx_departments_node_id ON departments (node_id);
CREATE INDEX IF NOT EXISTS idx_departments_category_id ON departments (category_id);
CREATE INDEX IF NOT EXISTS idx_service_points_node_id ON service_points (node_id);
CREATE INDEX IF NOT EXISTS idx_announcements_active ON announcements (is_active);
CREATE INDEX IF NOT EXISTS idx_announcements_expires_at ON announcements (expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS analytics_events (
    id SERIAL PRIMARY KEY,
    event_type VARCHAR(32) NOT NULL,
    session_id VARCHAR(64) NOT NULL DEFAULT '',
    target_node_id INTEGER NULL,
    origin_node_id INTEGER NULL,
    search_query VARCHAR(120) NOT NULL DEFAULT '',
    device_os VARCHAR(24) NOT NULL DEFAULT 'other',
    browser_context VARCHAR(24) NOT NULL DEFAULT 'other',
    map_view_mode VARCHAR(24) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_analytics_events_event_type ON analytics_events (event_type);
CREATE INDEX IF NOT EXISTS idx_analytics_events_session_id ON analytics_events (session_id);
CREATE INDEX IF NOT EXISTS idx_analytics_events_created_at ON analytics_events (created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_events_created_type ON analytics_events (created_at, event_type);
