/**
 * The email preset editor's flow view: stages as boxes, joined by arrows.
 *
 * Every stage box has two exits along its bottom edge. The green one, on the
 * left, is taken when the stage found an address (or, for verification, when
 * the address is valid); the dashed grey one, on the right, when it did not,
 * was skipped, or failed. Dragging from an exit to another box connects it;
 * the side panel's two dropdowns do the same from the keyboard.
 *
 * The flow itself is the single source of truth and lives in the parent: this
 * component turns it into React Flow nodes and edges on every render and turns
 * each change back into a new flow.
 */

import React, { useCallback, useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import type { EmailFlow, EmailFlowNode, EmailStage } from "../../../api/emailEnrichment";
import {
  END_BOX,
  START_ID,
  STAGE_BOX,
  checkFlow,
  exitLabels,
  isEnding,
  newNodeId,
  stageNumbers,
  tidyFlow,
} from "./emailFlow";

const GREEN = "#2e7d32";
const GREY = "#69736b";
const DRAG_TYPE = "application/x-pitchcraft-flow-box";

/** The stages that cost nothing to ask, for the small cost line on each box. */
const FREE_STAGES = new Set(["recently_found", "known_pattern"]);

// ---------------------------------------------------------------- boxes

type StageBoxData = {
  number: number;
  label: string;
  kind: "finder" | "verifier";
  cost: string;
  yes: string;
  no: string;
  isFirst: boolean;
};

type EndBoxData = { found: boolean };

const handleStyle = (color: string, dashed: boolean): React.CSSProperties => ({
  width: 12,
  height: 12,
  background: dashed ? "#ffffff" : color,
  border: `2px ${dashed ? "dashed" : "solid"} ${color}`,
});

const StageBox = ({ data, selected }: NodeProps<Node<StageBoxData>>) => (
  <div
    style={{
      width: STAGE_BOX.width,
      minHeight: STAGE_BOX.height,
      boxSizing: "border-box",
      padding: "8px 12px 14px",
      borderRadius: 12,
      background: "#ffffff",
      border: selected ? `2px solid ${GREEN}` : "1px solid #cfd9cb",
      boxShadow: selected
        ? "0 0 0 4px rgba(46,125,50,0.18)"
        : "0 1px 2px rgba(20,40,20,0.06)",
      fontFamily: "inherit",
      color: "#1f2a1f",
    }}
  >
    <Handle type="target" position={Position.Top} style={{ background: "#9aa59c", width: 10, height: 10 }} />

    <div
      style={{
        fontSize: 10.5,
        letterSpacing: "0.06em",
        fontWeight: 700,
        color: data.kind === "verifier" ? "#2e5e8a" : "#3d6b40",
      }}
    >
      {data.number} · {data.kind === "verifier" ? "CHECKS" : "FINDS"}
      {data.isFirst && (
        <span style={{ marginLeft: 6, color: "#ffffff", background: "#1f2a1f", borderRadius: 6, padding: "1px 6px" }}>
          FIRST
        </span>
      )}
    </div>
    <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: "19px" }}>{data.label}</div>
    <div style={{ fontSize: 11.5, color: "#56625a" }}>{data.cost}</div>

    {/* The exits' names, under the handles they belong to. */}
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: -20,
        display: "flex",
        justifyContent: "space-between",
        padding: "0 12px",
        fontSize: 10.5,
        fontWeight: 600,
        pointerEvents: "none",
      }}
    >
      <span style={{ color: "#1b5e20" }}>{data.yes}</span>
      <span style={{ color: "#4d564f" }}>{data.no}</span>
    </div>

    <Handle
      id="yes"
      type="source"
      position={Position.Bottom}
      style={{ ...handleStyle(GREEN, false), left: "25%" }}
      title={`${data.yes}: drag to the next box`}
    />
    <Handle
      id="no"
      type="source"
      position={Position.Bottom}
      style={{ ...handleStyle(GREY, true), left: "75%" }}
      title={`${data.no}: drag to the next box`}
    />
  </div>
);

