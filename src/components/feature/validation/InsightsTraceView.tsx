import React, { useState } from "react";

/**
 * The admin view of what an Insights run actually did.
 *
 * A run is two providers in a chain, and the whole value of this screen is
 * telling them apart: DeepSeek's Search API returns pages, and Qwen reads
 * those pages and writes the answer. When an answer is wrong it is one or the
 * other — the search found the wrong company or nothing at all, or the search
 * was fine and the model misread it. So the two are rendered as separately as
 * two things on one screen can be: own heading, own colour, own left edge,
 * and the provider named in the heading rather than implied by position.
 *
 * It also supplies its own header and scrolling. AppModal renders
 * customContent in place of its chrome, not inside it, so a child that does
 * not bring a scroll container of its own is simply clipped by the
 * container's overflow:hidden.
 */

export interface InsightsTraceResult {
  rerankScore: number;
  title: string;
  url: string;
  snippet: string;
  summary: string;
  siteName: string | null;
  date: string | null;
  authority: number;
}

export interface InsightsTraceSearch {
  contactIds: number[];
  subject: string;
  company: string | null;
  query: string;
  results: InsightsTraceResult[];
}

export interface InsightsTraceBatch {
  batchIndex: number;
  createdAt: string;
  contactIds: number[];
  error: string | null;
  question: string | null;
  searches: InsightsTraceSearch[];
  analysis: unknown;
  analysisText: string | null;
}

/** How much of a page extract is shown before it has to be asked for. */
const EXTRACT_LIMIT = 320;

const DEEPSEEK = { accent: "#475569", tint: "#f8fafc", line: "#e2e8f0" };
const QWEN = { accent: "#246438", tint: "#f6faf6", line: "#dceadd" };

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const records = (value: unknown): Record<string, unknown>[] =>
  asArray(value).map(asRecord).filter((entry): entry is Record<string, unknown> => entry !== null);

/** "4 Nov 2026" from whatever the source gave, or the original string. */
const readableDate = (value: string | null): string | null => {
  if (!value) return null;

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;

  return parsed.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

/**
 * The engine's authority tier in words. -1 is "unknown" and must not read as
 * "worst": an unrated page has not been judged, and showing it as 0 would be
 * inventing a verdict the engine did not reach.
 */
const authorityLabel = (tier: number): { label: string; tone: string } => {
  if (tier < 0) return { label: "Authority unknown", tone: "#7b8a7e" };
  if (tier >= 3) return { label: `Authoritative ${tier}/4`, tone: "#246438" };
  if (tier === 2) return { label: `Moderate source ${tier}/4`, tone: "#56625a" };
  return { label: `Low tier ${tier}/4`, tone: "#b45309" };
};

const relevanceLabel = (score: number): { label: string; tone: string } => {
  if (score >= 1.5) return { label: `Strong match ${score.toFixed(1)}`, tone: "#246438" };
  if (score >= 1) return { label: `Fair match ${score.toFixed(1)}`, tone: "#56625a" };
  return { label: `Weak match ${score.toFixed(1)}`, tone: "#b45309" };
};

const hint: React.CSSProperties = { fontSize: 11.5, color: "#7b8a7e" };

const pill = (tone: string): React.CSSProperties => ({
  fontSize: 11,
  fontWeight: 600,
  color: tone,
  whiteSpace: "nowrap",
});

const linkButton: React.CSSProperties = {
  border: 0,
  padding: 0,
  background: "transparent",
  color: "#28733d",
  fontSize: 11.5,
  fontWeight: 600,
  cursor: "pointer",
};

/**
 * A block of one provider's output, named and colour-edged. The left border
 * is doing the real work: it runs the height of the block, so a long list of
 * pages cannot be mistaken for the model's reasoning once the heading has
 * scrolled away.
 */
const Provider: React.FC<{
  theme: typeof DEEPSEEK;
  step: string;
  provider: string;
  what: string;
  meta?: string;
  children: React.ReactNode;
}> = ({ theme, step, provider, what, meta, children }) => (
  <section
    style={{
      borderLeft: `3px solid ${theme.accent}`,
      borderTop: `1px solid ${theme.line}`,
      borderRight: `1px solid ${theme.line}`,
      borderBottom: `1px solid ${theme.line}`,
      borderRadius: 10,
      background: theme.tint,
      overflow: "hidden",
    }}
  >
    <header
      style={{
        display: "flex",
        alignItems: "baseline",
        justifyContent: "space-between",
        gap: 10,
        flexWrap: "wrap",
        padding: "10px 14px",
        borderBottom: `1px solid ${theme.line}`,
      }}
    >
      <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: 0.6,
            textTransform: "uppercase",
            color: "#fff",
            background: theme.accent,
            borderRadius: 4,
            padding: "2px 6px",
          }}
        >
          {step}
        </span>
        <strong style={{ fontSize: 13, color: theme.accent }}>{provider}</strong>
        <span style={{ fontSize: 12.5, color: "#56625a" }}>{what}</span>
      </span>

      {meta && <span style={hint}>{meta}</span>}
    </header>

    <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 14 }}>{children}</div>
  </section>
);

