package models

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// JSONB wraps json.RawMessage so GORM and pgx read/write PostgreSQL jsonb columns cleanly.
type JSONB json.RawMessage

// Value implements driver.Valuer for PostgreSQL jsonb writes.
func (j JSONB) Value() (driver.Value, error) {
	if len(j) == 0 {
		return "[]", nil
	}
	if !json.Valid(j) {
		return nil, errors.New("invalid JSONB payload")
	}
	return string(j), nil
}

// Scan implements sql.Scanner for PostgreSQL jsonb reads.
func (j *JSONB) Scan(value any) error {
	if value == nil {
		*j = JSONB("null")
		return nil
	}
	switch v := value.(type) {
	case []byte:
		cp := make([]byte, len(v))
		copy(cp, v)
		*j = JSONB(cp)
		return nil
	case string:
		*j = JSONB([]byte(v))
		return nil
	default:
		return fmt.Errorf("unsupported type for JSONB: %T", value)
	}
}

// MarshalJSON outputs the raw JSON bytes directly.
func (j JSONB) MarshalJSON() ([]byte, error) {
	if len(j) == 0 {
		return []byte("null"), nil
	}
	return json.RawMessage(j).MarshalJSON()
}

// UnmarshalJSON stores incoming JSON bytes directly.
func (j *JSONB) UnmarshalJSON(data []byte) error {
	if j == nil {
		return errors.New("models.JSONB: UnmarshalJSON on nil pointer")
	}
	cp := make([]byte, len(data))
	copy(cp, data)
	*j = JSONB(cp)
	return nil
}

// Admin represents an administrator account in the `admins` table.
type Admin struct {
	ID           uint      `gorm:"primaryKey;column:id" json:"id"`
	Username     string    `gorm:"column:username;type:varchar(100);uniqueIndex;not null" json:"username"`
	PasswordHash string    `gorm:"column:password_hash;type:text;not null" json:"-"`
	CreatedAt    time.Time `gorm:"column:created_at;autoCreateTime" json:"created_at"`
}

func (Admin) TableName() string {
	return "admins"
}

// AdminSession tracks server-side revocable admin sessions backed by HttpOnly JWT cookies.
type AdminSession struct {
	ID         string    `gorm:"primaryKey;column:id;type:varchar(64)" json:"id"`
	AdminID    uint      `gorm:"column:admin_id;not null;index" json:"admin_id"`
	RememberMe bool      `gorm:"column:remember_me;not null;default:false" json:"remember_me"`
	ExpiresAt  time.Time `gorm:"column:expires_at;not null;index" json:"expires_at"`
	Revoked    bool      `gorm:"column:revoked;not null;default:false;index" json:"revoked"`
	CreatedAt  time.Time `gorm:"column:created_at;autoCreateTime" json:"created_at"`
	UpdatedAt  time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updated_at"`
}

func (AdminSession) TableName() string {
	return "admin_sessions"
}

// MapVersion represents a versioned map snapshot (Live or Draft) in the `map_versions` table.
type MapVersion struct {
	ID          uint      `gorm:"primaryKey;column:id" json:"id"`
	Name        string    `gorm:"column:name;type:varchar(255);not null" json:"name"`
	Description string    `gorm:"column:description;type:text;default:''" json:"description"`
	IsLive      bool      `gorm:"column:is_live;not null;default:false;index" json:"is_live"`
	CreatedAt   time.Time `gorm:"column:created_at;autoCreateTime" json:"created_at"`
	UpdatedAt   time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updated_at"`
}

func (MapVersion) TableName() string {
	return "map_versions"
}

