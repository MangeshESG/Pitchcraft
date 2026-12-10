import React, { useCallback, useEffect, useState } from "react";
import {
  BackfillSource,
  EmailPatternDomainDetail,
  EmailPatternDomainRow,
  EmailPatternResolution,
  EmailPatternSummary,
  fetchEmailPatternDomain,
  fetchEmailPatternDomains,
  fetchEmailPatternSummary,
  forgetEmailPatternDomain,
  previewEmailPattern,
  runEmailPatternBackfillPage,
  runEmailPatternJobs,
  setEmailPatternBlocked,
  setEmailPatternOverride,
} from "../../api/emailPatterns";
import { formatUserDate } from "../common/dateTimePreferences";
import {
  bannerClass,
  cardClass,
  hintClass,
  inputClass,
  labelClass,
  primaryButtonClass,
  secondaryButtonClass,
} from "../common/settingsStyles";

type Banner = { type: "success" | "error"; text: string } | null;

const PAGE_SIZE = 50;

/**
 * The backfill sources, in the order worth running them: real replies and
 * sends first, because they are the strongest evidence and cost nothing; the
 * imported contacts and the old pattern table last, because they are weak.
 */
const BACKFILL_SOURCES: { key: BackfillSource; label: string; hint: string }[] = [
  { key: "replies", label: "Replies", hint: "People who wrote back. The strongest evidence." },
  { key: "inbox", label: "Inbox", hint: "Every named sender in connected inboxes." },
  { key: "sent", label: "Sent mail", hint: "Campaign sends that did not bounce, and unknown-mailbox bounces." },
  { key: "unlocks", label: "Past unlocks", hint: "Addresses found by earlier unlocks." },
  { key: "contacts", label: "Contacts", hint: "Imported contacts with an email. Weak evidence." },
  { key: "legacy", label: "Old pattern table", hint: "The legacy Domain / EmailPattern rows. Weak evidence." },
];

const percent = (value: number) => `${Math.round(value * 100)}%`;

const yesNo = (value: boolean | null | undefined) =>
  value === null || value === undefined ? "Not tested" : value ? "Yes" : "No";

/**
 * Settings > Admin > Email patterns: what the known email pattern stage has
 * learned about each company's mail domain, a way to try it on a name without
 * running a search, the one-off backfill, and the levers to correct a domain
 * that learned the wrong format.
 */
