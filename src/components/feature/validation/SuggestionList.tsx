import React, { useState } from "react";
import {
  suggestionLabel,
  type ValidationSuggestion,
} from "../../../api/contactValidation";

interface SuggestionListProps {
  suggestions: ValidationSuggestion[];
  /**
   * Applies or dismisses one. Throwing leaves the card as it was and shows the
   * reason. Omitted where there is nothing to post to — the corrections are
   * still worth reading, but the buttons go away rather than doing nothing.
   */
  onResolve?: (
    suggestion: ValidationSuggestion,
    action: "accept" | "dismiss"
  ) => Promise<void>;
  /**
   * Applies every pending correction at once. Omitted leaves only the
   * per-suggestion buttons, which is the right default anywhere one
   * correction is the normal case.
   */
  onResolveAll?: () => Promise<void>;
  /** Called on any click, so a popover host can pin itself open. */
  onInteract?: () => void;
  /**
   * When the check that proposed these ran, shown on the Evidence line.
   *
   * It is the check's date rather than each correction's own, because that is
   * what the run records — but it is the question a reviewer asks of the
   * evidence ("how old is this?"), so it is shown where the evidence is.
   */
  evidenceDate?: string | null;
  /**
   * Sized for a grid cell rather than a panel: smaller type, tighter cards,
   * and a before/after that stacks rather than insisting on two columns.
   */
  compact?: boolean;
}

/**
 * The corrections a check offered, each as a before and after with an Accept
 * button.
 *
 * A score and a paragraph tell a user their data is wrong; this is what lets
 * them do something about it in the place they found out. Saved and Proposed
 * sit side by side under their own headings rather than as one value crossed
 * out and another after an arrow: "Accept" is a write to a customer record,
 * and the user has to be able to read both halves of the swap — and tell which
 * is which — before agreeing to it.
 *
 * The evidence folds away. It is the reason to trust the proposal, so it is
 * always one click from it, but it runs to a sentence or two with a source and
 * a URL in it, and a panel of them is a wall of text where a decision should
 * be.
 *
 * "Keep original" sits beside Accept rather than being the absence of a click:
 * a correction left alone reads as unreviewed to the next person to open the
 * contact, and on a list of five hundred that difference is the whole value of
 * having gone through them.
 */
