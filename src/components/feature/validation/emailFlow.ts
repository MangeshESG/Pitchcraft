/**
 * Helpers for email presets drawn as a branching flow: building one from a
 * plain stage list, checking one before it is saved, numbering its boxes and
 * laying it out tidily.
 *
 * The server checks the same rules again when the preset is saved and when a
 * run starts (EmailEnrichmentFlows.Validate); these exist so the editor can
 * say what is wrong while the person is still drawing.
 */

import type {
  EmailFlow,
  EmailFlowNode,
  EmailStage,
} from "../../../api/emailEnrichment";

export const START_ID = "__start";

/** The width and height the editor draws a box at, for the layout below. */
export const STAGE_BOX = { width: 210, height: 78 };
export const END_BOX = { width: 170, height: 44 };

let idCounter = 0;

/** A short id that is unique within a flow. */
export const newNodeId = (prefix: string, flow?: EmailFlow | null) => {
  const taken = new Set((flow?.nodes ?? []).map((node) => node.id));
  let id = "";

  do {
    idCounter += 1;
    id = `${prefix}${Date.now().toString(36).slice(-4)}${idCounter}`;
  } while (taken.has(id));

  return id;
};

export const isEnding = (node: EmailFlowNode | undefined | null) =>
  node?.type === "end_found" || node?.type === "end_none";

/** What the two exits of a stage are called: verification judges, finders find. */
export const exitLabels = (stage: EmailStage | undefined) =>
  stage?.kind === "verifier"
    ? { yes: "Valid", no: "Not valid" }
    : { yes: "Found", no: "Not found" };

/**
 * A flow that runs a plain stage list the way the list runs it today, near
 * enough to be the starting point when someone switches a list preset to the
 * flow view:
 *
 * - a finder that finds an address goes to the next verification stage after
 *   it, or straight to "Use this address" when there is none;
 * - a finder that finds nothing goes on to the next stage;
 * - verification that passes the address uses it; one that fails it goes on
 *   to the next finder, or uses the address anyway when there is none left
 *   (which is what the list does: it returns the address with its verdict);
 * - the last stage finding nothing ends with "No email found".
 */
export const flowFromStages = (keys: string[], stages: EmailStage[]): EmailFlow => {
  const byKey = new Map(stages.map((stage) => [stage.key, stage]));
  const list = keys.filter((key) => byKey.has(key));

  const ids = list.map((_, index) => `s${index + 1}`);
  const found = "end_found";
  const none = "end_none";

  const nextIndex = (from: number, predicate: (stage: EmailStage) => boolean) => {
    for (let i = from + 1; i < list.length; i++) {
      if (predicate(byKey.get(list[i])!)) return i;
    }
    return -1;
  };

  const nodes: EmailFlowNode[] = list.map((key, index) => {
    const stage = byKey.get(key)!;
    const nextAny = index + 1 < list.length ? ids[index + 1] : null;

    if (stage.kind === "verifier") {
      const nextFinder = nextIndex(index, (s) => s.kind === "finder");
      return {
        id: ids[index],
        type: "stage",
        stage: key,
        onYes: found,
        onNo: nextFinder >= 0 ? ids[nextFinder] : found,
        x: 0,
        y: 0,
      };
    }

    const nextVerifier = nextIndex(index, (s) => s.kind === "verifier");
    return {
      id: ids[index],
      type: "stage",
      stage: key,
      onYes: nextVerifier >= 0 ? ids[nextVerifier] : found,
      onNo: nextAny ?? none,
      x: 0,
      y: 0,
    };
  });

  // Only the endings something actually leads to.
  const used = new Set(nodes.flatMap((node) => [node.onYes, node.onNo]));
  if (used.has(found)) nodes.push({ id: found, type: "end_found", x: 0, y: 0 });
  if (used.has(none)) nodes.push({ id: none, type: "end_none", x: 0, y: 0 });

  return tidyFlow({
    version: 1,
    start: ids[0] ?? "",
    nodes,
    startX: 0,
    startY: 0,
  });
};

/** Boxes reachable from the start, in the order a reader meets them going down. */
export const reachableOrder = (flow: EmailFlow): string[] => {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const order: string[] = [];
  const seen = new Set<string>();
  const queue = flow.start ? [flow.start] : [];

  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id) || !byId.has(id)) continue;

    seen.add(id);
    order.push(id);

    const node = byId.get(id)!;
    if (node.onYes) queue.push(node.onYes);
    if (node.onNo) queue.push(node.onNo);
  }

  return order;
};

