/**
 * Keeps React Flow's measured box sizes across re-renders.
 *
 * Both flow views build their node list afresh from the flow on every change
 * (a drag, a selection). React Flow v12 only knows a node's size from the
 * node object itself (`measured`); a new object without it counts as
 * unmeasured and is drawn hidden until it is measured again. Its resize
 * observer only fires when the box's size actually changes, so a box whose
 * size did not change could stay hidden for good, which showed up as the
 * canvas going blank mid-drag. Remembering each size and putting it back on
 * the rebuilt nodes keeps every box visible.
 */

import { useCallback, useMemo, useState } from "react";
import type { Node, NodeChange } from "@xyflow/react";

type Size = { width: number; height: number };

export const useMeasuredNodes = (nodes: Node[]) => {
  const [sizes, setSizes] = useState<Record<string, Size>>({});

  /** Pass every node change through this, before handling it yourself. */
  const recordSizes = useCallback((changes: NodeChange[]) => {
    const measuredNow = changes.filter(
      (change): change is Extract<NodeChange, { type: "dimensions" }> =>
        change.type === "dimensions" && !!change.dimensions
    );

    if (measuredNow.length === 0) return;

    setSizes((previous) => {
      let next = previous;

      for (const change of measuredNow) {
        const { width, height } = change.dimensions!;
        const known = previous[change.id];

        if (!known || known.width !== width || known.height !== height) {
          if (next === previous) next = { ...previous };
          next[change.id] = { width, height };
        }
      }

      return next;
    });
  }, []);

  const measuredNodes = useMemo(
    () => nodes.map((node) => (sizes[node.id] ? { ...node, measured: sizes[node.id] } : node)),
    [nodes, sizes]
  );

  return { measuredNodes, recordSizes };
};