// MapNode represents a building or navigation waypoint in the `map_nodes` table.
type MapNode struct {
	ID             uint         `gorm:"primaryKey;column:id" json:"id"`
	VersionID      uint         `gorm:"column:version_id;not null;default:1;index" json:"version_id"`
	Name           string       `gorm:"column:name;type:varchar(255)" json:"name"`
	NameEn         string       `gorm:"column:name_en;type:text;not null;default:''" json:"name_en"`
	IsBuilding     bool         `gorm:"column:is_building;default:false" json:"is_building"`
	IsActive       bool         `gorm:"column:is_active;not null;default:true" json:"is_active"`
	NodeType       string       `gorm:"column:node_type;type:varchar(40);not null;default:'junction'" json:"node_type"`
	Floor          string       `gorm:"column:floor;type:varchar(40);not null;default:''" json:"floor"`
	BuildingNodeID *uint        `gorm:"column:building_node_id;index" json:"building_node_id"`
	SourceNodeID   *uint        `gorm:"column:source_node_id;index" json:"source_node_id,omitempty"`
	BadgeLabel     string       `gorm:"column:badge_label;type:varchar(50);not null;default:''" json:"badge_label"`
	FloorRange     string       `gorm:"column:floor_range;type:varchar(50);not null;default:''" json:"floor_range"`
	ServiceStatus  string       `gorm:"column:service_status;type:varchar(120);not null;default:'open'" json:"service_status"`
	StatusColor    string       `gorm:"column:status_color;type:text;not null;default:''" json:"status_color"`
	CategoryID     *uint        `gorm:"column:category_id;index" json:"category_id"`
	Keywords       string       `gorm:"column:keywords;type:text" json:"keywords"`
	IndoorGuide    string       `gorm:"column:indoor_guide;type:text" json:"indoor_guide"`
	ImageURL       string       `gorm:"column:image_url;type:text" json:"image_url"`
	ImageURLs      JSONB        `gorm:"column:image_urls;type:jsonb;not null;default:'[]'" json:"image_urls"`
	Lat            float64      `gorm:"column:lat;type:double precision;not null" json:"lat"`
	Lng            float64      `gorm:"column:lng;type:double precision;not null" json:"lng"`
	Geom           string       `gorm:"column:geom;type:geometry(Point,4326);->" json:"-"`
	CreatedAt      time.Time    `gorm:"column:created_at;autoCreateTime" json:"created_at"`
	Departments    []Department `gorm:"foreignKey:NodeID;references:ID" json:"departments,omitempty"`
}

func (MapNode) TableName() string {
	return "map_nodes"
}

// NodeIDAlias maps historical/old map_nodes.id values to the current LIVE map_nodes.id
// so printed QR codes (e.g. ?start_node_id=<old_id>) continue resolving after version publishes.
// Intentionally has no FK ON DELETE CASCADE on old_node_id so aliases survive deleting old drafts.
type NodeIDAlias struct {
	OldNodeID     uint      `gorm:"primaryKey;column:old_node_id" json:"old_node_id"`
	CurrentNodeID uint      `gorm:"column:current_node_id;not null;index" json:"current_node_id"`
	UpdatedAt     time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updated_at"`
}

func (NodeIDAlias) TableName() string {
	return "node_id_aliases"
}

// MapEdge represents a path segment connecting two nodes in the `map_edges` table.
type MapEdge struct {
	ID                   uint    `gorm:"primaryKey;column:id" json:"id"`
	VersionID            uint    `gorm:"column:version_id;not null;default:1;index" json:"version_id"`
	FromNode             uint    `gorm:"column:from_node;not null" json:"from_node"`
	ToNode               uint    `gorm:"column:to_node;not null" json:"to_node"`
	DistanceM            float64 `gorm:"column:distance_m;type:double precision;not null" json:"distance_m"`
	Instruction          string  `gorm:"column:instruction;type:text" json:"instruction"`
	IsWheelchairFriendly bool    `gorm:"column:is_wheelchair_friendly;default:true" json:"is_wheelchair_friendly"`
	IsActive             bool    `gorm:"column:is_active;default:true" json:"is_active"`
	IsCovered            bool    `gorm:"column:is_covered;default:false" json:"is_covered"`
	IsIndoorPassthrough  bool    `gorm:"column:is_indoor_passthrough;default:false" json:"is_indoor_passthrough"`
	ClosureReason        string  `gorm:"column:closure_reason;type:text;default:''" json:"closure_reason"`
	Geom                 string  `gorm:"column:geom;type:geometry(LineString,4326);->" json:"-"`
}

func (MapEdge) TableName() string {
	return "map_edges"
}