/** The number shown on each stage box: its place going down the flow. */
export const stageNumbers = (flow: EmailFlow): Map<string, number> => {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const numbers = new Map<string, number>();

  for (const id of reachableOrder(flow)) {
    if (byId.get(id)?.type === "stage") numbers.set(id, numbers.size + 1);
  }

  // Boxes nobody reaches yet still need a number to be named by.
  for (const node of flow.nodes) {
    if (node.type === "stage" && !numbers.has(node.id)) numbers.set(node.id, numbers.size + 1);
  }

  return numbers;
};

/** The stages a flow can reach, each once: what the preset lists as its stages. */
export const flowStageKeys = (flow: EmailFlow): string[] => {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const keys: string[] = [];

  for (const id of reachableOrder(flow)) {
    const node = byId.get(id);
    if (node?.type === "stage" && node.stage && !keys.includes(node.stage)) keys.push(node.stage);
  }

  return keys;
};

const hasLoop = (flow: EmailFlow) => {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const state = new Map<string, number>();

  const visit = (id: string): boolean => {
    const s = state.get(id) ?? 0;
    if (s === 1) return true;
    if (s === 2) return false;

    state.set(id, 1);
    const node = byId.get(id);

    for (const next of [node?.onYes, node?.onNo]) {
      if (next && byId.has(next) && visit(next)) return true;
    }

    state.set(id, 2);
    return false;
  };

  return flow.nodes.some((node) => visit(node.id));
};

export interface FlowCheck {
  /** Must be fixed before saving. */
  errors: string[];
  /** Allowed, but worth knowing. */
  warnings: string[];
  /** True when every exit of every reachable stage leads somewhere. */
  complete: boolean;
}

/** What is wrong with a flow, in words the person can act on. */
export const checkFlow = (flow: EmailFlow | null, stages: EmailStage[]): FlowCheck => {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!flow || flow.nodes.filter((node) => node.type === "stage").length === 0) {
    return { errors: ["Add at least one stage."], warnings, complete: false };
  }

  const byKey = new Map(stages.map((stage) => [stage.key, stage]));
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const numbers = stageNumbers(flow);
  const name = (node: EmailFlowNode) =>
    `${numbers.get(node.id) ?? "?"} · ${byKey.get(node.stage ?? "")?.label ?? node.stage}`;

  const start = byId.get(flow.start);
  if (!start || start.type !== "stage") errors.push("Connect Start to the first stage.");

  if (hasLoop(flow)) errors.push("The flow loops back on itself. Every path has to end.");

  const reachable = new Set(reachableOrder(flow));
  let complete = true;

  for (const node of flow.nodes) {
    if (node.type !== "stage") continue;

    if (!reachable.has(node.id)) {
      warnings.push(`${name(node)} is not connected to the flow, so it will never run.`);
      continue;
    }

    const labels = exitLabels(byKey.get(node.stage ?? ""));
    const open = [
      !node.onYes ? `“${labels.yes}”` : null,
      !node.onNo ? `“${labels.no}”` : null,
    ].filter(Boolean);

    if (open.length > 0) {
      complete = false;
      warnings.push(
        `${name(node)}: ${open.join(" and ")} ${open.length > 1 ? "lead" : "leads"} nowhere, ` +
          "so the search ends there with the best address so far."
      );
    }
  }

  for (const node of flow.nodes) {
    if (isEnding(node) && !reachable.has(node.id)) {
      warnings.push(
        `A “${node.type === "end_found" ? "Use this address" : "No email found"}” ending is not connected.`
      );
    }
  }

  return { errors, warnings, complete };
};

/**
 * Lays the flow out top to bottom: each box one row below the deepest box
 * that leads into it, the rows centred, "found" exits drawn to the left of
 * "not found" ones. Boxes nobody reaches go on a row of their own at the end.
 */
