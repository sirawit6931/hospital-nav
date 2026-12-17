import type { MapEdge, MapNode } from "@/lib/api";
import { isWithinHospitalBounds } from "@/utils/gpsFilter";

export interface GraphHealthIsland {
  id: string;
  nodeCount: number;
  buildingCount: number;
  sampleLabel: string;
  lat: number;
  lng: number;
}

export interface GraphHealthDuplicateEdge {
  pairKey: string;
  fromNodeId: number;
  toNodeId: number;
  fromLabel: string;
  toLabel: string;
  count: number;
  lat: number;
  lng: number;
}

export interface GraphHealthReport {
  unconnectedBuildings: MapNode[];
  unconnectedArrivalPoints: MapNode[];
  orphanJunctions: MapNode[];
  disconnectedIslands: GraphHealthIsland[];
  duplicateEdges: GraphHealthDuplicateEdge[];
  outOfBoundsNodes: MapNode[];
  totalIssues: number;
  activeEdgeCount: number;
  mainComponentNodeCount: number;
}

function normalizePositiveId(value: number | null | undefined): number | null {
  if (value == null) return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Pure client-side analyzer for the currently loaded map version's routing graph.
 * Strictly advisory (read-only).
 *
 * Building connectivity and reachability follow the exact same rules as
 * `filterEffectiveActiveEdges` and `resolveBuildingArrivalCandidates` in
 * `backend/handlers/route.go`:
 *   1. Active linked Orange entrance nodes (`node_type === "building_entrance"`,
 *      `building_node_id === building.id`) with >= 1 effective active edge take
 *      priority.
 *   2. Direct effective active edges on the Green building center node are
 *      accepted as a backward-compatible fallback.
 *   3. An active building whose linked Orange entrance(s) have NO effective
 *      active edges (and whose Green center also has none) is still flagged.
 */
export function analyzeRoutingGraphHealth(
  nodes: MapNode[],
  edges: MapEdge[]
): GraphHealthReport {
  const nodeById = new Map<number, MapNode>();
  for (const n of nodes) {
    nodeById.set(n.id, n);
  }

  // Closed buildings (is_active === false) and their Orange arrival points are skipped from alerts
  const closedBuildingIds = new Set<number>();
  for (const n of nodes) {
    if (n.is_building && n.is_active === false) {
      closedBuildingIds.add(n.id);
    }
  }

  const isClosedArrival = (n: MapNode): boolean => {
    if (n.is_active === false) return true;
    const bid = normalizePositiveId(n.building_node_id);
    return bid !== null && closedBuildingIds.has(bid);
  };

  const disabledArrivalIds = new Set<number>();
  for (const n of nodes) {
    if (!n.is_building && n.node_type === "building_entrance" && isClosedArrival(n)) {
      disabledArrivalIds.add(n.id);
    }
  }

  const anyDegree = new Map<number, number>();
  const rawActiveDegree = new Map<number, number>();
  const pairEdgeCount = new Map<string, { a: number; b: number; count: number }>();
  let activeEdgeCount = 0;

  for (const edge of edges) {
    const a = edge.from_node;
    const b = edge.to_node;
    if (!nodeById.has(a) || !nodeById.has(b)) continue;

    anyDegree.set(a, (anyDegree.get(a) ?? 0) + 1);
    anyDegree.set(b, (anyDegree.get(b) ?? 0) + 1);

    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const pairKey = `${lo}-${hi}`;
    const existingPair = pairEdgeCount.get(pairKey);
    if (existingPair) {
      existingPair.count += 1;
    } else {
      pairEdgeCount.set(pairKey, { a: lo, b: hi, count: 1 });
    }

    if (edge.is_active) {
      activeEdgeCount += 1;
      if (a !== b) {
        rawActiveDegree.set(a, (rawActiveDegree.get(a) ?? 0) + 1);
        rawActiveDegree.set(b, (rawActiveDegree.get(b) ?? 0) + 1);
      }
    }
  }

  // Build effective active adjacency matching backend `filterEffectiveActiveEdges`
  const activeAdj = new Map<number, Set<number>>();
  for (const edge of edges) {
    if (!edge.is_active) continue;
    const a = edge.from_node;
    const b = edge.to_node;
    if (a === b || !nodeById.has(a) || !nodeById.has(b)) continue;

    // Exclude direct legacy edges to closed Green buildings
    if (closedBuildingIds.has(a) || closedBuildingIds.has(b)) continue;

    // Exclude dead-end arrival spurs (degree <= 1) to closed Orange entrances
    if (
      (disabledArrivalIds.has(a) && (rawActiveDegree.get(a) ?? 0) <= 1) ||
      (disabledArrivalIds.has(b) && (rawActiveDegree.get(b) ?? 0) <= 1)
    ) {
      continue;
    }

    if (!activeAdj.has(a)) activeAdj.set(a, new Set());
    if (!activeAdj.has(b)) activeAdj.set(b, new Set());
    activeAdj.get(a)!.add(b);
    activeAdj.get(b)!.add(a);
  }

  // Map active Green building ID -> connected active Orange entrance node IDs
  const connectedEntrancesByBuilding = new Map<number, number[]>();
  for (const n of nodes) {
    if (
      n.is_building ||
      n.node_type !== "building_entrance" ||
      isClosedArrival(n)
    ) {
      continue;
    }
    const bid = normalizePositiveId(n.building_node_id);
    if (bid === null) continue;
    const parent = nodeById.get(bid);
    if (!parent || !parent.is_building || parent.is_active === false) continue;
    if ((activeAdj.get(n.id)?.size ?? 0) === 0) continue;

    let list = connectedEntrancesByBuilding.get(bid);
    if (!list) {
      list = [];
      connectedEntrancesByBuilding.set(bid, list);
    }
    list.push(n.id);
  }

  // Resolve effective arrival candidate node IDs per active building
  // (Orange building_entrance nodes first; Green center node as fallback)
  const buildingArrivalCandidates = new Map<number, number[]>();
  const unconnectedBuildings: MapNode[] = [];

  for (const n of nodes) {
    if (!n.is_building || n.is_active === false) continue;

    const orangeEntrances = connectedEntrancesByBuilding.get(n.id);
    if (orangeEntrances && orangeEntrances.length > 0) {
      buildingArrivalCandidates.set(n.id, orangeEntrances);
    } else if ((activeAdj.get(n.id)?.size ?? 0) > 0) {
      buildingArrivalCandidates.set(n.id, [n.id]);
    } else {
      buildingArrivalCandidates.set(n.id, []);
      unconnectedBuildings.push(n);
    }
  }

  // 1b. Active Orange arrival points with 0 effective active connected path edges (skipping closed buildings)
  const unconnectedArrivalPoints = nodes.filter(
    (n) =>
      !n.is_building &&
      n.node_type === "building_entrance" &&
      !isClosedArrival(n) &&
      (activeAdj.get(n.id)?.size ?? 0) === 0
  );

  // 2. Orphan non-building Blue path/junction nodes with 0 edges at all (excluding Orange arrival points to avoid double-counting)
  const orphanJunctions = nodes.filter(
    (n) =>
      !n.is_building &&
      n.node_type !== "building_entrance" &&
      (anyDegree.get(n.id) ?? 0) === 0
  );

  // 3. Disconnected sub-graphs / isolated islands (BFS across nodes with >= 1 effective active edge)
  const visited = new Set<number>();
  const components: number[][] = [];
  for (const nodeId of activeAdj.keys()) {
    if (visited.has(nodeId)) continue;
    const queue: number[] = [nodeId];
    visited.add(nodeId);
    const comp: number[] = [];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      comp.push(curr);
      const neighbors = activeAdj.get(curr);
      if (!neighbors) continue;
      for (const next of neighbors) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    components.push(comp);
  }

  components.sort((a, b) => b.length - a.length);
  const mainComponentSet = new Set<number>(components[0] ?? []);
  const mainComponentNodeCount = mainComponentSet.size;

  const disconnectedIslands: GraphHealthIsland[] = components
    .slice(1)
    .map((comp, idx) => {
      const compSet = new Set<number>(comp);
      const compNodes = comp
        .map((id) => nodeById.get(id))
        .filter((n): n is MapNode => Boolean(n));

      // Evaluate building reachability using resolved Orange entrance candidates first
      // (matching backend `resolveBuildingArrivalCandidates`), excluding buildings
      // already reachable from the main component.
      const islandBuildings: MapNode[] = [];
      let firstBuildingAnchor: MapNode | undefined;
      for (const [buildingId, candidates] of buildingArrivalCandidates.entries()) {
        if (candidates.length === 0) continue;
        if (candidates.some((cid) => mainComponentSet.has(cid))) continue;
        const matchedCandidateId = candidates.find((cid) => compSet.has(cid));
        if (matchedCandidateId === undefined) continue;
        const buildingNode = nodeById.get(buildingId);
        if (!buildingNode) continue;
        islandBuildings.push(buildingNode);
        if (!firstBuildingAnchor) {
          firstBuildingAnchor = nodeById.get(matchedCandidateId) ?? buildingNode;
        }
      }

      const anchor = firstBuildingAnchor ?? compNodes[0];
      const names = (islandBuildings.length > 0 ? islandBuildings : compNodes)
        .slice(0, 2)
        .map((n) => n.name || `จุด #${n.id}`);
      const extra =
        (islandBuildings.length > 0 ? islandBuildings.length : compNodes.length) -
        names.length;
      return {
        id: `island-${idx + 1}`,
        nodeCount: comp.length,
        buildingCount: islandBuildings.length,
        sampleLabel:
          extra > 0 ? `${names.join(", ")} และอีก ${extra} จุด` : names.join(", "),
        lat: anchor?.lat ?? 17.1633,
        lng: anchor?.lng ?? 104.1581,
      };
    });

  // 4. Legacy duplicate undirected edges
  const duplicateEdges: GraphHealthDuplicateEdge[] = [];
  for (const [pairKey, info] of pairEdgeCount.entries()) {
    if (info.count <= 1) continue;
    const nodeA = nodeById.get(info.a);
    const nodeB = nodeById.get(info.b);
    if (!nodeA || !nodeB) continue;
    duplicateEdges.push({
      pairKey,
      fromNodeId: nodeA.id,
      toNodeId: nodeB.id,
      fromLabel: nodeA.name || `จุด #${nodeA.id}`,
      toLabel: nodeB.name || `จุด #${nodeB.id}`,
      count: info.count,
      lat: (nodeA.lat + nodeB.lat) / 2,
      lng: (nodeA.lng + nodeB.lng) / 2,
    });
  }

  // 5. Nodes outside HOSPITAL_BOUNDS
  const outOfBoundsNodes = nodes.filter(
    (n) => !isWithinHospitalBounds(n.lat, n.lng)
  );

  const totalIssues =
    unconnectedBuildings.length +
    unconnectedArrivalPoints.length +
    orphanJunctions.length +
    disconnectedIslands.length +
    duplicateEdges.length +
    outOfBoundsNodes.length;

  return {
    unconnectedBuildings,
    unconnectedArrivalPoints,
    orphanJunctions,
    disconnectedIslands,
    duplicateEdges,
    outOfBoundsNodes,
    totalIssues,
    activeEdgeCount,
    mainComponentNodeCount,
  };
}