// SurveyTrack represents a recorded GPS survey track in the `survey_tracks` table.
type SurveyTrack struct {
	ID         uint      `gorm:"primaryKey;column:id" json:"id"`
	Name       string    `gorm:"column:name;type:varchar(255);not null" json:"name"`
	Zone       string    `gorm:"column:zone;type:varchar(120);default:''" json:"zone"`
	Status     string    `gorm:"column:status;type:varchar(30);not null;default:'in_progress'" json:"status"`
	ColorHex   string    `gorm:"column:color_hex;type:varchar(20);default:''" json:"color_hex"`
	PointsJSON JSONB     `gorm:"column:points_json;type:jsonb;not null" json:"points_json"`
	CreatedAt  time.Time `gorm:"column:created_at;autoCreateTime" json:"created_at"`
}

func (SurveyTrack) TableName() string {
	return "survey_tracks"
}

// Category represents a building filter chip and map legend color category.
type Category struct {
	ID           uint      `gorm:"primaryKey;column:id" json:"id"`
	Name         string    `gorm:"column:name;type:varchar(150);not null" json:"name"`
	Slug         string    `gorm:"column:slug;type:varchar(100);uniqueIndex;not null" json:"slug"`
	ColorHex     string    `gorm:"column:color_hex;type:varchar(20);not null;default:'#0F766E'" json:"color_hex"`
	BadgeBg      string    `gorm:"column:badge_bg;type:varchar(20);not null;default:'#CCFBF1'" json:"badge_bg"`
	SortOrder    int       `gorm:"column:sort_order;not null;default:0" json:"sort_order"`
	ShowInLegend bool      `gorm:"column:show_in_legend;not null;default:true" json:"show_in_legend"`
	CreatedAt    time.Time `gorm:"column:created_at;autoCreateTime" json:"created_at"`
}

func (Category) TableName() string {
	return "categories"
}

// Department represents a clinic, ward, or medical unit located inside a hospital building node.
type Department struct {
	ID             uint      `gorm:"primaryKey;column:id" json:"id"`
	NodeID         uint      `gorm:"column:node_id;not null;index" json:"node_id"`
	CategoryID     *uint     `gorm:"column:category_id;index" json:"category_id"`
	Name           string    `gorm:"column:name;type:varchar(255);not null" json:"name"`
	Floor          string    `gorm:"column:floor;type:varchar(100);default:''" json:"floor"`
	OperatingHours string    `gorm:"column:operating_hours;type:varchar(255);default:''" json:"operating_hours"`
	Phone          string    `gorm:"column:phone;type:varchar(100);default:''" json:"phone"`
	Keywords       string    `gorm:"column:keywords;type:text;default:''" json:"keywords"`
	CreatedAt      time.Time `gorm:"column:created_at;autoCreateTime" json:"created_at"`
}

func (Department) TableName() string {
	return "departments"
}

// ServicePoint represents an emergency hotline, info desk, wheelchair station, or patient facility.
type ServicePoint struct {
	ID          uint      `gorm:"primaryKey;column:id" json:"id"`
	NodeID      *uint     `gorm:"column:node_id;index" json:"node_id"`
	Type        string    `gorm:"column:type;type:varchar(80);not null;default:'general'" json:"type"`
	Name        string    `gorm:"column:name;type:varchar(255);not null" json:"name"`
	Description string    `gorm:"column:description;type:text;default:''" json:"description"`
	Phone       string    `gorm:"column:phone;type:varchar(100);default:''" json:"phone"`
	IsActive    bool      `gorm:"column:is_active;not null;default:true" json:"is_active"`
	CreatedAt   time.Time `gorm:"column:created_at;autoCreateTime" json:"created_at"`
}

func (ServicePoint) TableName() string {
	return "service_points"
}

