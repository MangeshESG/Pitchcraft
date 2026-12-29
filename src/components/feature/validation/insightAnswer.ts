/**
 * Reading an Insights answer back out of the text it is saved as.
 *
 * An answer lives in an ordinary text attribute, so it can be exported, merged
 * into an email and edited by hand. The layout is the one the insight prompt
 * asks for: a summary, one "- date: fact" line per finding, then "Sources:"
 * with a URL per line. Text that does not follow it still reads correctly; it
 * simply all lands in the summary.
 */

export interface InsightFact {
  date: string | null;
  text: string;
  upcoming: boolean;
}

export interface InsightSource {
  url: string;
  label: string;
}

export interface InsightAnswer {
  title: string;
  summary: string;
  facts: InsightFact[];
  sources: InsightSource[];
  confidence: number | null;
  checkedAt: string | null;
}

const SOURCES_LINE = /^\s*sources?\s*:\s*/im;
const BULLET = /^\s*[-•*–]\s+/;
/** "Mar 2026: …", "13-15 Apr 2027: …", "Date unknown: …" — a colon alone is not a date. */
const DATED = /^([^:]{0,40}?(?:\b(?:19|20)\d{2}|date unknown)[^:]{0,12}):\s+/i;

const readFact = (line: string): InsightFact => {
  const upcoming = /^upcoming\b/i.test(line);
  const text = upcoming ? line.replace(/^upcoming\b[\s:,–-]*/i, "") : line;
  const dated = DATED.exec(text);

  return {
    upcoming,
    date: dated ? dated[1].trim() : null,
    text: dated ? text.slice(dated[0].length) : text,
  };
};

/** "https://www.example.com/news/x" as "example.com/news/x", for a source with no title. */
const shortUrl = (url: string): string => {
  const plain = url.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/$/, "");
  return plain.length > 60 ? `${plain.slice(0, 60)}…` : plain;
};

export const parseInsightText = (
  value: string
): Pick<InsightAnswer, "summary" | "facts" | "sources"> => {
  const text = value.replace(/\r\n?/g, "\n").trim();
  const marker = SOURCES_LINE.exec(text);
  const body = marker ? text.slice(0, marker.index) : text;
  const tail = marker ? text.slice(marker.index) : "";

  const urls = Array.from(new Set(tail.match(/https?:\/\/[^\s<>"']+/gi) ?? []));
  const summary: string[] = [];
  const facts: string[] = [];

  body.split("\n").forEach((line) => {
    if (BULLET.test(line)) facts.push(line.replace(BULLET, "").trim());
    // A finding wrapped onto a second line still belongs to its bullet.
    else if (facts.length > 0 && line.trim()) facts[facts.length - 1] += ` ${line.trim()}`;
    else if (facts.length === 0) summary.push(line);
  });

  return {
    summary: summary.join("\n").trim(),
    facts: facts.map(readFact),
    sources: urls.map((url) => ({ url, label: shortUrl(url) })),
  };
};

const parseResult = (raw: unknown): any => {
  if (typeof raw !== "string" || !raw) return {};
  try {
    return JSON.parse(raw) ?? {};
  } catch {
    return {};
  }
};

const asList = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const sameText = (a: unknown, b: unknown) =>
  String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

/**
 * The answer in one grid cell, or null when the cell is not one.
 *
 * Insights records which attributes it researched on the contact, by name.
 * The "Sources:" block is the fallback, for an answer whose attribute was
 * renamed or that was saved before that record existed.
 */
export const insightAnswerFor = (
  row: any,
  columnKey: string,
  columnLabel: string
): InsightAnswer | null => {
  const value = row?.[columnKey];
  if (typeof value !== "string" || !value.trim()) return null;

  const rawResult = row.insightsResultJson ?? row.validation?.insightsResultJson;
  const hasSources = SOURCES_LINE.test(value) && /https?:\/\//i.test(value);
  if (!rawResult && !hasSources) return null;

  const result = parseResult(rawResult);
  const topicEntry = Object.entries<any>(result.topics ?? {}).find(
    ([, topic]) => sameText(topic?.label, columnKey) || sameText(topic?.label, columnLabel)
  );
  if (!topicEntry && !hasSources) return null;

  const parsed = parseInsightText(value);

  // Only the latest run's details are kept, so they are used only when that
  // run was about this very answer.
  const details = [...asList(result["Insight suggestions"]), ...asList(result.confirmed_fields)]
    .find((entry) => sameText(entry?.suggested ?? entry?.current, value));
  const titles = new Map<string, string>(
    details ? asList(result.Sources).map((source) => [source?.url, source?.label]) : []
  );

  return {
    title: columnLabel,
    summary: parsed.summary,
    facts: parsed.facts,
    sources: parsed.sources.map((source) => ({
      url: source.url,
      label: titles.get(source.url) || source.label,
    })),
    confidence: typeof details?.confidence === "number" ? details.confidence : null,
    checkedAt: topicEntry?.[1]?.checked_at ?? null,
  };
};