export const tidyFlow = (flow: EmailFlow): EmailFlow => {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const depth = new Map<string, number>();

  // Longest path from the start, so a box several branches lead into sits
  // below all of them. The flow has no loops (checked elsewhere); the guard
  // below stops a bad one from spinning.
  const order = reachableOrder(flow);
  if (flow.start) depth.set(flow.start, 0);

  for (let pass = 0; pass < flow.nodes.length + 1; pass++) {
    let changed = false;

    for (const id of order) {
      const node = byId.get(id)!;
      const d = depth.get(id) ?? 0;

      for (const next of [node.onYes, node.onNo]) {
        if (next && byId.has(next) && (depth.get(next) ?? -1) < d + 1) {
          depth.set(next, d + 1);
          changed = true;
        }
      }
    }

    if (!changed) break;
  }

  const rows = new Map<number, string[]>();
  for (const id of order) {
    const d = depth.get(id) ?? 0;
    rows.set(d, [...(rows.get(d) ?? []), id]);
  }

  const lastRow = rows.size;
  const stray = flow.nodes.filter((node) => !depth.has(node.id)).map((node) => node.id);
  if (stray.length > 0) rows.set(lastRow, stray);

  // Left to right: each column is one step further from Start. Within a
  // column a box sits level with the boxes that lead into it, a little above
  // a parent whose "found" exit it is and a little below one whose "not
  // found" exit it is; then the column is spread so no two boxes overlap.
  const columnGap = 300;
  const rowGap = 130;
  const left = 160;
  const centreY = new Map<string, number>();

  const parents = new Map<string, { id: string; exit: "yes" | "no" }[]>();
  for (const node of flow.nodes) {
    if (node.onYes) parents.set(node.onYes, [...(parents.get(node.onYes) ?? []), { id: node.id, exit: "yes" }]);
    if (node.onNo) parents.set(node.onNo, [...(parents.get(node.onNo) ?? []), { id: node.id, exit: "no" }]);
  }

  const columnKeys = Array.from(rows.keys()).sort((a, b) => a - b);

  for (const column of columnKeys) {
    const ids = rows.get(column)!;

    const wanted = ids.map((id, index) => {
      const from = (parents.get(id) ?? []).filter((p) => centreY.has(p.id));
      const y = from.length
        ? from.reduce((sum, p) => sum + centreY.get(p.id)! + (p.exit === "yes" ? -0.5 : 0.5) * rowGap, 0) / from.length
        : (index - (ids.length - 1) / 2) * rowGap;
      return { id, y };
    });

    wanted.sort((a, b) => a.y - b.y);

    const placed = wanted.map((w) => w.y);
    for (let i = 1; i < placed.length; i++) placed[i] = Math.max(placed[i], placed[i - 1] + rowGap);

    const shift =
      wanted.reduce((sum, w) => sum + w.y, 0) / wanted.length -
      placed.reduce((sum, y) => sum + y, 0) / placed.length;

    wanted.forEach((w, i) => centreY.set(w.id, placed[i] + shift));
  }

  const startCentre = centreY.get(flow.start) ?? 0;
  const position = new Map<string, { x: number; y: number }>();

  rows.forEach((ids, column) => {
    for (const id of ids) {
      const node = byId.get(id)!;
      const box = node.type === "stage" ? STAGE_BOX : END_BOX;

      position.set(id, {
        x: left + column * columnGap + (node.type === "stage" ? 0 : (STAGE_BOX.width - END_BOX.width) / 2),
        y: Math.round(centreY.get(id)! - startCentre - box.height / 2),
      });
    }
  });

  return {
    ...flow,
    startX: 0,
    startY: -17,
    nodes: flow.nodes.map((node) => ({ ...node, ...(position.get(node.id) ?? { x: node.x, y: node.y }) })),
  };
};

/**
 * The "check every find" flow: each source in turn, with every address it
 * finds verified before it is used. An address verification turns down sends
 * the search on to the next source, and so does a source that finds nothing.
 * When the last source has nothing (or its address fails too), the search
 * ends with "No email found".
 *
 *   Source 1 ─found→ Verify ─valid→ Use this address
 *      │not found        │not valid
 *      ▼                 ▼
 *   Source 2 ─found→ Verify ─valid→ Use this address
 *      ...
 */