// Announcement represents a public notice banner displayed on the hospital navigation app.
type Announcement struct {
	ID               uint       `gorm:"primaryKey;column:id" json:"id"`
	Title            string     `gorm:"column:title;type:varchar(255);not null;default:''" json:"title"`
	Message          string     `gorm:"column:message;type:text;not null;default:''" json:"message"`
	Level            string     `gorm:"column:level;type:varchar(40);not null;default:'info'" json:"level"`
	IsActive         bool       `gorm:"column:is_active;not null;default:true;index" json:"is_active"`
	Images           JSONB      `gorm:"column:images;type:jsonb;not null;default:'[]'" json:"images"`
	TargetBuildingID string     `gorm:"column:target_building_id;type:text;not null;default:''" json:"target_building_id"`
	StartsAt         *time.Time `gorm:"column:starts_at" json:"starts_at"`
	ExpiresAt        *time.Time `gorm:"column:expires_at" json:"expires_at"`
	CreatedAt        time.Time  `gorm:"column:created_at;autoCreateTime" json:"created_at"`
}

func (Announcement) TableName() string {
	return "announcements"
}

// AuditLog records admin changes across buildings, departments, categories, and 3D map nodes/edges
// with full before/after JSON snapshots to support one-click rollback.
type AuditLog struct {
	ID           uint      `gorm:"primaryKey;column:id" json:"id"`
	ActionType   string    `gorm:"column:action_type;type:varchar(60);not null;index" json:"action_type"`
	ActionLabel  string    `gorm:"column:action_label;type:varchar(100);not null" json:"action_label"`
	EntityType   string    `gorm:"column:entity_type;type:varchar(50);not null;index" json:"entity_type"`
	EntityID     uint      `gorm:"column:entity_id;not null;default:0" json:"entity_id"`
	BadgeText    string    `gorm:"column:badge_text;type:varchar(60);default:''" json:"badge_text"`
	TargetTitle  string    `gorm:"column:target_title;type:varchar(255);not null" json:"target_title"`
	Summary      string    `gorm:"column:summary;type:text;not null" json:"summary"`
	ActorName    string    `gorm:"column:actor_name;type:varchar(120);not null;default:'admin'" json:"actor_name"`
	BeforeJSON   JSONB     `gorm:"column:before_json;type:jsonb" json:"before_json"`
	AfterJSON    JSONB     `gorm:"column:after_json;type:jsonb" json:"after_json"`
	IsRolledBack bool      `gorm:"column:is_rolled_back;not null;default:false" json:"is_rolled_back"`
	CreatedAt    time.Time `gorm:"column:created_at;autoCreateTime;index" json:"created_at"`
}

func (AuditLog) TableName() string {
	return "audit_logs"
}

// QuickMenuButton represents a configurable top quick-filter button on the public map page.
type QuickMenuButton struct {
	ID          uint      `gorm:"primaryKey;column:id" json:"id"`
	Label       string    `gorm:"column:label;type:text;not null" json:"label"`
	LabelEn     string    `gorm:"column:label_en;type:text;default:''" json:"label_en"`
	Icon        string    `gorm:"column:icon;type:text;not null;default:'Building2'" json:"icon"`
	IconColor   string    `gorm:"column:icon_color;type:text;not null;default:'#0f766e'" json:"icon_color"`
	BuildingIDs JSONB     `gorm:"column:building_ids;type:jsonb;not null;default:'[]'" json:"building_ids"`
	SortOrder   int       `gorm:"column:sort_order;not null;default:0" json:"sort_order"`
	IsActive    bool      `gorm:"column:is_active;not null;default:true" json:"is_active"`
	CreatedAt   time.Time `gorm:"column:created_at;autoCreateTime" json:"created_at"`
	UpdatedAt   time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updated_at"`
}

func (QuickMenuButton) TableName() string {
	return "quick_menu_buttons"
}

// MapLegendItem represents a configurable building color legend row in the `map_legend_items` table.
type MapLegendItem struct {
	ID        uint      `gorm:"primaryKey;column:id" json:"id"`
	LabelTh   string    `gorm:"column:label_th;type:text;not null" json:"label_th"`
	LabelEn   string    `gorm:"column:label_en;type:text;not null;default:''" json:"label_en"`
	Color     string    `gorm:"column:color;type:varchar(16);not null;default:'#0F766E'" json:"color"`
	SortOrder int       `gorm:"column:sort_order;not null;default:0" json:"sort_order"`
	IsVisible bool      `gorm:"column:is_visible;not null;default:true" json:"is_visible"`
	CreatedAt time.Time `gorm:"column:created_at;autoCreateTime" json:"created_at"`
	UpdatedAt time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updated_at"`
}

