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
import {
    analyzeRoutingGraphHealth,
    type GraphHealthDuplicateEdge,
    type GraphHealthIsland,
    type GraphHealthReport,
} from "@/utils/graphHealth";

export {
    analyzeRoutingGraphHealth,
    type GraphHealthDuplicateEdge,
    type GraphHealthIsland,
    type GraphHealthReport,
};

interface GraphHealthModalProps {
    open: boolean;
    onClose: () => void;
    nodes: MapNode[];
    edges: MapEdge[];
    report?: GraphHealthReport;
    versionName?: string;
    onFocusLocation: (target: { lat: number; lng: number; label?: string }) => void;
}

export default function GraphHealthModal({
    open,
    onClose,
    nodes,
    edges,
    report: providedReport,
    versionName,
    onFocusLocation,
}: GraphHealthModalProps) {
    const computedReport = useMemo(
        () => (providedReport ? null : analyzeRoutingGraphHealth(nodes, edges)),
        [providedReport, nodes, edges]
    );
    const report = providedReport ?? computedReport!;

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
