package services

import (
	"container/heap"
	"math"

	"hospital-nav-backend/models"
)

const (
	// MinEdgeWeightM clamps degenerate zero-length edges so traversal and bearing
	// calculations never collapse to 0m.
	MinEdgeWeightM = 0.1
	// CoveredWalkwayFactor discounts covered edges during weighted Dijkstra search
	// so covered hospital walkways are preferred without taking extreme detours.
	CoveredWalkwayFactor = 0.82
)

// RoutingOptions controls edge eligibility and traversal weighting during pathfinding.
type RoutingOptions struct {
	WheelchairOnly bool
	PreferCovered  bool
	// NodeTypes optionally maps nodeID -> node_type so WheelchairOnly can exclude "stairs" nodes.
	NodeTypes map[uint]string
}

type neighbor struct {
	nodeID   uint
	cost     float64
	physDist float64
}

type prevStep struct {
	nodeID   uint
	physDist float64
}

type pqItem struct {
	nodeID uint
	dist   float64
}

type priorityQueue []pqItem

func (pq priorityQueue) Len() int           { return len(pq) }
func (pq priorityQueue) Less(i, j int) bool { return pq[i].dist < pq[j].dist }
func (pq priorityQueue) Swap(i, j int)      { pq[i], pq[j] = pq[j], pq[i] }

func (pq *priorityQueue) Push(x any) {
	*pq = append(*pq, x.(pqItem))
}

func (pq *priorityQueue) Pop() any {
	old := *pq
	n := len(old)
	item := old[n-1]
	*pq = old[:n-1]
	return item
}

// IsEdgeAllowed reports whether an edge can be traversed under the given RoutingOptions.
func IsEdgeAllowed(e models.MapEdge, opts RoutingOptions) bool {
	if !e.IsActive {
		return false
	}
	if math.IsNaN(e.DistanceM) || math.IsInf(e.DistanceM, 0) || e.DistanceM < 0 {
		return false
	}
	if opts.WheelchairOnly {
		if !e.IsWheelchairFriendly {
			return false
		}
		if opts.NodeTypes != nil {
			if opts.NodeTypes[e.FromNode] == "stairs" || opts.NodeTypes[e.ToNode] == "stairs" {
				return false
			}
		}
	}
	return true
}

// EffectiveEdgeDistance returns the physical edge length clamped to at least MinEdgeWeightM.
func EffectiveEdgeDistance(e models.MapEdge) float64 {
	if e.DistanceM < MinEdgeWeightM {
		return MinEdgeWeightM
	}
	return e.DistanceM
}

// EffectiveEdgeWeight returns the Dijkstra traversal cost for an edge under opts.
func EffectiveEdgeWeight(e models.MapEdge, opts RoutingOptions) float64 {
	weight := EffectiveEdgeDistance(e)
	if opts.PreferCovered && e.IsCovered {
		weight *= CoveredWalkwayFactor
	}
	return weight
}

// ComputeReachableNodes performs a reverse BFS from targetIDs over the undirected graph
// filtered by opts, returning the set of all node IDs that have a valid path to at least
// one target node.
func ComputeReachableNodes(edges []models.MapEdge, targetIDs []uint, opts RoutingOptions) map[uint]bool {
	reachable := make(map[uint]bool)
	if len(targetIDs) == 0 {
		return reachable
	}

	adj := make(map[uint][]uint)
	for _, e := range edges {
		if !IsEdgeAllowed(e, opts) {
			continue
		}
		adj[e.FromNode] = append(adj[e.FromNode], e.ToNode)
		adj[e.ToNode] = append(adj[e.ToNode], e.FromNode)
	}

	queue := make([]uint, 0, len(targetIDs))
	for _, id := range targetIDs {
		if id == 0 || reachable[id] {
			continue
		}
		if opts.WheelchairOnly && opts.NodeTypes != nil && opts.NodeTypes[id] == "stairs" {
			continue
		}
		reachable[id] = true
		queue = append(queue, id)
	}

	for head := 0; head < len(queue); head++ {
		curr := queue[head]
		for _, nb := range adj[curr] {
			if !reachable[nb] {
				reachable[nb] = true
				queue = append(queue, nb)
			}
		}
	}

	return reachable
}