const EndBox = ({ data, selected }: NodeProps<Node<EndBoxData>>) => (
  <div
    style={{
      width: END_BOX.width,
      height: END_BOX.height,
      boxSizing: "border-box",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 22,
      fontSize: 13,
      fontWeight: 600,
      background: data.found ? "#e6f2e4" : "#f1f3f0",
      color: data.found ? "#1b5e20" : "#3f4741",
      border: `1.5px solid ${data.found ? GREEN : "#8b958d"}`,
      boxShadow: selected ? "0 0 0 4px rgba(46,125,50,0.18)" : "none",
    }}
  >
    <Handle type="target" position={Position.Top} style={{ background: "#9aa59c", width: 10, height: 10 }} />
    {data.found ? "Use this address" : "No email found"}
  </div>
);

const StartBox = () => (
  <div
    style={{
      width: 100,
      height: 34,
      borderRadius: 17,
      background: "#1f2a1f",
      color: "#ffffff",
      fontSize: 13,
      fontWeight: 700,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
    }}
  >
    Start
    <Handle id="start" type="source" position={Position.Bottom} style={handleStyle("#1f2a1f", false)} />
  </div>
);

const nodeTypes = { stageBox: StageBox, endBox: EndBox, startBox: StartBox };

// ---------------------------------------------------------------- editor

interface EmailFlowEditorProps {
  flow: EmailFlow;
  stages: EmailStage[];
  onChange: (flow: EmailFlow) => void;
  disabled?: boolean;
}

