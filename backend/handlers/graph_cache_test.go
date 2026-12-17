package handlers

import (
	"sync"
	"sync/atomic"
	"testing"

	"hospital-nav-backend/models"
)

func makeTestSnapshot(versionID uint, edgeCount int) *RouteGraphSnapshot {
	nodes := []models.MapNode{
		{ID: 1, VersionID: versionID, Name: "A", IsActive: true, NodeType: "junction", Lat: 13.75, Lng: 100.50},
		{ID: 2, VersionID: versionID, Name: "B", IsActive: true, NodeType: "junction", Lat: 13.751, Lng: 100.501},
	}
	edges := make([]models.MapEdge, 0, edgeCount)
	for i := 0; i < edgeCount; i++ {
		edges = append(edges, models.MapEdge{
			ID:                   uint(i + 1),
			VersionID:            versionID,
			FromNode:             1,
			ToNode:               2,
			DistanceM:            25,
			IsActive:             true,
			IsWheelchairFriendly: true,
		})
	}
	return buildRouteGraphSnapshot(versionID, nodes, edges)
}

func TestRouteGraphCacheHitAndInvalidation(t *testing.T) {
	cache := newRouteGraphCache()
	var loadCalls atomic.Int32

	loader := func(versionID uint) (*RouteGraphSnapshot, error) {
		n := int(loadCalls.Add(1))
		return makeTestSnapshot(versionID, n), nil
	}

	// First call -> cache miss (loads)
	snap1, err := cache.GetOrLoad(1, loader)
	if err != nil {
		t.Fatalf("unexpected error on initial load: %v", err)
	}
	if loadCalls.Load() != 1 || len(snap1.ActiveEdges) != 1 {
		t.Fatalf("expected 1 load call and 1 edge, got calls=%d edges=%d", loadCalls.Load(), len(snap1.ActiveEdges))
	}

	// Second call -> cache hit (does not invoke loader)
	snap2, err := cache.GetOrLoad(1, loader)
	if err != nil {
		t.Fatalf("unexpected error on cache hit: %v", err)
	}
	if loadCalls.Load() != 1 || snap2 != snap1 {
		t.Fatalf("expected cache hit returning same snapshot, got calls=%d", loadCalls.Load())
	}

	// Invalidate version 1 -> next call reloads fresh graph
	cache.InvalidateVersion(1)
	snap3, err := cache.GetOrLoad(1, loader)
	if err != nil {
		t.Fatalf("unexpected error after invalidation: %v", err)
	}
	if loadCalls.Load() != 2 || len(snap3.ActiveEdges) != 2 {
		t.Fatalf("expected reload after invalidation (calls=2, edges=2), got calls=%d edges=%d", loadCalls.Load(), len(snap3.ActiveEdges))
	}

	// InvalidateAll clears all versions and liveVersionID
	var liveLoads atomic.Int32
	liveLoader := func() (uint, error) {
		liveLoads.Add(1)
		return 7, nil
	}
	if id, err := cache.GetOrLoadLiveVersionID(liveLoader); err != nil || id != 7 {
		t.Fatalf("expected live version 7, got %d (err=%v)", id, err)
	}
	if _, err := cache.GetOrLoadLiveVersionID(liveLoader); err != nil || liveLoads.Load() != 1 {
		t.Fatalf("expected cached live version hit, got liveLoads=%d", liveLoads.Load())
	}

	cache.InvalidateAll()
	if _, err := cache.GetOrLoad(1, loader); err != nil || loadCalls.Load() != 3 {
		t.Fatalf("expected reload after InvalidateAll, got calls=%d", loadCalls.Load())
	}
	if _, err := cache.GetOrLoadLiveVersionID(liveLoader); err != nil || liveLoads.Load() != 2 {
		t.Fatalf("expected live version reload after InvalidateAll, got liveLoads=%d", liveLoads.Load())
	}
}

func TestRouteGraphCacheStaleLoadCannotOverwriteInvalidation(t *testing.T) {
	cache := newRouteGraphCache()

	loadStarted := make(chan struct{})
	releaseStaleLoad := make(chan struct{})

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, err := cache.GetOrLoad(1, func(versionID uint) (*RouteGraphSnapshot, error) {
			close(loadStarted)
			<-releaseStaleLoad
			// Return stale snapshot with 1 edge
			return makeTestSnapshot(versionID, 1), nil
		})
		if err != nil {
			t.Errorf("unexpected error in stale loader goroutine: %v", err)
		}
	}()

	// Wait until stale DB load is in-flight, then invalidate before it finishes.
	<-loadStarted
	cache.InvalidateVersion(1)
	close(releaseStaleLoad)
	wg.Wait()

	// Next GetOrLoad MUST NOT see the stale 1-edge snapshot; it must invoke loader again
	// and receive the fresh 5-edge snapshot.
	freshCalls := 0
	snap, err := cache.GetOrLoad(1, func(versionID uint) (*RouteGraphSnapshot, error) {
		freshCalls++
		return makeTestSnapshot(versionID, 5), nil
	})
	if err != nil {
		t.Fatalf("unexpected error on fresh load: %v", err)
	}
	if freshCalls != 1 {
		t.Fatalf("expected stale in-flight load NOT to populate cache (freshCalls=1), got freshCalls=%d", freshCalls)
	}
	if len(snap.ActiveEdges) != 5 {
		t.Fatalf("expected fresh snapshot with 5 edges, got %d", len(snap.ActiveEdges))
	}
}

func TestRouteGraphCacheConcurrentReadAndInvalidation(t *testing.T) {
	cache := newRouteGraphCache()
	var loaderCount atomic.Int32

	loader := func(versionID uint) (*RouteGraphSnapshot, error) {
		loaderCount.Add(1)
		return makeTestSnapshot(versionID, 2), nil
	}
	liveLoader := func() (uint, error) {
		return 1, nil
	}

	const workers = 16
	const iterations = 100
	var wg sync.WaitGroup

	// Concurrent readers
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			versionID := uint((id % 3) + 1)
			for i := 0; i < iterations; i++ {
				snap, err := cache.GetOrLoad(versionID, loader)
				if err != nil || snap == nil || len(snap.ActiveEdges) != 2 {
					t.Errorf("invalid snapshot for version %d: err=%v snap=%v", versionID, err, snap)
					return
				}
				// Read maps/slices concurrently to verify zero data races
				_ = snap.NodeByID[1]
				_ = snap.ConnectedNodeSet[1]
				_ = snap.ActiveEdges[0].DistanceM

				if liveID, err := cache.GetOrLoadLiveVersionID(liveLoader); err != nil || liveID != 1 {
					t.Errorf("invalid live version id: %d err=%v", liveID, err)
					return
				}
			}
		}(w)
	}

	// Concurrent invalidators
	for w := 0; w < 4; w++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for i := 0; i < iterations; i++ {
				if i%5 == 0 {
					cache.InvalidateAll()
				} else {
					cache.InvalidateVersion(uint((i % 3) + 1))
				}
			}
		}(w)
	}

	wg.Wait()
	if loaderCount.Load() == 0 {
		t.Fatalf("expected at least one load call during concurrent test")
	}
}