/** One page the search returned. */
const Result: React.FC<{ result: InsightsTraceResult }> = ({ result }) => {
  const [expanded, setExpanded] = useState(false);

  const authority = authorityLabel(result.authority);
  const relevance = relevanceLabel(result.rerankScore);
  const published = readableDate(result.date);

  const extract = result.summary || result.snippet || "";
  const isLong = extract.length > EXTRACT_LIMIT;
  const shown = expanded || !isLong ? extract : `${extract.slice(0, EXTRACT_LIMIT).trimEnd()}…`;

  return (
    <li
      style={{
        listStyle: "none",
        border: "1px solid #e2e8f0",
        borderRadius: 8,
        padding: 10,
        background: "#fff",
      }}
    >
      <a
        href={result.url}
        target="_blank"
        rel="noreferrer noopener"
        style={{ fontSize: 12.5, fontWeight: 600, color: "#1f5c33", textDecoration: "none" }}
      >
        {result.title || result.url}
      </a>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, margin: "5px 0 7px" }}>
        {result.siteName && <span style={pill("#56625a")}>{result.siteName}</span>}
        <span style={pill(published ? "#56625a" : "#b45309")}>
          {published ? `Published ${published}` : "No publication date"}
        </span>
        <span style={pill(authority.tone)}>{authority.label}</span>
        <span style={pill(relevance.tone)}>{relevance.label}</span>
      </div>

      <p style={{ margin: 0, fontSize: 12, lineHeight: 1.55, color: "#3d473f" }}>
        {shown || "The engine returned no extract for this page."}
      </p>

      {isLong && (
        <button type="button" onClick={() => setExpanded((open) => !open)} style={{ ...linkButton, marginTop: 6 }}>
          {expanded ? "Show less" : `Show full extract (${extract.length.toLocaleString()} characters)`}
        </button>
      )}

      <p style={{ margin: "6px 0 0", fontSize: 10.5, color: "#9aa79c", wordBreak: "break-all" }}>
        {result.url}
      </p>
    </li>
  );
};