const EmailPatternSettings: React.FC = () => {
  const [banner, setBanner] = useState<Banner>(null);
  const [summary, setSummary] = useState<EmailPatternSummary | null>(null);

  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [domains, setDomains] = useState<EmailPatternDomainRow[]>([]);
  const [isLoadingDomains, setIsLoadingDomains] = useState(false);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<EmailPatternDomainDetail | null>(null);
  const [overrideValue, setOverrideValue] = useState("");

  const [preview, setPreview] = useState({
    firstName: "",
    lastName: "",
    domain: "",
    location: "",
  });
  const [previewResult, setPreviewResult] = useState<EmailPatternResolution | null>(null);

  const [backfillRunning, setBackfillRunning] = useState<BackfillSource | null>(null);
  const [backfillProgress, setBackfillProgress] = useState("");

  const fail = (error: any, fallback: string) =>
    setBanner({ type: "error", text: error?.message || fallback });

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await fetchEmailPatternSummary());
    } catch (error: any) {
      fail(error, "Could not load the email pattern summary.");
    }
  }, []);

  const loadDomains = useCallback(async () => {
    setIsLoadingDomains(true);

    try {
      const result = await fetchEmailPatternDomains(search, page, PAGE_SIZE);
      setDomains(result.domains);
      setTotal(result.total);
    } catch (error: any) {
      fail(error, "Could not load the domains.");
    } finally {
      setIsLoadingDomains(false);
    }
  }, [search, page]);

  const loadDetail = useCallback(async (id: number) => {
    try {
      const loaded = await fetchEmailPatternDomain(id);
      setDetail(loaded);
      setOverrideValue(loaded.domain.manualTemplate ?? "");
    } catch (error: any) {
      fail(error, "Could not load the domain.");
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    void loadDomains();
  }, [loadDomains]);

  useEffect(() => {
    if (selectedId !== null) void loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId, loadDetail]);

  const refreshSelected = async () => {
    if (selectedId !== null) await loadDetail(selectedId);
    await loadDomains();
  };

  const handleOverride = async (template: string | null) => {
    if (selectedId === null) return;

    try {
      await setEmailPatternOverride(selectedId, template);
      setBanner({
        type: "success",
        text: template ? `Override saved: ${template}.` : "Override cleared.",
      });
      await refreshSelected();
    } catch (error: any) {
      fail(error, "Could not save the override.");
    }
  };

  const handleBlock = async (blocked: boolean) => {
    if (selectedId === null) return;

    try {
      await setEmailPatternBlocked(selectedId, blocked);
      setBanner({
        type: "success",
        text: blocked ? "Domain blocked from pattern guessing." : "Domain unblocked.",
      });
      await refreshSelected();
    } catch (error: any) {
      fail(error, "Could not update the domain.");
    }
  };

  const handleForget = async () => {
    if (selectedId === null || !detail) return;

    if (
      !window.confirm(
        `Forget everything learned at ${detail.domain.domain}? Its evidence and excluded addresses are deleted and it relearns from scratch.`,
      )
    )
      return;

    try {
      const result = await forgetEmailPatternDomain(selectedId);
      setBanner({
        type: "success",
        text: `Removed ${result.observationsRemoved} observations and ${result.exclusionsRemoved} exclusions.`,
      });
      await refreshSelected();
      await loadSummary();
    } catch (error: any) {
      fail(error, "Could not clear the domain.");
    }
  };

  const handlePreview = async () => {
    setPreviewResult(null);

    try {
      setPreviewResult(await previewEmailPattern(preview));
    } catch (error: any) {
      fail(error, "Could not run the preview.");
    }
  };

  /**
   * Pages through one backfill source until the API says it is done, so no
   * single request runs long. Stays on this page: leaving it stops the loop,
   * and running it again picks up from the start harmlessly because every
   * observation is deduplicated.
   */
  const handleBackfill = async (source: BackfillSource) => {
    setBackfillRunning(source);
    setBanner(null);

    let cursor = 0;
    let examined = 0;
    let learned = 0;

    try {
      for (;;) {
        const page = await runEmailPatternBackfillPage(source, cursor);
        examined += page.examined;
        learned += page.learned;
        setBackfillProgress(`${examined.toLocaleString()} examined, ${learned.toLocaleString()} learned`);

        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }

      setBanner({
        type: "success",
        text: `Backfill from ${source} finished: ${examined.toLocaleString()} examined, ${learned.toLocaleString()} observations learned.`,
      });
      await loadSummary();
      await loadDomains();
    } catch (error: any) {
      fail(error, "The backfill stopped.");
    } finally {
      setBackfillRunning(null);
      setBackfillProgress("");
    }
  };

  const handleRunJobs = async () => {
    try {
      const result = await runEmailPatternJobs();
      setBanner({
        type: "success",
        text: `Resolved ${result.resolved} pending addresses, learned ${result.learned} observations, refreshed mail servers for ${result.mxRefreshed} domains.`,
      });
      await loadSummary();
    } catch (error: any) {
      fail(error, "Could not run the jobs.");
    }
  };

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="max-w-6xl space-y-6">
      {banner && <div className={bannerClass(banner.type)}>{banner.text}</div>}

      {/* ---------------------------------------------------------- summary */}
      <div className={cardClass}>
        <div className="text-sm font-semibold text-[#0b1220]">Known email pattern stage</div>
        <p className={hintClass}>Always on. It learns from every unlock, verification, bounce and reply, and presets that include Known email pattern get its addresses.</p>

        {summary && (
          <div className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-5">
            {[
              ["Domains", summary.domains],
              ["Companies", summary.companies],
              ["Observations", summary.observations],
              ["Excluded addresses", summary.exclusions],
              ["Waiting for a send", summary.openPending],
            ].map(([label, value]) => (
              <div key={label as string} className="rounded-lg border border-[#eef0f3] p-3">
                <div className="text-[12px] text-[#6b7280]">{label}</div>
                <div className="mt-1 text-lg font-semibold text-[#0b1220]">
                  {Number(value).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}

        {summary && summary.resolvedLast30Days.length > 0 && (
          <div className="mt-4 text-sm text-[#374151]">
            <div className="font-medium">How handed-out addresses turned out, last 30 days</div>
            <ul className="mt-1 list-disc pl-5">
              {summary.resolvedLast30Days.map((row) => (
                <li key={row.resolution ?? "unknown"}>
                  {row.resolution ?? "unknown"}: {row.count.toLocaleString()}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4">
          <button className={secondaryButtonClass} onClick={handleRunJobs}>
            Run the daily job now
          </button>
        </div>
      </div>

      {/* --------------------------------------------------------- backfill */}
      <div className={cardClass}>
        <div className="text-sm font-semibold text-[#0b1220]">Backfill from existing data</div>
        <p className={hintClass}>
          Run once after the tables are created, top to bottom. It costs nothing and can be run
          again safely: an address already learned is skipped.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {BACKFILL_SOURCES.map((source) => (
            <div
              key={source.key}
              className="flex items-center justify-between gap-3 rounded-lg border border-[#eef0f3] p-3"
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#0b1220]">{source.label}</div>
                <div className="text-[12.5px] text-[#6b7280]">
                  {backfillRunning === source.key ? backfillProgress || "Starting…" : source.hint}
                </div>
              </div>
              <button
                className={secondaryButtonClass}
                disabled={backfillRunning !== null}
                onClick={() => handleBackfill(source.key)}
              >
                {backfillRunning === source.key ? "Running…" : "Run"}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* ---------------------------------------------------------- preview */}
      <div className={cardClass}>
        <div className="text-sm font-semibold text-[#0b1220]">Try a name</div>
        <p className={hintClass}>
          Shows the address the stage would build and why, without running a search or spending
          a credit.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          {(
            [
              ["firstName", "First name"],
              ["lastName", "Last name"],
              ["domain", "Mail domain or website"],
              ["location", "Location"],
            ] as const
          ).map(([key, label]) => (
            <div key={key}>
              <label className={labelClass}>{label}</label>
              <input
                className={inputClass}
                value={preview[key]}
                onChange={(event) => setPreview({ ...preview, [key]: event.target.value })}
              />
            </div>
          ))}
        </div>

        <div className="mt-4">
          <button className={primaryButtonClass} onClick={handlePreview}>
            Preview
          </button>
        </div>

        {previewResult && (
          <div className="mt-4 rounded-lg border border-[#eef0f3] p-4 text-sm text-[#374151]">
            <div>
              <span className="font-medium">Address:</span>{" "}
              {previewResult.email ?? "none"}{" "}
              <span className="text-[#6b7280]">
                ({previewResult.tier}
                {previewResult.email ? `, offered at ${previewResult.confidence}%` : ""})
              </span>
            </div>
            <div className="mt-1">{previewResult.reason}</div>
            {previewResult.domainsTried.length > 0 && (
              <div className="mt-1 text-[#6b7280]">Domains tried: {previewResult.domainsTried.join("; ")}</div>
            )}
            {previewResult.scores.length > 0 && (
              <table className="mt-3 w-full text-left text-[13px]">
                <thead className="text-[#6b7280]">
                  <tr>
                    <th className="py-1">Format</th>
                    <th className="py-1">Score</th>
                    <th className="py-1">Share</th>
                    <th className="py-1">People</th>
                  </tr>
                </thead>
                <tbody>
                  {previewResult.scores.map((score) => (
                    <tr key={score.template} className="border-t border-[#f1f2f4]">
                      <td className="py-1 font-mono">{score.template}</td>
                      <td className="py-1">{score.score.toFixed(2)}</td>
                      <td className="py-1">{percent(score.share)}</td>
                      <td className="py-1">
                        {score.people}
                        {score.recentlyDisproved ? " (recently disproved)" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* ---------------------------------------------------------- domains */}
      <div className={cardClass}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-semibold text-[#0b1220]">Domains</div>
          <input
            className={`${inputClass} max-w-xs`}
            placeholder="Search domains"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="text-[#6b7280]">
              <tr>
                <th className="py-2 pr-3">Domain</th>
                <th className="py-2 pr-3">Company</th>
                <th className="py-2 pr-3">Leading format</th>
                <th className="py-2 pr-3">Share</th>
                <th className="py-2 pr-3">Evidence</th>
                <th className="py-2 pr-3">Catch-all</th>
                <th className="py-2 pr-3">Provider</th>
                <th className="py-2 pr-3">Flags</th>
              </tr>
            </thead>
            <tbody>
              {isLoadingDomains && (
                <tr>
                  <td colSpan={8} className="py-3 text-[#6b7280]">
                    Loading…
                  </td>
                </tr>
              )}
              {!isLoadingDomains && domains.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-3 text-[#6b7280]">
                    No domains yet. Run a backfill, or let the stage learn from unlocks.
                  </td>
                </tr>
              )}
              {!isLoadingDomains &&
                domains.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => setSelectedId(row.id === selectedId ? null : row.id)}
                    className={`cursor-pointer border-t border-[#f1f2f4] hover:bg-[#fafbfc] ${
                      row.id === selectedId ? "bg-[#f1f8f2]" : ""
                    }`}
                  >
                    <td className="py-2 pr-3 font-medium text-[#0b1220]">{row.domain}</td>
                    <td className="py-2 pr-3">{row.company ?? "-"}</td>
                    <td className="py-2 pr-3 font-mono">
                      {row.topTemplate ?? "-"}
                      {row.manualTemplate ? " (override)" : ""}
                    </td>
                    <td className="py-2 pr-3">{row.topTemplate ? percent(row.topShare) : "-"}</td>
                    <td className="py-2 pr-3">{row.observations}</td>
                    <td className="py-2 pr-3">{yesNo(row.isCatchAll)}</td>
                    <td className="py-2 pr-3">{row.mailProvider ?? "-"}</td>
                    <td className="py-2 pr-3">
                      {[row.isBlocked ? "blocked" : null, row.isRegionSplit ? "varies by country" : null]
                        .filter(Boolean)
                        .join(", ") || "-"}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex items-center justify-between text-[13px] text-[#6b7280]">
          <span>
            {total.toLocaleString()} domains · page {page} of {pageCount}
          </span>
          <div className="flex gap-2">
            <button className={secondaryButtonClass} disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button
              className={secondaryButtonClass}
              disabled={page >= pageCount}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* ----------------------------------------------------------- detail */}
      {detail && (
        <div className={cardClass}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-base font-semibold text-[#0b1220]">{detail.domain.domain}</div>
              <div className="mt-1 text-[13px] text-[#6b7280]">
                {detail.domain.company ?? "No company linked"}
                {detail.domain.regionHint ? ` · ${detail.domain.regionHint}` : ""}
                {detail.domain.mailProvider ? ` · ${detail.domain.mailProvider}` : ""}
                {` · catch-all: ${yesNo(detail.domain.isCatchAll).toLowerCase()}`}
                {` · ${detail.exclusions} excluded addresses`}
              </div>
              {detail.domain.mxFingerprint && (
                <div className="mt-1 break-all text-[12px] text-[#9ca3af]">MX: {detail.domain.mxFingerprint}</div>
              )}
            </div>
            <div className="flex gap-2">
              <button className={secondaryButtonClass} onClick={() => handleBlock(!detail.domain.isBlocked)}>
                {detail.domain.isBlocked ? "Unblock" : "Block"}
              </button>
              <button className={secondaryButtonClass} onClick={handleForget}>
                Forget evidence
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="min-w-[220px]">
              <label className={labelClass}>Override format</label>
              <select
                className={inputClass}
                value={overrideValue}
                onChange={(event) => setOverrideValue(event.target.value)}
              >
                <option value="">No override (use the evidence)</option>
                {(summary?.templates ?? []).map((template) => (
                  <option key={template} value={template}>
                    {template}
                  </option>
                ))}
              </select>
            </div>
            <button className={primaryButtonClass} onClick={() => handleOverride(overrideValue || null)}>
              Save override
            </button>
          </div>
          <p className={hintClass}>
            An override beats every observation. Addresses built from it are still verified when the
            preset runs Email verification after the pattern stage.
          </p>

          {detail.siblings.length > 0 && (
            <div className="mt-4 text-[13px] text-[#374151]">
              <span className="font-medium">Other domains of this company:</span>{" "}
              {detail.siblings
                .map((s) => `${s.domain}${s.sameMailServers ? " (same mail servers)" : ""}`)
                .join(", ")}
            </div>
          )}

          {detail.websites.length > 0 && (
            <div className="mt-2 text-[13px] text-[#374151]">
              <span className="font-medium">Websites that receive mail here:</span>{" "}
              {detail.websites.map((w) => `${w.website} (${w.seen})`).join(", ")}
            </div>
          )}

          <table className="mt-4 w-full text-left text-[13px]">
            <thead className="text-[#6b7280]">
              <tr>
                <th className="py-1 pr-3">Format</th>
                <th className="py-1 pr-3">Confirmed</th>
                <th className="py-1 pr-3">Disproved</th>
                <th className="py-1 pr-3">Confirmed weight</th>
                <th className="py-1 pr-3">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {detail.templates.map((t) => (
                <tr key={t.template} className="border-t border-[#f1f2f4]">
                  <td className="py-1 pr-3 font-mono">{t.template}</td>
                  <td className="py-1 pr-3">{t.confirmed}</td>
                  <td className="py-1 pr-3">{t.disproved}</td>
                  <td className="py-1 pr-3">{t.confirmedWeight}</td>
                  <td className="py-1 pr-3">{formatUserDate(t.lastSeen)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-4 text-sm font-medium text-[#0b1220]">Latest evidence</div>
          <table className="mt-2 w-full text-left text-[13px]">
            <thead className="text-[#6b7280]">
              <tr>
                <th className="py-1 pr-3">When</th>
                <th className="py-1 pr-3">Format</th>
                <th className="py-1 pr-3">Result</th>
                <th className="py-1 pr-3">Source</th>
                <th className="py-1 pr-3">Weight</th>
                <th className="py-1 pr-3">Country</th>
              </tr>
            </thead>
            <tbody>
              {detail.observations.map((o, index) => (
                <tr key={index} className="border-t border-[#f1f2f4]">
                  <td className="py-1 pr-3">{formatUserDate(o.observedAt)}</td>
                  <td className="py-1 pr-3 font-mono">{o.template}</td>
                  <td className="py-1 pr-3">{o.confirmed ? "confirmed" : "disproved"}</td>
                  <td className="py-1 pr-3">{o.source}</td>
                  <td className="py-1 pr-3">{o.weight}</td>
                  <td className="py-1 pr-3">{o.country ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default EmailPatternSettings;
