package handlers

import (
	"errors"
	"strings"
	"sync"

	"hospital-nav-backend/config"
	"hospital-nav-backend/models"
)

// RouteGraphSnapshot is an immutable in-memory routing snapshot for a single map version.
// Callers must treat all slices and maps inside RouteGraphSnapshot as strictly read-only
// so concurrent /api/route requests can read safely without locks or data races.
type RouteGraphSnapshot struct {
	VersionID        uint
	AllNodes         []models.MapNode
	NodeByID         map[uint]models.MapNode
	NodeTypes        map[uint]string
	AllEdges         []models.MapEdge
	ActiveEdges      []models.MapEdge
	ConnectedNodeSet map[uint]bool
	EntranceNodes    []models.MapNode
	ClosedNotices    []ClosedEdgeNotice
}

// buildRouteGraphSnapshot constructs an immutable RouteGraphSnapshot from raw nodes and edges.
func buildRouteGraphSnapshot(versionID uint, allNodes []models.MapNode, allEdges []models.MapEdge) *RouteGraphSnapshot {
	nodesCopy := make([]models.MapNode, len(allNodes))
	copy(nodesCopy, allNodes)

	edgesCopy := make([]models.MapEdge, len(allEdges))
	copy(edgesCopy, allEdges)

	nodeByID := make(map[uint]models.MapNode, len(nodesCopy))
	nodeTypes := make(map[uint]string, len(nodesCopy))
	entranceNodes := make([]models.MapNode, 0)
	for _, n := range nodesCopy {
		nodeByID[n.ID] = n
		nodeTypes[n.ID] = n.NodeType
		if !n.IsBuilding && n.IsActive && n.NodeType == "building_entrance" && n.BuildingNodeID != nil {
			entranceNodes = append(entranceNodes, n)
		}
	}

	activeEdges, connectedNodeSet := filterEffectiveActiveEdges(edgesCopy, nodesCopy)

	closedNotices := make([]ClosedEdgeNotice, 0)
	for _, edge := range edgesCopy {
		if !edge.IsActive {
			if reason := strings.TrimSpace(edge.ClosureReason); reason != "" {
				closedNotices = append(closedNotices, ClosedEdgeNotice{
					ID:            edge.ID,
					FromNode:      edge.FromNode,
					ToNode:        edge.ToNode,
					ClosureReason: reason,
				})
			}
		}
	}

	return &RouteGraphSnapshot{
		VersionID:        versionID,
		AllNodes:         nodesCopy,
		NodeByID:         nodeByID,
		NodeTypes:        nodeTypes,
		AllEdges:         edgesCopy,
		ActiveEdges:      activeEdges,
		ConnectedNodeSet: connectedNodeSet,
		EntranceNodes:    entranceNodes,
		ClosedNotices:    closedNotices,
	}
}

// RouteGraphCache stores immutable per-version routing graphs and the resolved live version ID
// protected by a sync.RWMutex. A monotonic generation counter prevents stale in-flight loads
// from overwriting newer invalidations.
type RouteGraphCache struct {
	mu            sync.RWMutex
	byVersion     map[uint]*RouteGraphSnapshot
	generation    uint64
	liveVersionID uint
	liveGen       uint64
}

func newRouteGraphCache() *RouteGraphCache {
	return &RouteGraphCache{
		byVersion: make(map[uint]*RouteGraphSnapshot),
	}
}

var routeGraphCache = newRouteGraphCache()

// GetOrLoad returns the cached immutable snapshot for versionID, or invokes loader on miss.
// If an invalidation occurred while loader was running (generation changed), the freshly loaded
// snapshot is still returned to the current caller but NOT stored into the cache.
func (c *RouteGraphCache) GetOrLoad(
	versionID uint,
	loader func(uint) (*RouteGraphSnapshot, error),
) (*RouteGraphSnapshot, error) {
	c.mu.RLock()
	if snap, ok := c.byVersion[versionID]; ok && snap != nil {
		c.mu.RUnlock()
		return snap, nil
	}
	genBefore := c.generation
	c.mu.RUnlock()

	snap, err := loader(versionID)
	if err != nil {
		return nil, err
	}
	if snap == nil {
		return nil, errors.New("graph loader returned nil snapshot")
	}

	c.mu.Lock()
	if c.generation == genBefore {
		c.byVersion[versionID] = snap
	}
	c.mu.Unlock()

	return snap, nil
}

// InvalidateVersion evicts a single version's cached graph and advances generation so any
// concurrent in-flight load started before this invalidation cannot populate stale data.
func (c *RouteGraphCache) InvalidateVersion(versionID uint) {
	c.mu.Lock()
	c.generation++
	delete(c.byVersion, versionID)
	c.mu.Unlock()
}

// InvalidateAll evicts every cached version graph and the cached live version ID.
func (c *RouteGraphCache) InvalidateAll() {
	c.mu.Lock()
	c.generation++
	c.liveGen++
	c.liveVersionID = 0
	clear(c.byVersion)
	c.mu.Unlock()
}

// GetOrLoadLiveVersionID returns the cached active live version ID, or invokes loader on miss.
// Stale-load protected via liveGen.
func (c *RouteGraphCache) GetOrLoadLiveVersionID(loader func() (uint, error)) (uint, error) {
	c.mu.RLock()
	if c.liveVersionID > 0 {
		id := c.liveVersionID
		c.mu.RUnlock()
		return id, nil
	}
	genBefore := c.liveGen
	c.mu.RUnlock()

	id, err := loader()
	if err != nil {
		return 0, err
	}

	c.mu.Lock()
	if c.liveGen == genBefore && id > 0 {
		c.liveVersionID = id
	}
	c.mu.Unlock()

	return id, nil
}

func loadRouteGraphSnapshotFromDB(versionID uint) (*RouteGraphSnapshot, error) {
	if config.DB == nil {
		return nil, errors.New("database is not initialized")
	}

	var allEdges []models.MapEdge
	if err := config.DB.Where("version_id = ?", versionID).Find(&allEdges).Error; err != nil {
		return nil, err
	}

	var allNodes []models.MapNode
	if err := config.DB.Where("version_id = ?", versionID).Find(&allNodes).Error; err != nil {
		return nil, err
	}

	return buildRouteGraphSnapshot(versionID, allNodes, allEdges), nil
}

// getRouteGraphSnapshot fetches the immutable cached routing graph for versionID (loading from DB on miss).
func getRouteGraphSnapshot(versionID uint) (*RouteGraphSnapshot, error) {
	return routeGraphCache.GetOrLoad(versionID, loadRouteGraphSnapshotFromDB)
}

// InvalidateRouteGraphCache clears the cached routing graph for a specific map version.
func InvalidateRouteGraphCache(versionID uint) {
	if versionID == 0 {
		return
	}
	routeGraphCache.InvalidateVersion(versionID)
}

// InvalidateAllRouteGraphCache clears all cached routing graphs and live version resolution.
func InvalidateAllRouteGraphCache() {
	routeGraphCache.InvalidateAll()
}