/** One contact's answer, out of the model's reply. */
const Answer: React.FC<{ entry: Record<string, unknown> }> = ({ entry }) => {
  const id = text(entry["ID"]) ?? String(entry["ID"] ?? "unknown");
  const confidence = entry["Insight confidence"];
  const comments = text(entry["Insight comments"]);

  const suggestions = records(entry["Insight suggestions"]);
  const confirmed = records(entry["confirmed_fields"]);
  const unresolved = records(entry["unresolved_fields"]);

  return (
    <div
      style={{
        border: `1px solid ${QWEN.line}`,
        borderRadius: 8,
        padding: 10,
        background: "#fff",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
        <strong style={{ fontSize: 12.5, color: "#26392b" }}>Contact {id}</strong>
        {typeof confidence === "number" && (
          <span style={pill(confidence >= 70 ? "#246438" : confidence > 0 ? "#b45309" : "#7b8a7e")}>
            Confidence {confidence}
          </span>
        )}
      </div>

      {suggestions.map((suggestion, index) => {
        const suggested = text(suggestion["suggested"]);
        const reason = text(suggestion["reason"]);
        const action = text(suggestion["action"]);
        const items = records(suggestion["items"]);

        return (
          <div key={index} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={hint}>{action ? `${action} — what would be saved` : "What would be saved"}</span>

            {/* pre-wrap, not a paragraph: the answer is written as lines and a
                bullet list, and it is stored exactly as written. Reflowing it
                here would show something the contact's record will not. */}
            <p
              style={{
                margin: 0,
                whiteSpace: "pre-wrap",
                fontSize: 12.5,
                lineHeight: 1.6,
                color: "#1f2a1f",
              }}
            >
              {suggested ?? "No value was proposed."}
            </p>

            {reason && (
              <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
                <span style={{ fontWeight: 600 }}>Why: </span>
                {reason}
              </p>
            )}

            {items.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 16, display: "grid", gap: 4 }}>
                {items.map((item, itemIndex) => (
                  <li key={itemIndex} style={{ fontSize: 12, lineHeight: 1.5, color: "#3d473f" }}>
                    <strong>{text(item["date"]) ?? "Date unknown"}</strong> — {text(item["title"]) ?? "—"}
                    {text(item["url"]) && (
                      <>
                        {" "}
                        <a
                          href={text(item["url"])!}
                          target="_blank"
                          rel="noreferrer noopener"
                          style={{ color: "#1f5c33" }}
                        >
                          source
                        </a>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}

      {confirmed.length > 0 && (
        <p style={{ margin: 0, fontSize: 12, color: "#246438" }}>
          The answer already on the record was confirmed as still correct.
        </p>
      )}

      {unresolved.map((field, index) => (
        <p key={index} style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "#b45309" }}>
          <span style={{ fontWeight: 600 }}>Nothing established: </span>
          {text(field["reason"]) ?? "No reason given."}
        </p>
      ))}

      {comments && (
        <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 12, lineHeight: 1.5, color: "#56625a" }}>
          {comments}
        </p>
      )}
    </div>
  );
};

/** One batch: the search, then what was written from it. */
const Batch: React.FC<{ batch: InsightsTraceBatch }> = ({ batch }) => {
  const [showRaw, setShowRaw] = useState(false);

  const answers = records(batch.analysis);
  const searches = batch.searches.length;
  const pages = batch.searches.reduce((sum, search) => sum + search.results.length, 0);

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
        <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "#26392b" }}>
          Batch {batch.batchIndex}
        </h3>
        <span style={hint}>
          {batch.contactIds.length} contact{batch.contactIds.length === 1 ? "" : "s"} ·{" "}
          {readableDate(batch.createdAt)}
        </span>
      </div>

      {batch.error && (
        <p
          style={{
            margin: 0,
            padding: 10,
            borderRadius: 8,
            border: "1px solid #f0c7c7",
            background: "#fdf3f3",
            fontSize: 12.5,
            lineHeight: 1.5,
            color: "#b91c1c",
          }}
        >
          {batch.error}
        </p>
      )}

      {/* ---------- Step 1: the search engine ---------- */}
      <Provider
        theme={DEEPSEEK}
        step="Step 1"
        provider="DeepSeek Search"
        what="the pages it returned"
        meta={`${searches} search${searches === 1 ? "" : "es"} · ${pages} page${pages === 1 ? "" : "s"}`}
      >
        {batch.searches.length === 0 && (
          <p style={{ margin: 0, fontSize: 12.5, color: "#b45309" }}>No search ran for this batch.</p>
        )}

        {batch.searches.map((search, index) => (
          <div key={index} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
              <strong style={{ fontSize: 12.5, color: "#334155" }}>{search.subject}</strong>
              <span style={hint}>
                contact{search.contactIds.length === 1 ? "" : "s"} {search.contactIds.join(", ")}
              </span>
            </div>

            {/* Monospace, because this is a literal string that was sent and
                the operators in it are the point. */}
            <code
              style={{
                padding: "8px 10px",
                borderRadius: 6,
                border: `1px solid ${DEEPSEEK.line}`,
                background: "#fff",
                fontSize: 12,
                color: "#334155",
                wordBreak: "break-word",
              }}
            >
              {search.query}
            </code>

            {search.results.length === 0 ? (
              <p style={{ margin: 0, fontSize: 12.5, color: "#b45309" }}>
                This search ran and returned nothing. DeepSeek does not bill for an empty result.
              </p>
            ) : (
              <ul style={{ margin: 0, padding: 0, display: "grid", gap: 8 }}>
                {search.results.map((result, resultIndex) => (
                  <Result key={resultIndex} result={result} />
                ))}
              </ul>
            )}
          </div>
        ))}
      </Provider>

      {/* ---------- Step 2: the model that read them ---------- */}
      <Provider
        theme={QWEN}
        step="Step 2"
        provider="Qwen"
        what="what it wrote from them"
        meta={
          batch.analysisText
            ? `${answers.length} answer${answers.length === 1 ? "" : "s"}`
            : "not called"
        }
      >
        {!batch.analysisText && (
          <p style={{ margin: 0, fontSize: 12.5, color: "#b45309" }}>
            The model was never called for this batch, so nothing was written.
          </p>
        )}

        {batch.analysisText && answers.length === 0 && (
          <p style={{ margin: 0, fontSize: 12.5, color: "#b91c1c" }}>
            The reply could not be read as the expected JSON array, so none of it was saved. Open
            the raw reply below to see what came back.
          </p>
        )}

        {answers.map((entry, index) => (
          <Answer key={index} entry={entry} />
        ))}

        {batch.analysisText && (
          <div>
            <button type="button" onClick={() => setShowRaw((open) => !open)} style={linkButton}>
              {showRaw ? "Hide Qwen's raw reply" : "Show Qwen's raw reply"}
            </button>

            {showRaw && (
              <pre
                style={{
                  margin: "8px 0 0",
                  padding: 10,
                  borderRadius: 8,
                  border: `1px solid ${QWEN.line}`,
                  background: "#fff",
                  fontSize: 11.5,
                  lineHeight: 1.5,
                  color: "#3d473f",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  maxHeight: 320,
                  overflow: "auto",
                }}
              >
                {batch.analysisText}
              </pre>
            )}
          </div>
        )}
      </Provider>
    </section>
  );
};

const InsightsTraceView: React.FC<{
  batches: InsightsTraceBatch[];
  batchCount: number;
  isLoading: boolean;
  error: string | null;
  onClose: () => void;
}> = ({ batches, batchCount, isLoading, error, onClose }) => {
  const body = () => {
    if (isLoading) {
      return <p style={{ margin: 0, fontSize: 13, color: "#56625a" }}>Loading the run's detail…</p>;
    }

    if (error) {
      return <p style={{ margin: 0, fontSize: 13, color: "#b91c1c" }}>{error}</p>;
    }

    if (batches.length === 0) {
      return (
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: "#56625a" }}>
          There is nothing to show for this run. Detail appears once the first batch finishes, and
          it is held in memory rather than saved — so a run from before the last deployment, or one
          that has only just started, has none.
        </p>
      );
    }

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
        {batches[0].question && (
          <div>
            <p style={{ margin: 0, fontSize: 12.5, fontWeight: 600, color: "#26392b" }}>
              The question that was asked
            </p>
            <p style={{ margin: "4px 0 0", fontSize: 12.5, lineHeight: 1.55, color: "#3d473f" }}>
              {batches[0].question}
            </p>
          </div>
        )}

        {batchCount > batches.length && (
          <p style={hint}>
            Showing the first {batches.length} of {batchCount} batches this run produced. The rest
            were not kept.
          </p>
        )}

        {batches.map((batch) => (
          <Batch key={batch.batchIndex} batch={batch} />
        ))}
      </div>
    );
  };

  return (
    // The modal gives this child a flex column with a fixed max height and
    // overflow:hidden, and nothing else — so the header stays put and the
    // scrolling has to happen here.
    <div style={{ display: "flex", flexDirection: "column", minHeight: 0, maxHeight: "90vh" }}>
      <header
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 16,
          padding: "18px 20px 14px",
          borderBottom: "1px solid #e5e7eb",
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "#111827" }}>
            What this run searched and wrote
          </h2>
          <p style={{ margin: "4px 0 0", fontSize: 12, lineHeight: 1.5, color: "#6b7280" }}>
            DeepSeek's Search API returns the pages. Qwen reads them and writes the answer. Each
            batch below shows both, in that order.
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{
            border: 0,
            background: "transparent",
            fontSize: 22,
            lineHeight: 1,
            color: "#6b7280",
            cursor: "pointer",
          }}
        >
          ×
        </button>
      </header>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 20 }}>{body()}</div>
    </div>
  );
};

export default InsightsTraceView;