// FindShortestPath runs Dijkstra's algorithm on an undirected graph built from active map_edges.
// Returns the ordered sequence of node IDs from startID to targetID, total distance in meters,
// and a boolean indicating whether a valid path was found.
func FindShortestPath(edges []models.MapEdge, startID, targetID uint) ([]uint, float64, bool) {
	return FindShortestPathWithOptions(edges, startID, targetID, RoutingOptions{})
}

// FindShortestPathWithOptions runs weighted, accessibility-aware Dijkstra from startID to targetID.
// When PreferCovered is true, covered edges receive a 0.82x weight multiplier during search,
// while the returned distance remains the true physical distance in meters.
func FindShortestPathWithOptions(edges []models.MapEdge, startID, targetID uint, opts RoutingOptions) ([]uint, float64, bool) {
	path, actualDist, _, ok := FindShortestPathToAny(edges, startID, []uint{targetID}, opts)
	return path, actualDist, ok
}

// FindShortestPathToAny runs a single-pass weighted Dijkstra from startID to the closest reachable
// node in targetIDs. It returns the ordered node path, true physical distance in meters,
// weighted traversal cost, and whether a path was found.
func FindShortestPathToAny(
	edges []models.MapEdge,
	startID uint,
	targetIDs []uint,
	opts RoutingOptions,
) ([]uint, float64, float64, bool) {
	if len(targetIDs) == 0 {
		return nil, 0, 0, false
	}

	targetSet := make(map[uint]bool, len(targetIDs))
	for _, id := range targetIDs {
		if id != 0 {
			targetSet[id] = true
		}
	}
	if len(targetSet) == 0 {
		return nil, 0, 0, false
	}

	if targetSet[startID] {
		return []uint{startID}, 0, 0, true
	}

	// Build an undirected adjacency list from allowed active edges only.
	adj := make(map[uint][]neighbor)
	for _, e := range edges {
		if !IsEdgeAllowed(e, opts) {
			continue
		}
		physDist := EffectiveEdgeDistance(e)
		cost := physDist
		if opts.PreferCovered && e.IsCovered {
			cost *= CoveredWalkwayFactor
		}
		adj[e.FromNode] = append(adj[e.FromNode], neighbor{nodeID: e.ToNode, cost: cost, physDist: physDist})
		adj[e.ToNode] = append(adj[e.ToNode], neighbor{nodeID: e.FromNode, cost: cost, physDist: physDist})
	}

	if len(adj[startID]) == 0 {
		return nil, 0, 0, false
	}
	hasReachableTarget := false
	for id := range targetSet {
		if len(adj[id]) > 0 {
			hasReachableTarget = true
			break
		}
	}
	if !hasReachableTarget {
		return nil, 0, 0, false
	}

	costDist := map[uint]float64{startID: 0}
	prev := make(map[uint]prevStep)

	pq := &priorityQueue{{nodeID: startID, dist: 0}}
	heap.Init(pq)

	var reachedTarget uint
	found := false

	for pq.Len() > 0 {
		current := heap.Pop(pq).(pqItem)

		// Skip outdated queue entries.
		if best, ok := costDist[current.nodeID]; ok && current.dist > best {
			continue
		}

		if targetSet[current.nodeID] {
			reachedTarget = current.nodeID
			found = true
			break
		}

		for _, nb := range adj[current.nodeID] {
			candidateCost := current.dist + nb.cost
			if prevBest, exists := costDist[nb.nodeID]; !exists || candidateCost < prevBest {
				costDist[nb.nodeID] = candidateCost
				prev[nb.nodeID] = prevStep{nodeID: current.nodeID, physDist: nb.physDist}
				heap.Push(pq, pqItem{nodeID: nb.nodeID, dist: candidateCost})
			}
		}
	}

	if !found {
		return nil, 0, 0, false
	}

	// Reconstruct path from reachedTarget back to startID and sum true physical distances.
	var reversed []uint
	seen := make(map[uint]bool)
	actualDist := 0.0
	curr := reachedTarget
	for {
		if seen[curr] {
			return nil, 0, 0, false
		}
		seen[curr] = true
		reversed = append(reversed, curr)
		if curr == startID {
			break
		}
		step, ok := prev[curr]
		if !ok {
			return nil, 0, 0, false
		}
		actualDist += step.physDist
		curr = step.nodeID
	}

	// Reverse slice so it goes from startID -> reachedTarget.
	for i, j := 0, len(reversed)-1; i < j; i, j = i+1, j-1 {
		reversed[i], reversed[j] = reversed[j], reversed[i]
	}

	return reversed, actualDist, costDist[reachedTarget], true
}