export const flowVerifyEachFind = (
  finderKeys: string[],
  stages: EmailStage[]
): EmailFlow => {
  const verifier = stages.find((stage) => stage.kind === "verifier")?.key;
  const finders = finderKeys.filter((key) =>
    stages.some((stage) => stage.key === key && stage.kind === "finder")
  );

  const nodes: EmailFlowNode[] = [];
  const findId = (i: number) => `f${i + 1}`;
  const verifyId = (i: number) => `v${i + 1}`;
  const useId = (i: number) => `u${i + 1}`;
  const noneId = "none";

  finders.forEach((key, i) => {
    const next = i + 1 < finders.length ? findId(i + 1) : noneId;

    nodes.push({
      id: findId(i),
      type: "stage",
      stage: key,
      onYes: verifier ? verifyId(i) : useId(i),
      onNo: next,
      x: 0,
      y: 0,
    });

    if (verifier) {
      nodes.push({
        id: verifyId(i),
        type: "stage",
        stage: verifier,
        onYes: useId(i),
        onNo: next,
        x: 0,
        y: 0,
      });
    }

    nodes.push({ id: useId(i), type: "end_found", x: 0, y: 0 });
  });

  if (finders.length > 0) nodes.push({ id: noneId, type: "end_none", x: 0, y: 0 });

  // A zigzag rather than the general tidy layout, left to right: sources
  // along the bottom row, each one's verification up and to the right, and
  // its "Use this address" above that, so no arrow crosses a box.
  const step = verifier ? 560 : 300;
  const placed = nodes.map((node) => {
    const i = Number(node.id.slice(1)) - 1;
    const colLeft = 160 + i * step;

    if (node.id === noneId) return { ...node, x: 160 + finders.length * step + 20, y: 220 + 17 };
    if (node.id.startsWith("f")) return { ...node, x: colLeft, y: 220 };
    if (node.id.startsWith("v")) return { ...node, x: colLeft + 280, y: 70 };
    return { ...node, x: colLeft + (verifier ? 300 : 20), y: verifier ? -60 : 90 };
  });

  return {
    version: 1,
    start: finders.length ? findId(0) : "",
    nodes: placed,
    startX: 0,
    startY: 220 + STAGE_BOX.height / 2 - 17,
  };
};

/** The finders a flow runs, in the order its boxes are numbered. */
export const flowFinderOrder = (flow: EmailFlow, stages: EmailStage[]): string[] => {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const finderKeys = new Set(stages.filter((s) => s.kind === "finder").map((s) => s.key));
  const keys: string[] = [];

  for (const id of reachableOrder(flow)) {
    const key = byId.get(id)?.stage;
    if (key && finderKeys.has(key) && !keys.includes(key)) keys.push(key);
  }

  return keys;
};

/**
 * Brings a flow in line with the List view's ticked stages: a stage that was
 * unticked is taken out (every arrow that led to it now skips past it, to
 * where its "not found" exit went), and a stage newly ticked is added as a
 * box to the right, not yet connected, for you to wire in.
 */
export const syncFlowWithStages = (flow: EmailFlow, keys: string[]): EmailFlow => {
  const keep = new Set(keys);
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const removed = new Set(
    flow.nodes.filter((n) => n.type === "stage" && !keep.has(n.stage ?? "")).map((n) => n.id)
  );

  // Where an arrow into a removed box should go instead.
  const skip = (id: string | null | undefined): string | null => {
    const seen = new Set<string>();
    let current = id ?? null;

    while (current && removed.has(current) && !seen.has(current)) {
      seen.add(current);
      current = byId.get(current)?.onNo ?? null;
    }

    return current && removed.has(current) ? null : current;
  };

  let nodes = flow.nodes
    .filter((node) => !removed.has(node.id))
    .map((node) => ({ ...node, onYes: skip(node.onYes), onNo: skip(node.onNo) }));

  // Boxes that only hung off a removed stage (its own verification, its
  // ending) go with it: they were part of the flow before and nothing leads
  // to them now. Boxes that were already loose are left alone.
  const before = new Set(reachableOrder(flow));
  const after = new Set(reachableOrder({ ...flow, nodes, start: skip(flow.start) ?? "" }));
  nodes = nodes.filter((node) => !before.has(node.id) || after.has(node.id));

  const present = new Set(nodes.map((node) => node.stage).filter(Boolean));
  const rightmost = nodes.reduce((max, node) => Math.max(max, node.x), flow.startX);
  let added = 0;

  for (const key of keys) {
    if (present.has(key)) continue;

    added += 1;
    nodes = [
      ...nodes,
      {
        id: newNodeId("n", { ...flow, nodes }),
        type: "stage",
        stage: key,
        onYes: null,
        onNo: null,
        x: rightmost + 300,
        y: flow.startY - 140 + added * 110,
      },
    ];
  }

  return { ...flow, nodes, start: skip(flow.start) ?? "" };
};

/**
 * A flow saved while the editor still drew top to bottom is laid out again,
 * left to right, when it is opened: the boxes and arrows stay as they were,
 * only their positions change. A flow that already reads across is left as
 * the person arranged it.
 */
export const horizontalLayout = (flow: EmailFlow): EmailFlow => {
  if (flow.nodes.length < 2) return flow;

  const xs = flow.nodes.map((node) => node.x);
  const ys = flow.nodes.map((node) => node.y);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);

  return height > width ? tidyFlow(flow) : flow;
};