const Editor = ({ flow, stages, onChange, disabled }: EmailFlowEditorProps) => {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const byKey = useMemo(() => new Map(stages.map((stage) => [stage.key, stage])), [stages]);
  const numbers = useMemo(() => stageNumbers(flow), [flow]);
  const check = useMemo(() => checkFlow(flow, stages), [flow, stages]);

  const boxName = useCallback(
    (node: EmailFlowNode) =>
      node.type === "end_found"
        ? "Use this address"
        : node.type === "end_none"
          ? "No email found"
          : `${numbers.get(node.id) ?? "?"} · ${byKey.get(node.stage ?? "")?.label ?? node.stage}`,
    [byKey, numbers]
  );

  // ---- flow -> React Flow

  const nodes: Node[] = useMemo(
    () => [
      {
        id: START_ID,
        type: "startBox",
        position: { x: flow.startX, y: flow.startY },
        data: {},
        deletable: false,
        selectable: false,
      },
      ...flow.nodes.map((node): Node => {
        if (node.type === "stage") {
          const stage = byKey.get(node.stage ?? "");
          const labels = exitLabels(stage);

          return {
            id: node.id,
            type: "stageBox",
            position: { x: node.x, y: node.y },
            selected: node.id === selectedId,
            data: {
              number: numbers.get(node.id) ?? 0,
              label: stage?.label ?? node.stage ?? "Unknown stage",
              kind: stage?.kind ?? "finder",
              cost: FREE_STAGES.has(node.stage ?? "")
                ? "Free"
                : stage?.kind === "verifier"
                  ? "Checks the address it is given"
                  : "Paid source",
              yes: labels.yes,
              no: labels.no,
              isFirst: flow.start === node.id,
            } as StageBoxData,
          };
        }

        return {
          id: node.id,
          type: "endBox",
          position: { x: node.x, y: node.y },
          selected: node.id === selectedId,
          data: { found: node.type === "end_found" } as EndBoxData,
        };
      }),
    ],
    [flow, byKey, numbers, selectedId]
  );

  const edges: Edge[] = useMemo(() => {
    const list: Edge[] = [];

    if (flow.start && flow.nodes.some((node) => node.id === flow.start)) {
      list.push({
        id: `${START_ID}-start`,
        source: START_ID,
        sourceHandle: "start",
        target: flow.start,
        type: "smoothstep",
        deletable: true,
        selected: selectedEdgeId === `${START_ID}-start`,
        style: { stroke: "#1f2a1f", strokeWidth: 2 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#1f2a1f" },
      });
    }

    for (const node of flow.nodes) {
      if (node.type !== "stage") continue;

      const labels = exitLabels(byKey.get(node.stage ?? ""));

      for (const exit of ["yes", "no"] as const) {
        const target = exit === "yes" ? node.onYes : node.onNo;
        if (!target || !flow.nodes.some((other) => other.id === target)) continue;

        const color = exit === "yes" ? GREEN : GREY;
        const id = `${node.id}-${exit}`;

        list.push({
          id,
          source: node.id,
          sourceHandle: exit,
          target,
          type: "smoothstep",
          selected: selectedEdgeId === id,
          label: exit === "yes" ? labels.yes : labels.no,
          labelStyle: { fontSize: 11.5, fontWeight: 600, fill: exit === "yes" ? "#1b5e20" : "#4d564f" },
          labelBgStyle: { fill: exit === "yes" ? "#e6f2e4" : "#eef0ed" },
          labelBgPadding: [6, 3],
          labelBgBorderRadius: 8,
          style: {
            stroke: color,
            strokeWidth: 2,
            strokeDasharray: exit === "yes" ? undefined : "6 5",
          },
          markerEnd: { type: MarkerType.ArrowClosed, color },
        });
      }
    }

    return list;
  }, [flow, byKey, selectedEdgeId]);

  // ---- React Flow -> flow

  const removeNodes = useCallback(
    (ids: Set<string>, base: EmailFlow): EmailFlow => {
      const nodesLeft = base.nodes
        .filter((node) => !ids.has(node.id))
        .map((node) => ({
          ...node,
          onYes: node.onYes && ids.has(node.onYes) ? null : node.onYes,
          onNo: node.onNo && ids.has(node.onNo) ? null : node.onNo,
        }));

      return { ...base, nodes: nodesLeft, start: ids.has(base.start) ? "" : base.start };
    },
    []
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      let next = flow;
      let changed = false;
      const removed = new Set<string>();

      for (const change of changes) {
        if (change.type === "position" && change.position) {
          changed = true;

          if (change.id === START_ID) {
            next = { ...next, startX: change.position.x, startY: change.position.y };
          } else {
            const { x, y } = change.position;
            next = {
              ...next,
              nodes: next.nodes.map((node) => (node.id === change.id ? { ...node, x, y } : node)),
            };
          }
        } else if (change.type === "select") {
          if (change.selected) {
            setSelectedId(change.id);
            setSelectedEdgeId(null);
          } else if (change.id === selectedId) {
            setSelectedId(null);
          }
        } else if (change.type === "remove" && change.id !== START_ID) {
          removed.add(change.id);
        }
      }

      if (removed.size > 0) {
        next = removeNodes(removed, next);
        changed = true;
        if (selectedId && removed.has(selectedId)) setSelectedId(null);
      }

      if (changed && !disabled) onChange(next);
    },
    [flow, onChange, removeNodes, selectedId, disabled]
  );

  const setExit = useCallback(
    (base: EmailFlow, sourceId: string, exit: "yes" | "no" | "start", target: string | null): EmailFlow => {
      if (exit === "start") return { ...base, start: target ?? "" };

      return {
        ...base,
        nodes: base.nodes.map((node) =>
          node.id === sourceId
            ? { ...node, [exit === "yes" ? "onYes" : "onNo"]: target }
            : node
        ),
      };
    },
    []
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      let next = flow;
      let changed = false;

      for (const change of changes) {
        if (change.type === "select") {
          if (change.selected) {
            setSelectedEdgeId(change.id);
            setSelectedId(null);
          } else if (change.id === selectedEdgeId) {
            setSelectedEdgeId(null);
          }
        } else if (change.type === "remove") {
          const [source, exit] = splitEdgeId(change.id);
          next = setExit(next, source, exit, null);
          changed = true;
        }
      }

      if (changed && !disabled) onChange(next);
    },
    [flow, onChange, selectedEdgeId, setExit, disabled]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (disabled || !connection.source || !connection.target) return;
      if (connection.target === START_ID || connection.source === connection.target) return;

      const exit = (connection.sourceHandle ?? "yes") as "yes" | "no" | "start";

      // One arrow per exit: connecting an exit that already leads somewhere
      // moves the arrow rather than adding a second one.
      onChange(setExit(flow, connection.source, exit, connection.target));
    },
    [flow, onChange, setExit, disabled]
  );

  // ---- adding boxes

  const addBox = useCallback(
    (kind: string, position?: { x: number; y: number }) => {
      if (disabled) return;

      const ending = kind === "end_found" || kind === "end_none";
      const id = newNodeId(ending ? "e" : "n", flow);

      // Without a drop position, put it below everything already drawn.
      const lowest = flow.nodes.reduce((max, node) => Math.max(max, node.y), flow.startY);
      const at = position ?? { x: flow.startX - STAGE_BOX.width / 2 + 50, y: lowest + 150 };

      const node: EmailFlowNode = ending
        ? { id, type: kind as "end_found" | "end_none", x: at.x, y: at.y }
        : { id, type: "stage", stage: kind, onYes: null, onNo: null, x: at.x, y: at.y };

      onChange({
        ...flow,
        nodes: [...flow.nodes, node],
        // The first stage dropped onto an empty flow is where it starts.
        start: !ending && !flow.nodes.some((n) => n.id === flow.start) ? id : flow.start,
      });

      setSelectedId(id);
      setSelectedEdgeId(null);
    },
    [flow, onChange, disabled]
  );

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const kind = event.dataTransfer.getData(DRAG_TYPE);
      if (!kind) return;

      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      addBox(kind, { x: position.x - STAGE_BOX.width / 2, y: position.y - 20 });
    },
    [addBox, screenToFlowPosition]
  );

  const selected = flow.nodes.find((node) => node.id === selectedId) ?? null;
  const selectedStage = selected?.type === "stage" ? byKey.get(selected.stage ?? "") : undefined;

  const targetOptions = (sourceId: string) =>
    flow.nodes
      .filter((node) => node.id !== sourceId)
      .sort((a, b) => {
        // Stages first, by number, then the endings.
        if (isEnding(a) !== isEnding(b)) return isEnding(a) ? 1 : -1;
        return (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0);
      });

  /** Points an exit at a new ending, creating the ending under the stage. */
  const exitToNewEnding = (source: EmailFlowNode, exit: "yes" | "no", type: "end_found" | "end_none") => {
    const id = newNodeId("e", flow);
    const offset = exit === "yes" ? -120 : 140;
    const ending: EmailFlowNode = { id, type, x: source.x + offset, y: source.y + 150 };

    onChange(setExit({ ...flow, nodes: [...flow.nodes, ending] }, source.id, exit, id));
  };

  const removeSelected = () => {
    if (!selected) return;
    onChange(removeNodes(new Set([selected.id]), flow));
    setSelectedId(null);
  };

  const exitSelect = (exit: "yes" | "no") => {
    if (!selected) return null;

    const labels = exitLabels(selectedStage);
    const value = (exit === "yes" ? selected.onYes : selected.onNo) ?? "";
    const id = `flow-exit-${exit}`;

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label
          htmlFor={id}
          style={{ fontSize: 12.5, fontWeight: 600, color: exit === "yes" ? "#1b5e20" : "#3f4741" }}
        >
          If {labels[exit].toLowerCase()}, go to
        </label>
        <select
          id={id}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const v = event.target.value;
            if (v === "__new_found") exitToNewEnding(selected, exit, "end_found");
            else if (v === "__new_none") exitToNewEnding(selected, exit, "end_none");
            else onChange(setExit(flow, selected.id, exit, v || null));
          }}
          style={{
            height: 38,
            padding: "0 10px",
            borderRadius: 9,
            border: exit === "yes" ? `1.5px solid ${GREEN}` : `1.5px dashed ${GREY}`,
            fontFamily: "inherit",
            fontSize: 13,
            background: "#ffffff",
            color: "#1f2a1f",
          }}
        >
          <option value="">Not connected (ends with the best address so far)</option>
          {targetOptions(selected.id).map((node) => (
            <option key={node.id} value={node.id}>
              {boxName(node)}
            </option>
          ))}
          <option value="__new_found">+ New “Use this address” ending</option>
          <option value="__new_none">+ New “No email found” ending</option>
        </select>
      </div>
    );
  };

  const paletteButton = (kind: string, label: string, sub: string, ending?: "found" | "none") => (
    <button
      key={kind}
      type="button"
      draggable={!disabled}
      disabled={disabled}
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, kind);
        event.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => addBox(kind)}
      title="Drag onto the canvas, or click to add it below the flow"
      style={{
        textAlign: ending ? "center" : "left",
        padding: "8px 10px",
        borderRadius: ending ? 20 : 10,
        border: ending
          ? `1.5px solid ${ending === "found" ? GREEN : "#8b958d"}`
          : "1px solid #d8e2d4",
        background: ending ? (ending === "found" ? "#e6f2e4" : "#f1f3f0") : "#ffffff",
        color: ending === "found" ? "#1b5e20" : "#1f2a1f",
        cursor: disabled ? "default" : "grab",
        fontFamily: "inherit",
        display: "flex",
        flexDirection: "column",
        gap: 2,
      }}
    >
      <span style={{ fontSize: 12.5, fontWeight: 600 }}>{label}</span>
      {sub && <span style={{ fontSize: 11, color: "#56625a" }}>{sub}</span>}
    </button>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", fontSize: 12, color: "#4c5a4f" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <svg aria-hidden="true" width="26" height="6"><path d="M1 3 L25 3" stroke={GREEN} strokeWidth="2" /></svg>
          Found / valid
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <svg aria-hidden="true" width="26" height="6"><path d="M1 3 L25 3" stroke={GREY} strokeWidth="2" strokeDasharray="6 5" /></svg>
          Not found / not valid
        </span>
        <span style={{ flexGrow: 1 }} />
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            onChange(tidyFlow(flow));
            window.setTimeout(() => fitView({ padding: 0.15, duration: 250 }), 50);
          }}
          style={toolButton}
        >
          Tidy layout
        </button>
        <button type="button" onClick={() => fitView({ padding: 0.15, duration: 250 })} style={toolButton}>
          Fit to screen
        </button>
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "stretch" }}>
        <div style={{ flex: "0 0 180px", display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: "#26392b" }}>Stages</span>
          <span style={{ fontSize: 11, lineHeight: 1.45, color: "#56625a" }}>
            Drag onto the canvas, then drag from a box’s exits to the next box. A stage can be
            used more than once.
          </span>
          {stages.map((stage) => {
            const labels = exitLabels(stage);
            return paletteButton(stage.key, stage.label, `${labels.yes} · ${labels.no}`);
          })}
          <span style={{ fontSize: 12.5, fontWeight: 600, color: "#26392b", marginTop: 6 }}>Endings</span>
          {paletteButton("end_found", "Use this address", "", "found")}
          {paletteButton("end_none", "No email found", "", "none")}
        </div>

        <div
          style={{
            flex: "1 1 420px",
            minWidth: 0,
            height: 560,
            position: "relative",
            border: "1px solid #dfe6dc",
            borderRadius: 14,
            overflow: "hidden",
            background: "#fbfcfa",
          }}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
          }}
          onDrop={onDrop}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onPaneClick={() => {
              setSelectedId(null);
              setSelectedEdgeId(null);
            }}
            nodesDraggable={!disabled}
            nodesConnectable={!disabled}
            elementsSelectable
            deleteKeyCode={disabled ? null : ["Backspace", "Delete"]}
            fitView
            fitViewOptions={{ padding: 0.15 }}
            minZoom={0.3}
            maxZoom={1.6}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} size={1} color="#d5ddd2" />
            <Controls showInteractive={false} />
          </ReactFlow>

          {selected ? (
            <div
              style={{
                position: "absolute",
                top: 10,
                right: 10,
                zIndex: 5,
                width: 270,
                maxHeight: 536,
                overflowY: "auto",
                boxSizing: "border-box",
                padding: 14,
                borderRadius: 12,
                background: "#ffffff",
                border: "1px solid #cfd9cb",
                boxShadow: "0 6px 20px rgba(20,40,20,0.14)",
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSelectedId(null)}
                style={{
                  position: "absolute",
                  top: 6,
                  right: 6,
                  width: 28,
                  height: 28,
                  border: "none",
                  background: "transparent",
                  fontSize: 18,
                  lineHeight: 1,
                  color: "#56625a",
                  cursor: "pointer",
                }}
              >
                ×
              </button>
              {selected && selected.type === "stage" ? (
                <>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontSize: 10.5, letterSpacing: "0.06em", fontWeight: 700, color: "#3d6b40" }}>
                      {numbers.get(selected.id)} · {selectedStage?.kind === "verifier" ? "CHECKS" : "FINDS"}
                    </span>
                    <span style={{ fontSize: 14.5, fontWeight: 600 }}>{selectedStage?.label ?? selected.stage}</span>
                    <span style={{ fontSize: 12, lineHeight: 1.5, color: "#4c5a4f" }}>{selectedStage?.description}</span>
                  </div>
                  {exitSelect("yes")}
                  {exitSelect("no")}
                  <span style={{ fontSize: 11.5, lineHeight: 1.45, color: "#56625a" }}>
                    A stage that is skipped or fails (for example, no LinkedIn URL) takes the “
                    {exitLabels(selectedStage).no}” exit.
                  </span>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {flow.start !== selected.id && (
                      <button type="button" disabled={disabled} onClick={() => onChange({ ...flow, start: selected.id })} style={toolButton}>
                        Run this first
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={removeSelected}
                      style={{ ...toolButton, color: "#b3261e", borderColor: "#eccfcc" }}
                    >
                      Remove stage
                    </button>
                  </div>
                </>
              ) : selected ? (
                <>
                  <span style={{ fontSize: 14.5, fontWeight: 600 }}>{boxName(selected)}</span>
                  <span style={{ fontSize: 12, lineHeight: 1.5, color: "#4c5a4f" }}>
                    {selected.type === "end_found"
                      ? "The search stops here and uses the best address it has found. One credit is used."
                      : "The search stops here without an address, even if a stage found one on the way. No credit is used."}
                  </span>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={removeSelected}
                    style={{ ...toolButton, alignSelf: "flex-start", color: "#b3261e", borderColor: "#eccfcc" }}
                  >
                    Remove ending
                  </button>
                </>
              ) : (
                <span style={{ fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
                  Select a box to choose where each of its exits goes. Select an arrow and press
                  Delete to remove it.
                </span>
              )}
            </div>
          ) : (
            <div
              style={{
                position: "absolute",
                top: 10,
                left: 12,
                zIndex: 5,
                padding: "6px 10px",
                borderRadius: 8,
                background: "rgba(255,255,255,0.92)",
                border: "1px solid #e3e9e0",
                fontSize: 12,
                color: "#4c5a4f",
                pointerEvents: "none",
              }}
            >
              Click a box to choose where its Found and Not found exits go.
            </div>
          )}
        </div>
      </div>

      <div
        style={{
          marginTop: 4,
          padding: 12,
          borderRadius: 10,
          background: check.errors.length > 0 ? "#fdf3f2" : "#f3f8f1",
          border: `1px solid ${check.errors.length > 0 ? "#f3c9c4" : "#d8e6d4"}`,
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <span style={{ fontSize: 12.5, fontWeight: 600, color: "#26392b" }}>Flow check</span>
        {check.errors.map((text) => (
          <span key={text} style={{ fontSize: 12, lineHeight: 1.45, color: "#b42318" }}>
            ✕ {text}
          </span>
        ))}
        {check.warnings.map((text) => (
          <span key={text} style={{ fontSize: 12, lineHeight: 1.45, color: "#7a5a16" }}>
            ! {text}
          </span>
        ))}
        {check.errors.length === 0 && check.warnings.length === 0 && (
          <span style={{ fontSize: 12, color: "#2b4a2e" }}>✓ Every exit leads somewhere and nothing loops.</span>
        )}
      </div>
    </div>
  );
};

const toolButton: React.CSSProperties = {
  height: 32,
  padding: "0 12px",
  border: "1px solid #cfd9cb",
  borderRadius: 9,
  background: "#ffffff",
  fontFamily: "inherit",
  fontSize: 12.5,
  color: "#1f2a1f",
  cursor: "pointer",
};

/** "n123-yes" -> ["n123", "yes"]; the Start arrow is "__start-start". */
const splitEdgeId = (id: string): [string, "yes" | "no" | "start"] => {
  const cut = id.lastIndexOf("-");
  return [id.slice(0, cut), id.slice(cut + 1) as "yes" | "no" | "start"];
};

const EmailFlowEditor = (props: EmailFlowEditorProps) => (
  <ReactFlowProvider>
    <Editor {...props} />
  </ReactFlowProvider>
);

export default EmailFlowEditor;
