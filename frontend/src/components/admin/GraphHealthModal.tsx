"use client";

import { useMemo } from "react";
import {
    Activity,
    AlertTriangle,
    Building2,
    CheckCircle2,
    Compass,
    Copy,
    Crosshair,
    GitBranch,
    Info,
    MapPin,
    MapPinOff,
    X,
} from "lucide-react";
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

/**
 * Pure client-side analyzer for the currently loaded map version's routing graph.
 * Strictly advisory (read-only).
 */
export function analyzeRoutingGraphHealth(
    nodes: MapNode[],
    edges: MapEdge[]
): GraphHealthReport {
    const nodeById = new Map<number, MapNode>();
    for (const n of nodes) {
        nodeById.set(n.id, n);
    }

    const anyDegree = new Map<number, number>();
    const activeAdj = new Map<number, Set<number>>();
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
            if (!activeAdj.has(a)) activeAdj.set(a, new Set());
            if (!activeAdj.has(b)) activeAdj.set(b, new Set());
            activeAdj.get(a)!.add(b);
            activeAdj.get(b)!.add(a);
        }
    }

    // Closed buildings (is_active === false) and their Orange arrival points are skipped from alerts
    const closedBuildingIds = new Set<number>();
    for (const n of nodes) {
        if (n.is_building && n.is_active === false) closedBuildingIds.add(n.id);
    }
    const isClosedArrival = (n: MapNode) =>
        n.is_active === false ||
        (n.building_node_id != null && closedBuildingIds.has(n.building_node_id));

    // Track active Orange building arrival points (node_type === "building_entrance") connected to active edges
    const buildingsWithConnectedArrival = new Set<number>();
    for (const n of nodes) {
        if (
            !n.is_building &&
            n.node_type === "building_entrance" &&
            !isClosedArrival(n) &&
            n.building_node_id &&
            (activeAdj.get(n.id)?.size ?? 0) > 0
        ) {
            buildingsWithConnectedArrival.add(n.building_node_id);
        }
    }

    // 1. Active Green buildings with neither a connected Orange arrival point nor a direct active edge (legacy fallback)
    const unconnectedBuildings = nodes.filter(
        (n) =>
            n.is_building &&
            n.is_active !== false &&
            !buildingsWithConnectedArrival.has(n.id) &&
            (activeAdj.get(n.id)?.size ?? 0) === 0
    );

    // 1b. Active Orange arrival points with 0 active connected path edges (skipping closed buildings)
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

    // 3. Disconnected sub-graphs / isolated islands (BFS across nodes with >= 1 active edge)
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
            const mainComponentNodeCount = components[0]?.length ?? 0;

            const disconnectedIslands: GraphHealthIsland[] = components
                .slice(1)
                .map((comp, idx) => {
                    const compNodes = comp
                        .map((id) => nodeById.get(id))
                        .filter((n): n is MapNode => Boolean(n));
                    const buildingNodes = compNodes.filter((n) => n.is_building);
                    const anchor = buildingNodes[0] ?? compNodes[0];
                    const names = (buildingNodes.length > 0 ? buildingNodes : compNodes)
                        .slice(0, 2)
                        .map((n) => n.name || `จุด #${n.id}`);
                    const extra =
                        (buildingNodes.length > 0 ? buildingNodes.length : compNodes.length) -
                        names.length;
                    return {
                        id: `island-${idx + 1}`,
                        nodeCount: comp.length,
                        buildingCount: buildingNodes.length,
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

        interface GraphHealthModalProps {
            open: boolean;
            onClose: () => void;
            nodes: MapNode[];
            edges: MapEdge[];
            versionName?: string;
            onFocusLocation: (target: { lat: number; lng: number; label?: string }) => void;
        }

        export default function GraphHealthModal({
            open,
            onClose,
            nodes,
            edges,
            versionName,
            onFocusLocation,
        }: GraphHealthModalProps) {
            const report = useMemo(
                () => analyzeRoutingGraphHealth(nodes, edges),
                [nodes, edges]
            );

            if (!open) return null;

            const handleJump = (lat: number, lng: number, label?: string) => {
                onFocusLocation({ lat, lng, label });
                onClose();
            };

            return (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="ตรวจสอบสุขภาพกราฟเส้นทาง"
                    className="fixed inset-0 z-[1200] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
                    onClick={onClose}
                >
                    <div
                        className="bg-white rounded-2xl border border-slate-200/90 shadow-2xl w-full max-w-xl max-h-[86vh] flex flex-col overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Header */}
                        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <div
                                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${report.totalIssues === 0
                                        ? "bg-emerald-50 text-emerald-700"
                                        : "bg-amber-50 text-amber-600"
                                        }`}
                                >
                                    <Activity className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                    <h2 className="text-sm font-semibold text-slate-900 truncate">
                                        ตรวจสอบสุขภาพกราฟเส้นทาง
                                    </h2>
                                    <p className="text-[11px] text-slate-500 truncate">
                                        {versionName ? `เวอร์ชัน: ${versionName} · ` : ""}
                                        {nodes.length} จุด · {report.activeEdgeCount} เส้นทางเปิดใช้งาน
                                    </p>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={onClose}
                                aria-label="ปิดหน้าต่างตรวจสอบกราฟ"
                                className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        {/* Body */}
                        <div className="flex-1 overflow-y-auto p-5 space-y-4">
                            {/* Advisory Notice */}
                            <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 flex items-start gap-2 text-xs text-slate-600 leading-relaxed">
                                <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                                <span>
                                    เครื่องมือนี้ใช้สำหรับตรวจสอบและแจ้งเตือนเท่านั้น (ไม่บล็อกการบันทึกหรือเผยแพร่)
                                    อาคารที่ปิดใช้งานชั่วคราวหรือจงใจยังไม่เชื่อมเส้นทางสามารถข้ามได้
                                </span>
                            </div>

                            {report.totalIssues === 0 ? (
                                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-6 text-center space-y-2">
                                    <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                                    <p className="text-sm font-semibold text-emerald-900">
                                        กราฟเส้นทางสมบูรณ์ พร้อมใช้งาน
                                    </p>
                                    <p className="text-xs text-emerald-700">
                                        ไม่พบอาคารไร้ทางเชื่อม จุดลอย กลุ่มเส้นทางขาดช่วง เส้นทางซ้ำ หรือพิกัดนอกเขตโรงพยาบาล
                                    </p>
                                </div>
                            ) : (
                                <div className="space-y-3.5">
                                    {/* 1. Unconnected Buildings */}
                                    {report.unconnectedBuildings.length > 0 && (
                                        <section className="rounded-xl border border-slate-200 overflow-hidden">
                                            <div className="px-3.5 py-2 bg-amber-50/80 border-b border-amber-200/70 flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-amber-900 inline-flex items-center gap-1.5">
                                                    <Building2 className="w-3.5 h-3.5 text-amber-600" />
                                                    อาคารที่ยังไม่มีเส้นทางเชื่อม
                                                </span>
                                                <span className="text-[11px] font-semibold tabular-nums text-amber-700 bg-white px-2 py-0.5 rounded-full border border-amber-200">
                                                    {report.unconnectedBuildings.length} แห่ง
                                                </span>
                                            </div>
                                            <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                                                {report.unconnectedBuildings.map((node) => (
                                                    <button
                                                        key={node.id}
                                                        type="button"
                                                        onClick={() =>
                                                            handleJump(node.lat, node.lng, node.name || `อาคาร #${node.id}`)
                                                        }
                                                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                                                    >
                                                        <div className="min-w-0">
                                                            <p className="text-xs font-medium text-slate-900 truncate">
                                                                {node.name || `อาคาร #${node.id}`}
                                                            </p>
                                                            <p className="text-[11px] text-slate-400 font-mono">
                                                                #{node.id} · {node.lat.toFixed(5)}, {node.lng.toFixed(5)}
                                                            </p>
                                                        </div>
                                                        <span className="text-[11px] font-medium text-teal-700 inline-flex items-center gap-1 shrink-0">
                                                            <Crosshair className="w-3 h-3" />
                                                            ไปยังจุดนี้
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        </section>
                                    )}

                                    {/* 1b. Unconnected Orange Building Arrival Points */}
                                    {report.unconnectedArrivalPoints.length > 0 && (
                                        <section className="rounded-xl border border-slate-200 overflow-hidden">
                                            <div className="px-3.5 py-2 bg-orange-50/80 border-b border-orange-200/70 flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-orange-900 inline-flex items-center gap-1.5">
                                                    <MapPin className="w-3.5 h-3.5 text-orange-600" />
                                                    จุดถึงอาคาร (สีส้ม) ยังไม่เชื่อมกับเส้นทางสีฟ้า
                                                </span>
                                                <span className="text-[11px] font-semibold tabular-nums text-orange-700 bg-white px-2 py-0.5 rounded-full border border-orange-200">
                                                    {report.unconnectedArrivalPoints.length} จุด
                                                </span>
                                            </div>
                                            <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                                                {report.unconnectedArrivalPoints.map((node) => (
                                                    <button
                                                        key={node.id}
                                                        type="button"
                                                        onClick={() =>
                                                            handleJump(node.lat, node.lng, node.name || `จุดถึง #${node.id}`)
                                                        }
                                                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                                                    >
                                                        <div className="min-w-0">
                                                            <p className="text-xs font-medium text-slate-900 truncate">
                                                                {node.name || `จุดถึงอาคาร #${node.id}`}
                                                            </p>
                                                            <p className="text-[11px] text-slate-400 font-mono">
                                                                #{node.id} · {node.lat.toFixed(5)}, {node.lng.toFixed(5)}
                                                            </p>
                                                        </div>
                                                        <span className="text-[11px] font-medium text-teal-700 inline-flex items-center gap-1 shrink-0">
                                                            <Crosshair className="w-3 h-3" />
                                                            ไปยังจุดนี้
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        </section>
                                    )}

                                    {/* 2. Disconnected Sub-Graphs / Islands */}
                                    {report.disconnectedIslands.length > 0 && (
                                        <section className="rounded-xl border border-slate-200 overflow-hidden">
                                            <div className="px-3.5 py-2 bg-rose-50/80 border-b border-rose-200/70 flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-rose-900 inline-flex items-center gap-1.5">
                                                    <GitBranch className="w-3.5 h-3.5 text-rose-600" />
                                                    กลุ่มเส้นทางที่ขาดจากเครือข่ายหลัก
                                                </span>
                                                <span className="text-[11px] font-semibold tabular-nums text-rose-700 bg-white px-2 py-0.5 rounded-full border border-rose-200">
                                                    {report.disconnectedIslands.length} กลุ่ม
                                                </span>
                                            </div>
                                            <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                                                {report.disconnectedIslands.map((island, idx) => (
                                                    <button
                                                        key={island.id}
                                                        type="button"
                                                        onClick={() =>
                                                            handleJump(island.lat, island.lng, island.sampleLabel)
                                                        }
                                                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                                                    >
                                                        <div className="min-w-0">
                                                            <p className="text-xs font-medium text-slate-900 truncate">
                                                                กลุ่มย่อย #{idx + 1}: {island.sampleLabel}
                                                            </p>
                                                            <p className="text-[11px] text-slate-500">
                                                                {island.nodeCount} จุด ({island.buildingCount} อาคาร) — แยกจากเครือข่ายหลัก ({report.mainComponentNodeCount} จุด)
                                                            </p>
                                                        </div>
                                                        <span className="text-[11px] font-medium text-teal-700 inline-flex items-center gap-1 shrink-0">
                                                            <Crosshair className="w-3 h-3" />
                                                            ซูมดู
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        </section>
                                    )}

                                    {/* 3. Duplicate Edges */}
                                    {report.duplicateEdges.length > 0 && (
                                        <section className="rounded-xl border border-slate-200 overflow-hidden">
                                            <div className="px-3.5 py-2 bg-orange-50/80 border-b border-orange-200/70 flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-orange-900 inline-flex items-center gap-1.5">
                                                    <Copy className="w-3.5 h-3.5 text-orange-600" />
                                                    เส้นทางซ้ำซ้อน
                                                </span>
                                                <span className="text-[11px] font-semibold tabular-nums text-orange-700 bg-white px-2 py-0.5 rounded-full border border-orange-200">
                                                    {report.duplicateEdges.length} คู่
                                                </span>
                                            </div>
                                            <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                                                {report.duplicateEdges.map((dup) => (
                                                    <button
                                                        key={dup.pairKey}
                                                        type="button"
                                                        onClick={() =>
                                                            handleJump(dup.lat, dup.lng, `${dup.fromLabel} ↔ ${dup.toLabel}`)
                                                        }
                                                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                                                    >
                                                        <div className="min-w-0">
                                                            <p className="text-xs font-medium text-slate-900 truncate">
                                                                {dup.fromLabel} ↔ {dup.toLabel}
                                                            </p>
                                                            <p className="text-[11px] text-slate-500">
                                                                พบเส้นเชื่อมซ้อนกัน {dup.count} เส้น
                                                            </p>
                                                        </div>
                                                        <span className="text-[11px] font-medium text-teal-700 inline-flex items-center gap-1 shrink-0">
                                                            <Crosshair className="w-3 h-3" />
                                                            ไปยังเส้นนี้
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        </section>
                                    )}

                                    {/* 4. Orphan Non-Building Junctions */}
                                    {report.orphanJunctions.length > 0 && (
                                        <section className="rounded-xl border border-slate-200 overflow-hidden">
                                            <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                                                    <MapPinOff className="w-3.5 h-3.5 text-slate-500" />
                                                    จุดนำทางลอย / ไม่เชื่อมเส้นทาง
                                                </span>
                                                <span className="text-[11px] font-semibold tabular-nums text-slate-600 bg-white px-2 py-0.5 rounded-full border border-slate-200">
                                                    {report.orphanJunctions.length} จุด
                                                </span>
                                            </div>
                                            <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                                                {report.orphanJunctions.map((node) => (
                                                    <button
                                                        key={node.id}
                                                        type="button"
                                                        onClick={() =>
                                                            handleJump(node.lat, node.lng, node.name || `จุด #${node.id}`)
                                                        }
                                                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                                                    >
                                                        <div className="min-w-0">
                                                            <p className="text-xs font-medium text-slate-900 truncate">
                                                                {node.name || `จุดทางแยก #${node.id}`}
                                                            </p>
                                                            <p className="text-[11px] text-slate-400 font-mono">
                                                                #{node.id} · {node.lat.toFixed(5)}, {node.lng.toFixed(5)}
                                                            </p>
                                                        </div>
                                                        <span className="text-[11px] font-medium text-teal-700 inline-flex items-center gap-1 shrink-0">
                                                            <Crosshair className="w-3 h-3" />
                                                            ไปยังจุดนี้
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        </section>
                                    )}

                                    {/* 5. Out of Hospital Bounds */}
                                    {report.outOfBoundsNodes.length > 0 && (
                                        <section className="rounded-xl border border-slate-200 overflow-hidden">
                                            <div className="px-3.5 py-2 bg-rose-50/80 border-b border-rose-200/70 flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-rose-900 inline-flex items-center gap-1.5">
                                                    <Compass className="w-3.5 h-3.5 text-rose-600" />
                                                    พิกัดอยู่นอกเขต รพ.สกลนคร
                                                </span>
                                                <span className="text-[11px] font-semibold tabular-nums text-rose-700 bg-white px-2 py-0.5 rounded-full border border-rose-200">
                                                    {report.outOfBoundsNodes.length} จุด
                                                </span>
                                            </div>
                                            <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                                                {report.outOfBoundsNodes.map((node) => (
                                                    <button
                                                        key={node.id}
                                                        type="button"
                                                        onClick={() =>
                                                            handleJump(node.lat, node.lng, node.name || `จุด #${node.id}`)
                                                        }
                                                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                                                    >
                                                        <div className="min-w-0">
                                                            <p className="text-xs font-medium text-slate-900 truncate">
                                                                {node.name || `จุด #${node.id}`}
                                                            </p>
                                                            <p className="text-[11px] text-slate-400 font-mono">
                                                                {node.lat.toFixed(5)}, {node.lng.toFixed(5)}
                                                            </p>
                                                        </div>
                                                        <span className="text-[11px] font-medium text-teal-700 inline-flex items-center gap-1 shrink-0">
                                                            <Crosshair className="w-3 h-3" />
                                                            ไปยังจุดนี้
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        </section>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Footer */}
                        <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between gap-2 shrink-0">
                            <span className="text-[11px] text-slate-500 inline-flex items-center gap-1.5">
                                {report.totalIssues > 0 ? (
                                    <>
                                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                        <span>พบข้อสังเกตทั้งหมด {report.totalIssues} รายการ</span>
                                    </>
                                ) : (
                                    <>
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                        <span>ไม่พบปัญหาในกราฟเส้นทาง</span>
                                    </>
                                )}
                            </span>
                            <button
                                type="button"
                                onClick={onClose}
                                className="h-8 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer transition-colors"
                            >
                                ปิดหน้าต่าง
                            </button>
                        </div>
                    </div>
                </div>
            );
        }
