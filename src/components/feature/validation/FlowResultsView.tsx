/**
 * A finished (or running) email run drawn on the flow it followed.
 *
 * The same boxes and arrows as the preset editor, read-only, with the run's
 * numbers on them: each box says how many contacts reached it and how they
 * split, each arrow says how many contacts took it and gets thicker with
 * volume, and each ending says how many contacts finished there. Clicking a
 * box opens its details underneath.
 *
 * The figures come from the run's per-box progress. A box's "yes" arrow
 * carries what it found (or, for verification, what was valid); its "no"
 * arrow carries everything else that left it: misses, skips and contacts it
 * could not check because of its supplier account.
 */

import React, { useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import type { EmailFlow, EmailStage } from "../../../api/emailEnrichment";
import type { EmailStageProgress } from "../../../api/contactValidation";
import { END_BOX, START_ID, STAGE_BOX, exitLabels, stageNumbers, tidyFlow } from "./emailFlow";
import { useMeasuredNodes } from "./useMeasuredNodes";

const GREEN = "#2e7d32";
const GREY = "#7d877f";
const RED = "#c0392b";
/** The colour every "not found" / "not valid" count is written in. */
const MISS_RED = "#c62828";

// ---------------------------------------------------------------- boxes

type ResultBoxData = {
  number: number;
  label: string;
  kind: "finder" | "verifier";
  checked: number;
  yes: number;
  no: number;
  health: number;
  skipped: number;
  inProgress: number;
  yesLabel: string;
  noLabel: string;
  reached: boolean;
};

type ResultEndData = { found: boolean; count: number; label: string };

type ResultStartData = { count: number };

const hiddenHandle: React.CSSProperties = { opacity: 0, width: 1, height: 1, border: 0, minWidth: 0, minHeight: 0 };

const ResultBox = ({ data, selected }: NodeProps<Node<ResultBoxData>>) => {
  const total = Math.max(data.checked, 1);
  const misses = Math.max(data.no - data.health - data.skipped, 0);

  return (
    <div
      style={{
        width: STAGE_BOX.width,
        minHeight: STAGE_BOX.height + 18,
        boxSizing: "border-box",
        padding: "8px 12px 9px",
        borderRadius: 12,
        background: "#ffffff",
        border: selected
          ? `2px solid #1f2a1f`
          : data.health > 0
            ? `1.5px solid #e3a59c`
            : "1px solid #cfd9cb",
        boxShadow: selected ? "0 0 0 4px rgba(31,42,31,0.12)" : "0 1px 2px rgba(20,40,20,0.06)",
        color: "#1f2a1f",
        opacity: data.reached ? 1 : 0.55,
        cursor: "pointer",
        position: "relative",
      }}
    >
      <Handle type="target" position={Position.Left} style={hiddenHandle} isConnectable={false} />

      {data.health > 0 && (
        <span
          style={{
            position: "absolute",
            right: -8,
            top: -11,
            background: RED,
            color: "#fff",
            fontSize: 10.5,
            fontWeight: 600,
            padding: "2px 7px",
            borderRadius: 999,
          }}
        >
          {data.health} couldn't check
        </span>
      )}

      <div
        style={{
          fontSize: 12.5,
          fontWeight: 600,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        <span style={{ color: "#8a948a", fontWeight: 500 }}>{data.number} · </span>
        {data.label}
      </div>

      <div style={{ fontSize: 11, color: "#56625a", marginTop: 2 }}>
        <b style={{ fontSize: 18, color: "#1f2a1f" }}>{data.checked}</b> contact{data.checked === 1 ? "" : "s"}
        {data.inProgress > 0 && <span style={{ color: GREEN }}> · {data.inProgress} in progress</span>}
      </div>

      {/* The split, as a bar: found, not found, skipped, couldn't check. */}
      <div
        style={{
          display: "flex",
          height: 6,
          borderRadius: 3,
          overflow: "hidden",
          background: "#eef1ec",
          margin: "6px 0 5px",
        }}
      >
        <span style={{ width: `${(data.yes / total) * 100}%`, background: GREEN }} />
        <span style={{ width: `${(misses / total) * 100}%`, background: "#b9c0b8" }} />
        <span style={{ width: `${(data.skipped / total) * 100}%`, background: "#dfe3dd" }} />
        <span style={{ width: `${(data.health / total) * 100}%`, background: RED }} />
      </div>

      <div style={{ fontSize: 11, color: "#56625a", whiteSpace: "nowrap" }}>
        <b style={{ color: GREEN }}>{data.yes}</b> {data.yesLabel.toLowerCase()} ·{" "}
        <b style={{ color: MISS_RED }}>{data.no}</b> {data.noLabel.toLowerCase()}
      </div>

      <Handle id="yes" type="source" position={Position.Right} style={{ ...hiddenHandle, top: "30%" }} isConnectable={false} />
      <Handle id="no" type="source" position={Position.Right} style={{ ...hiddenHandle, top: "70%" }} isConnectable={false} />
    </div>
  );
};

const ResultEnd = ({ data }: NodeProps<Node<ResultEndData>>) => (
  <div
    style={{
      width: END_BOX.width,
      height: END_BOX.height,
      boxSizing: "border-box",
      padding: "0 14px",
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      borderRadius: 22,
      fontSize: 12.5,
      fontWeight: 600,
      background: data.found ? "#e6f2e4" : "#f1f3f0",
      color: data.found ? "#1b5e20" : "#3f4741",
      border: `1.5px ${data.label === "Ends here" ? "dashed" : "solid"} ${data.found ? GREEN : "#8b958d"}`,
      opacity: data.count > 0 ? 1 : 0.55,
    }}
  >
    <Handle type="target" position={Position.Left} style={hiddenHandle} isConnectable={false} />
    <span>{data.label}</span>
    <b style={{ fontSize: 15, color: data.found ? undefined : MISS_RED }}>{data.count}</b>
  </div>
);

const ResultStart = ({ data }: NodeProps<Node<ResultStartData>>) => (
  <div
    style={{
      width: 110,
      height: 44,
      borderRadius: 22,
      background: "#1f2a1f",
      color: "#ffffff",
      fontSize: 11.5,
      lineHeight: "14px",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      textAlign: "center",
    }}
  >
    <span>
      <b style={{ fontSize: 14 }}>{data.count}</b>
      <br />
      contacts in
    </span>
    <Handle id="start" type="source" position={Position.Right} style={hiddenHandle} isConnectable={false} />
  </div>
);

const nodeTypes = { resultBox: ResultBox, resultEnd: ResultEnd, resultStart: ResultStart };

// ---------------------------------------------------------------- view

export interface FlowResultsViewProps {
  flow: EmailFlow;
  progress: EmailStageProgress[];
  stages: EmailStage[];
  /** Contacts in the run, for the Start bubble when the first box has not counted any yet. */
  contactCount: number;
  isAdmin?: boolean;
  canvasHeight?: number;
}

const View = ({ flow: savedFlow, progress, stages, contactCount, isAdmin, canvasHeight = 440 }: FlowResultsViewProps) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Always laid out fresh, left to right: the positions saved with the preset
  // are wherever someone dragged the boxes, and a results view reads best as
  // a clean row of columns.
  const flow = useMemo(() => tidyFlow(savedFlow), [savedFlow]);
  const byKey = useMemo(() => new Map(stages.map((stage) => [stage.key, stage])), [stages]);
  const numbers = useMemo(() => stageNumbers(flow), [flow]);
  const byNode = useMemo(() => new Map(progress.filter((row) => row.node).map((row) => [row.node!, row])), [progress]);

  const { nodes, edges } = useMemo(() => {
    const ids = new Set(flow.nodes.map((node) => node.id));
    const firstCount = byNode.get(flow.start)?.checked ?? 0;
    const startCount = Math.max(firstCount, contactCount);

    // Arrow counts, and how many contacts finished at each ending.
    const arrive = new Map<string, number>();
    const list: Edge[] = [];
    const extra: Node[] = [];

    const width = (count: number) => 2 + Math.round((10 * count) / Math.max(startCount, 1));

    const pushEdge = (
      id: string,
      source: string,
      sourceHandle: string,
      target: string,
      count: number,
      kind: "start" | "yes" | "no",
      label?: string
    ) => {
      const color = kind === "no" ? GREY : kind === "yes" ? GREEN : "#1f2a1f";
      const strokeWidth = width(count);


      list.push({
        id,
        source,
        sourceHandle,
        target,
        type: "smoothstep",
        selectable: false,
        focusable: false,
        label,
        labelStyle: { fontSize: 11.5, fontWeight: 600, fill: kind === "no" ? MISS_RED : "#1b5e20" },
        labelBgStyle: { fill: "#ffffff", stroke: "#dfe5dc" },
        labelBgPadding: [7, 3],
        labelBgBorderRadius: 9,
        style: {
          stroke: color,
          strokeWidth,
          strokeDasharray: kind === "no" ? "7 6" : undefined,
          opacity: count > 0 ? 0.9 : 0.3,
        },
        // Sized in pixels, not stroke widths, so a thick arrow keeps a
        // normal head.
        // The head is a quarter of the marker box, so 4x the pixels wanted;
        // never narrower than the line it ends.
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color,
          width: 4 * Math.max(13, strokeWidth * 2.2),
          height: 4 * Math.max(13, strokeWidth * 2.2),
          markerUnits: "userSpaceOnUse",
        },
      });
    };

    if (flow.start && ids.has(flow.start)) {
      pushEdge(`${START_ID}-start`, START_ID, "start", flow.start, startCount, "start");
    }

    for (const node of flow.nodes) {
      if (node.type !== "stage") continue;

      const row = byNode.get(node.id);
      const labels = exitLabels(byKey.get(node.stage ?? ""));
      const yes = row?.found ?? 0;
      const no = (row?.passedOn ?? 0) + (row?.healthErrors ?? 0) + (row?.skipped ?? 0);

      for (const exit of ["yes", "no"] as const) {
        const count = exit === "yes" ? yes : no;
        const label = `${exit === "yes" ? labels.yes : labels.no} ${count}`;
        let target = exit === "yes" ? node.onYes : node.onNo;

        // An exit with no arrow keeps the best address found so far. Shown
        // as its own small ending, only when somebody actually left that way.
        if (!target || !ids.has(target)) {
          if (count === 0) continue;

          target = `${node.id}__${exit}_end`;
          extra.push({
            id: target,
            type: "resultEnd",
            position: {
              x: node.x + STAGE_BOX.width + 90,
              y: node.y + (exit === "yes" ? -24 : STAGE_BOX.height - 8),
            },
            selectable: false,
            data: { found: true, count, label: "Ends here" } as ResultEndData,
          });
        }

        arrive.set(target, (arrive.get(target) ?? 0) + count);
        pushEdge(`${node.id}-${exit}`, node.id, exit, target, count, exit, label);
      }
    }

    const nodes: Node[] = [
      {
        id: START_ID,
        type: "resultStart",
        position: { x: flow.startX, y: flow.startY },
        selectable: false,
        data: { count: startCount } as ResultStartData,
      },
      ...flow.nodes.map((node): Node => {
        if (node.type === "stage") {
          const row = byNode.get(node.id);
          const stage = byKey.get(node.stage ?? "");
          const labels = exitLabels(stage);
          const checked = row?.checked ?? 0;

          return {
            id: node.id,
            type: "resultBox",
            position: { x: node.x, y: node.y },
            selected: node.id === selectedId,
            data: {
              number: numbers.get(node.id) ?? 0,
              label: stage?.label ?? node.stage ?? "Unknown stage",
              kind: stage?.kind ?? "finder",
              checked,
              yes: row?.found ?? 0,
              no: (row?.passedOn ?? 0) + (row?.healthErrors ?? 0) + (row?.skipped ?? 0),
              health: row?.healthErrors ?? 0,
              skipped: row?.skipped ?? 0,
              inProgress: row?.inProgress ?? 0,
              yesLabel: labels.yes,
              noLabel: labels.no,
              reached: checked > 0 || (row?.inProgress ?? 0) > 0,
            } as ResultBoxData,
          };
        }

        const found = node.type === "end_found";

        return {
          id: node.id,
          type: "resultEnd",
          position: { x: node.x, y: node.y },
          selectable: false,
          data: {
            found,
            count: arrive.get(node.id) ?? 0,
            label: found ? "Use this address" : "No email found",
          } as ResultEndData,
        };
      }),
      ...extra,
    ];

    return { nodes, edges: list };
  }, [flow, byKey, byNode, numbers, selectedId, contactCount]);

  // Keeps boxes visible when a click rebuilds the node list (see the hook).
  const { measuredNodes, recordSizes } = useMeasuredNodes(nodes);

  const selectedNode = flow.nodes.find((node) => node.id === selectedId && node.type === "stage");
  const selectedRow = selectedNode ? byNode.get(selectedNode.id) : undefined;
  const selectedStage = selectedNode ? byKey.get(selectedNode.stage ?? "") : undefined;
  const selectedLabels = exitLabels(selectedStage);

  const stat = (value: number, label: string, color = "#1f2a1f") => (
    <div key={label} style={{ fontSize: 12, color: "#56625a", minWidth: 0 }}>
      <b style={{ display: "block", fontSize: 18, color }}>{value}</b>
      {label}
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "4px 16px",
          fontSize: 11.5,
          color: "#56625a",
          alignItems: "center",
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 22, height: 4, background: GREEN, borderRadius: 2 }} />
          Found / Valid
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 22, borderTop: `3px dashed ${GREY}` }} />
          Not found / Not valid
        </span>
        <span>Thicker arrow = more contacts</span>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 10, height: 10, background: RED, borderRadius: 2 }} />
          Couldn't check (stage health)
        </span>
        <span style={{ marginLeft: "auto" }}>Click a box for its details</span>
      </div>

      <div
        style={{
          height: canvasHeight,
          border: "1px solid #e3e9e0",
          borderRadius: 12,
          background: "#fbfcfa",
          overflow: "hidden",
        }}
      >
        <ReactFlow
          nodes={measuredNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={recordSizes}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          zoomOnScroll={false}
          preventScrolling={false}
          fitView
          fitViewOptions={{ padding: 0.12 }}
          minZoom={0.3}
          maxZoom={1.5}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, node) =>
            setSelectedId((current) => (node.type === "resultBox" && current !== node.id ? node.id : null))
          }
          onPaneClick={() => setSelectedId(null)}
        >
          <Background gap={18} size={1} color="#e4e9e1" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      {selectedNode && (
        <div
          style={{
            border: "1px solid #1f2a1f",
            borderRadius: 12,
            background: "#ffffff",
            padding: "12px 16px",
            display: "flex",
            flexWrap: "wrap",
            gap: "12px 28px",
            alignItems: "flex-start",
          }}
        >
          <div style={{ minWidth: 200 }}>
            <div style={{ fontSize: 10.5, color: "#8a948a", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Box {numbers.get(selectedNode.id) ?? "?"}
            </div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>
              {selectedStage?.label ?? selectedNode.stage}
            </div>
            {selectedRow?.after && (
              <div style={{ fontSize: 11.5, color: "#56625a" }}>After {selectedRow.after}</div>
            )}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(92px, 1fr))",
              gap: 14,
              flex: "1 1 360px",
            }}
          >
            {stat(selectedRow?.checked ?? 0, "Reached this box")}
            {stat(selectedRow?.found ?? 0, selectedLabels.yes, GREEN)}
            {selectedStage?.kind === "verifier" ? (
              <>
                {stat(selectedRow?.risky ?? 0, "Risky / catch-all", MISS_RED)}
                {stat(selectedRow?.unknown ?? 0, "Unknown", MISS_RED)}
                {stat(selectedRow?.undeliverable ?? 0, "Invalid", MISS_RED)}
              </>
            ) : (
              stat(selectedRow?.passedOn ?? 0, selectedLabels.no, MISS_RED)
            )}
            {(selectedRow?.skipped ?? 0) > 0 && stat(selectedRow!.skipped!, "Skipped (nothing to look up)")}
            {(selectedRow?.healthErrors ?? 0) > 0 && stat(selectedRow!.healthErrors!, "Couldn't check", RED)}
            {(selectedRow?.inProgress ?? 0) > 0 && stat(selectedRow!.inProgress, "In progress", GREEN)}
          </div>

          {(selectedRow?.healthMessage || (isAdmin && selectedRow?.lastDetail)) && (
            <div style={{ flex: "1 1 100%", fontSize: 12, lineHeight: "17px", color: "#56625a" }}>
              {selectedRow?.healthMessage && (
                <div style={{ color: "#a3321f", fontWeight: 600 }}>{selectedRow.healthMessage}</div>
              )}
              {isAdmin && selectedRow?.lastDetail && (
                <div>
                  <b style={{ color: "#1f2a1f" }}>Last reply:</b> {selectedRow.lastDetail}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const FlowResultsView = (props: FlowResultsViewProps) => (
  <ReactFlowProvider>
    <View {...props} />
  </ReactFlowProvider>
);

export default FlowResultsView;