const SuggestionList: React.FC<SuggestionListProps> = ({
  suggestions,
  onResolve,
  onResolveAll,
  onInteract,
  evidenceDate,
  compact = false,
}) => {
  /** The suggestion currently in flight, so only its own buttons go quiet. */
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isApplyingAll, setIsApplyingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Which corrections have their evidence open. Folded is the default. */
  const [openEvidence, setOpenEvidence] = useState<Set<string>>(new Set());

  const pendingCount = suggestions.filter(
    (suggestion) => suggestion.status === "pending"
  ).length;

  const toggleEvidence = (id: string) => {
    onInteract?.();
    setOpenEvidence((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const applyAll = async () => {
    if (!onResolveAll) return;

    onInteract?.();
    setIsApplyingAll(true);
    setError(null);

    try {
      await onResolveAll();
    } catch (problem: any) {
      setError(problem?.message ?? "Those could not be saved.");
    } finally {
      setIsApplyingAll(false);
    }
  };

  const resolve = async (
    suggestion: ValidationSuggestion,
    action: "accept" | "dismiss"
  ) => {
    if (!onResolve) return;

    onInteract?.();
    setBusyId(suggestion.id);
    setError(null);

    try {
      await onResolve(suggestion, action);
    } catch (problem: any) {
      // Shown here rather than as a toast: the failure belongs to this card,
      // and the user is looking at it.
      setError(problem?.message ?? "That could not be saved.");
    } finally {
      setBusyId(null);
    }
  };

  const fieldTitleStyle: React.CSSProperties = {
    fontSize: compact ? 12.5 : 13.5,
    fontWeight: 700,
    color: "#0b1220",
    margin: "0 0 6px",
  };

  const sideLabelStyle: React.CSSProperties = {
    fontSize: 11,
    fontWeight: 600,
    color: "#6b7280",
    marginBottom: 3,
  };

  const actionButton = (tone: "accept" | "keep", busy: boolean): React.CSSProperties => ({
    padding: compact ? "5px 12px" : "6px 14px",
    borderRadius: 8,
    border: `1px solid ${tone === "accept" ? "#3f9f42" : "#d7dbe0"}`,
    background: tone === "accept" ? "#f1f8f2" : "#fff",
    color: tone === "accept" ? "#2d7a30" : "#374151",
    fontSize: compact ? 12 : 12.5,
    fontWeight: 600,
    cursor: busy ? "not-allowed" : "pointer",
    opacity: busy ? 0.6 : 1,
  });

  return (
    <div
      onMouseDown={(event) => {
        // Keeps a host popover from reading this as an outside click.
        event.stopPropagation();
        onInteract?.();
      }}
      style={
        compact
          ? { textAlign: "left" }
          : { textAlign: "left", marginTop: 14, borderTop: "1px solid #f0f1f4", paddingTop: 12 }
      }
    >
      {/* In the cell's panel the heading above already says what this is. */}
      {!compact && (
        <div
          style={{
            fontSize: 11,
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.04em",
            color: "#6b7280",
            marginBottom: 10,
          }}
        >
          Suggested corrections
        </div>
      )}

      <div style={{ display: "grid", gap: compact ? 12 : 16 }}>
        {suggestions.map((suggestion) => {
          const isPending = suggestion.status === "pending";
          // Every pending card goes quiet while the bulk apply runs, because
          // the bulk call is about to resolve this one too.
          const isBusy = busyId === suggestion.id || isApplyingAll;
          const reason = suggestion.reason?.trim();
          const evidenceOpen = openEvidence.has(suggestion.id);

          return (
            <div key={suggestion.id} style={{ opacity: isPending ? 1 : 0.72 }}>
              {/* The field being changed, as the user knows it on the contact. */}
              <h4 style={fieldTitleStyle}>{suggestionLabel(suggestion)}</h4>

              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  borderRadius: 10,
                  border: "1px solid #e8eaee",
                  overflow: "hidden",
                  background: "#fff",
                }}
              >
                <div
                  style={{
                    flex: "1 1 118px",
                    minWidth: 0,
                    padding: compact ? "7px 9px" : "9px 11px",
                    background: "#fafbfc",
                  }}
                >
                  <div style={sideLabelStyle}>Saved</div>
                  <div
                    style={{
                      fontSize: compact ? 12.5 : 13,
                      lineHeight: 1.45,
                      color: "#374151",
                      wordBreak: "break-word",
                    }}
                  >
                    {/* "(empty)" is the common case for a data enhancement
                        proposal rather than an edge case: filling a blank
                        column is what that check is for. It is still shown as
                        a before, because accepting one is still a write. */}
                    {suggestion.current?.trim() || (
                      <span style={{ color: "#9ca3af" }}>(empty)</span>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    flex: "1 1 118px",
                    minWidth: 0,
                    padding: compact ? "7px 9px" : "9px 11px",
                    background: isPending ? "#f1f8f2" : "#fff",
                    borderLeft: "1px solid #e8eaee",
                  }}
                >
                  <div style={{ ...sideLabelStyle, color: "#2d7a30" }}>Proposed</div>
                  <div
                    style={{
                      fontSize: compact ? 12.5 : 13,
                      lineHeight: 1.45,
                      fontWeight: 600,
                      color: "#0b1220",
                      wordBreak: "break-word",
                    }}
                  >
                    {suggestion.suggested}
                  </div>
                </div>
              </div>

              {reason && (
                <>
                  <button
                    type="button"
                    onClick={() => toggleEvidence(suggestion.id)}
                    aria-expanded={evidenceOpen}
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
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 5.5A1.5 1.5 0 0 1 4.5 4H9a3 3 0 0 1 3 3v12a2.4 2.4 0 0 0-2.4-2H3z" />
                      <path d="M21 5.5A1.5 1.5 0 0 0 19.5 4H15a3 3 0 0 0-3 3v12a2.4 2.4 0 0 1 2.4-2H21z" />
                    </svg>
                    Evidence
                    <span style={{ flex: 1 }} />
                    {evidenceDate && (
                      <span style={{ color: "#9ca3af", fontWeight: 500 }}>{evidenceDate}</span>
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
                        transform: evidenceOpen ? "rotate(180deg)" : "none",
                        transition: "transform 0.15s",
                      }}
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>

                  {evidenceOpen && (
                    <p
                      style={{
                        margin: "6px 0 0",
                        fontSize: compact ? 11.5 : 12.5,
                        lineHeight: 1.55,
                        color: "#6b7280",
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {reason}
                    </p>
                  )}
                </>
              )}

              {isPending && onResolve ? (
                <div style={{ display: "flex", gap: 6, marginTop: 9 }}>
                  <button
                    type="button"
                    onClick={() => void resolve(suggestion, "accept")}
                    disabled={isBusy}
                    style={actionButton("accept", isBusy)}
                  >
                    {isBusy ? "Saving…" : "Accept"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void resolve(suggestion, "dismiss")}
                    disabled={isBusy}
                    title="Leaves the contact as it is and marks this correction as reviewed."
                    style={actionButton("keep", isBusy)}
                  >
                    Keep original
                  </button>
                </div>
              ) : isPending ? null : (
                <div
                  style={{
                    marginTop: 8,
                    fontSize: 12,
                    fontWeight: 600,
                    color: suggestion.status === "accepted" ? "#2d7a30" : "#6b7280",
                  }}
                >
                  {suggestion.status === "accepted" ? "✓ Accepted" : "Original kept"}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* One button for a reviewed set, under the cards it would resolve. It
          only appears from the second pending correction, because below that
          it is the same click as the card's own Accept, in a second place. */}
      {onResolveAll && pendingCount > 1 && (
        <button
          type="button"
          onClick={() => void applyAll()}
          disabled={isApplyingAll || !!busyId}
          style={{
            width: "100%",
            marginTop: compact ? 12 : 14,
            padding: compact ? "8px 12px" : "9px 14px",
            borderRadius: 9,
            border: "1px solid #0b1220",
            background: "#0b1220",
            color: "#fff",
            fontSize: compact ? 12.5 : 13,
            fontWeight: 600,
            cursor: isApplyingAll || busyId ? "not-allowed" : "pointer",
            opacity: isApplyingAll || busyId ? 0.6 : 1,
          }}
        >
          {isApplyingAll
            ? "Applying…"
            : pendingCount === 2
              ? "Accept both"
              : `Accept all ${pendingCount}`}
        </button>
      )}

      {error && (
        <p style={{ margin: "8px 0 0", fontSize: 12, color: "#b91c1c" }}>{error}</p>
      )}
    </div>
  );
};

export default SuggestionList;
