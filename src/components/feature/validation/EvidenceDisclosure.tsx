import React, { useState } from "react";

/**
 * The evidence behind one proposed or applied change, folded away under a line
 * that says it is there.
 *
 * Shared by the correction cards and by the card a rewritten cell opens, so
 * the answer to "why does it say this?" is reached the same way in both
 * places. It folds because the evidence is a sentence or two with a source and
 * a URL in it: open by default, a panel of two corrections is a wall of text
 * where a decision should be, and a grid cell's card needs a scrollbar to show
 * a value that is four words long.
 */
const EvidenceDisclosure: React.FC<{
  /** The evidence itself, revealed when the line is opened. */
  children: React.ReactNode;
  /** Shown at the end of the line while it is folded — a date, or the check's name. */
  meta?: React.ReactNode;
  /** Called on either click, so a hover card or popover can pin itself open. */
  onToggle?: () => void;
  /** Grid-cell sizing rather than panel sizing. */
  compact?: boolean;
}> = ({ children, meta, onToggle, compact = false }) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          onToggle?.();
          setIsOpen((open) => !open);
        }}
        aria-expanded={isOpen}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          width: "100%",
          margin: "7px 0 0",
          padding: 0,
          border: 0,
          background: "none",
          color: "#2d7a30",
          fontSize: compact ? 11.5 : 12,
          fontWeight: 600,
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
          <path d="M3 5.5A1.5 1.5 0 0 1 4.5 4H9a3 3 0 0 1 3 3v12a2.4 2.4 0 0 0-2.4-2H3z" />
          <path d="M21 5.5A1.5 1.5 0 0 0 19.5 4H15a3 3 0 0 0-3 3v12a2.4 2.4 0 0 1 2.4-2H21z" />
        </svg>
        Evidence
        <span style={{ flex: 1 }} />
        {meta && (
          <span
            style={{
              color: "#9ca3af",
              fontWeight: 500,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {meta}
          </span>
        )}
        <svg
          viewBox="0 0 24 24"
          width="13"
          height="13"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          style={{
            flexShrink: 0,
            transform: isOpen ? "rotate(180deg)" : "none",
            transition: "transform 0.15s",
          }}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {isOpen && (
        <p
          style={{
            margin: "6px 0 0",
            fontSize: compact ? 11.5 : 12.5,
            lineHeight: 1.55,
            color: "#6b7280",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {children}
        </p>
      )}
    </>
  );
};

export default EvidenceDisclosure;