func (MapLegendItem) TableName() string {
	return "map_legend_items"
}

// AnalyticsEvent stores anonymous, PDPA-safe usage events in the `analytics_events` table.
// Never stores IP addresses, personal identifiers, or user GPS coordinates.
type AnalyticsEvent struct {
	ID             uint      `gorm:"primaryKey;column:id" json:"id"`
	EventType      string    `gorm:"column:event_type;type:varchar(32);not null;index;index:idx_analytics_events_created_type,priority:2" json:"event_type"`
	SessionID      string    `gorm:"column:session_id;type:varchar(64);not null;default:'';index" json:"session_id"`
	TargetNodeID   *uint     `gorm:"column:target_node_id" json:"target_node_id,omitempty"`
	OriginNodeID   *uint     `gorm:"column:origin_node_id" json:"origin_node_id,omitempty"`
	SearchQuery    string    `gorm:"column:search_query;type:varchar(120);not null;default:''" json:"search_query,omitempty"`
	DeviceOS       string    `gorm:"column:device_os;type:varchar(24);not null;default:'other'" json:"device_os"`
	BrowserContext string    `gorm:"column:browser_context;type:varchar(24);not null;default:'other'" json:"browser_context"`
	MapViewMode    string    `gorm:"column:map_view_mode;type:varchar(24);not null;default:''" json:"map_view_mode,omitempty"`
	CreatedAt      time.Time `gorm:"column:created_at;autoCreateTime;index;index:idx_analytics_events_created_type,priority:1" json:"created_at"`
}

func (AnalyticsEvent) TableName() string {
	return "analytics_events"
}

// SearchEvent stores anonymous, PDPA-safe intentional user search actions
// ('search_submit' and 'search_select') in the `search_events` table.
// Never stores IP addresses, GPS coordinates, User-Agent, or personal identifiers.
type SearchEvent struct {
	ID           uint      `gorm:"primaryKey;column:id" json:"id"`
	EventType    string    `gorm:"column:event_type;type:varchar(24);not null;index;index:idx_search_events_created_type,priority:2" json:"event_type"`
	QueryText    string    `gorm:"column:query_text;type:varchar(80);not null;default:''" json:"query_text,omitempty"`
	MatchedCount int       `gorm:"column:matched_count;not null;default:0" json:"matched_count"`
	TargetType   string    `gorm:"column:target_type;type:varchar(24);not null;default:''" json:"target_type,omitempty"`
	TargetID     *uint     `gorm:"column:target_id" json:"target_id,omitempty"`
	TargetLabel  string    `gorm:"column:target_label;type:varchar(160);not null;default:''" json:"target_label,omitempty"`
	CreatedAt    time.Time `gorm:"column:created_at;autoCreateTime;index;index:idx_search_events_created_type,priority:1" json:"created_at"`
}

func (SearchEvent) TableName() string {
	return "search_events"
}

// UserFeedback stores anonymous, PDPA-safe user feedback and issue reports
// in the `user_feedbacks` table. Never stores IP addresses, GPS coordinates, or User-Agent.
type UserFeedback struct {
	ID           uint      `gorm:"primaryKey;column:id" json:"id"`
	Category     string    `gorm:"column:category;type:varchar(32);not null;index" json:"category"`
	BuildingID   *uint     `gorm:"column:building_id;index" json:"building_id"`
	BuildingName string    `gorm:"column:building_name;type:varchar(200);not null;default:''" json:"building_name"`
	Rating       *int      `gorm:"column:rating" json:"rating"`
	Message      string    `gorm:"column:message;type:text;not null" json:"message"`
	Status       string    `gorm:"column:status;type:varchar(24);not null;default:'new';index" json:"status"`
	AdminNote    string    `gorm:"column:admin_note;type:varchar(500);not null;default:''" json:"admin_note"`
	Lang         string    `gorm:"column:lang;type:varchar(8);not null;default:'th'" json:"lang"`
	CreatedAt    time.Time `gorm:"column:created_at;autoCreateTime;index" json:"created_at"`
	UpdatedAt    time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updated_at"`
}

func (UserFeedback) TableName() string {
	return "user_feedbacks"
}
