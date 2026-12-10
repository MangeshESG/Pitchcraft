/**
 * Settings > Admin > Email patterns.
 *
 * What the known email pattern stage has learned about each company's mail
 * domain, and the levers an admin needs when it has learned something wrong.
 * Backed by `api/email-patterns`; every call carries the admin's own client id,
 * which the API checks.
 */
import API_BASE_URL from "../config";

const BASE = `${API_BASE_URL}/api/email-patterns`;

export interface EmailPatternSummary {
  domains: number;
  companies: number;
  observations: number;
  exclusions: number;
  openPending: number;
  resolvedLast30Days: { resolution: string | null; count: number }[];
  templates: string[];
}

export interface EmailPatternDomainRow {
  id: number;
  domain: string;
  company: string | null;
  mailProvider: string | null;
  isCatchAll: boolean | null;
  isRegionSplit: boolean;
  isBlocked: boolean;
  manualTemplate: string | null;
  regionHint: string | null;
  observations: number;
  lastObservedAt: string | null;
  topTemplate: string | null;
  /** 0-1: the leading format's share of confirmed weight. */
  topShare: number;
}

export interface EmailPatternDomainDetail {
  domain: {
    id: number;
    domain: string;
    company: string | null;
    companyLinkedInUrl: string | null;
    regionHint: string | null;
    mxFingerprint: string | null;
    mailProvider: string | null;
    isCatchAll: boolean | null;
    isRegionSplit: boolean;
    isBlocked: boolean;
    manualTemplate: string | null;
    mxCheckedAt: string | null;
  };
  siblings: { id: number; domain: string; sameMailServers: boolean }[];
  websites: { website: string; seen: number }[];
  templates: {
    template: string;
    confirmed: number;
    disproved: number;
    confirmedWeight: number;
    lastSeen: string;
  }[];
  observations: {
    template: string;
    confirmed: boolean;
    country: string | null;
    source: string;
    weight: number;
    observedAt: string;
  }[];
  exclusions: number;
}

export interface EmailPatternResolution {
  tier: "known" | "likely" | "hint" | "none";
  domain: string | null;
  domainReason: string | null;
  template: string | null;
  email: string | null;
  confidence: number;
  country: string | null;
  isCatchAll: boolean | null;
  isRegionSplit: boolean;
  borrowed: boolean;
  reason: string;
  domainsTried: string[];
  scores: { template: string; score: number; share: number; people: number; recentlyDisproved: boolean }[];
}

export type BackfillSource = "replies" | "inbox" | "sent" | "unlocks" | "contacts" | "legacy";

export const adminClientId = (): number =>
  Number(sessionStorage.getItem("clientId") || localStorage.getItem("clientId") || 0);

const readJson = async (res: Response, fallback: string) => {
  let json: any = null;

  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (!res.ok || json?.success === false) {
    throw new Error(json?.message || `${fallback} (${res.status}).`);
  }

  return json;
};

const postJson = async (url: string, body: unknown, fallback: string) =>
  readJson(
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    fallback,
  );

export const fetchEmailPatternSummary = async (): Promise<EmailPatternSummary> =>
  readJson(
    await fetch(`${BASE}/summary?clientId=${adminClientId()}`),
    "The email pattern summary could not be loaded",
  );

export const fetchEmailPatternDomains = async (
  search: string,
  page: number,
  pageSize = 50,
): Promise<{ total: number; domains: EmailPatternDomainRow[] }> => {
  const params = new URLSearchParams({
    clientId: String(adminClientId()),
    page: String(page),
    pageSize: String(pageSize),
  });

  if (search.trim()) params.set("search", search.trim());

  const json = await readJson(
    await fetch(`${BASE}/domains?${params.toString()}`),
    "The domains could not be loaded",
  );

  return {
    total: Number(json?.total ?? 0),
    domains: Array.isArray(json?.domains) ? json.domains : [],
  };
};

export const fetchEmailPatternDomain = async (id: number): Promise<EmailPatternDomainDetail> =>
  readJson(
    await fetch(`${BASE}/domains/${id}?clientId=${adminClientId()}`),
    "The domain could not be loaded",
  );

export const setEmailPatternOverride = async (id: number, template: string | null) =>
  postJson(
    `${BASE}/domains/${id}/override`,
    { clientId: adminClientId(), template },
    "The override could not be saved",
  );

export const setEmailPatternBlocked = async (id: number, blocked: boolean) =>
  postJson(
    `${BASE}/domains/${id}/block`,
    { clientId: adminClientId(), blocked },
    "The domain could not be updated",
  );

export const forgetEmailPatternDomain = async (id: number) =>
  postJson(
    `${BASE}/domains/${id}/forget`,
    { clientId: adminClientId() },
    "The domain's evidence could not be cleared",
  );

export const previewEmailPattern = async (input: {
  firstName?: string;
  lastName?: string;
  fullName?: string;
  domain?: string;
  website?: string;
  companyName?: string;
  location?: string;
}): Promise<EmailPatternResolution> => {
  const params = new URLSearchParams({ clientId: String(adminClientId()) });

  Object.entries(input).forEach(([key, value]) => {
    if (value && value.trim()) params.set(key, value.trim());
  });

  const json = await readJson(
    await fetch(`${BASE}/preview?${params.toString()}`),
    "The preview could not be run",
  );

  return json.resolution;
};

export const runEmailPatternBackfillPage = async (
  source: BackfillSource,
  afterId: number,
  batchSize = 500,
): Promise<{ examined: number; learned: number; nextCursor: number | null }> => {
  const json = await postJson(
    `${BASE}/backfill`,
    { clientId: adminClientId(), source, afterId, batchSize },
    "The backfill could not run",
  );

  return {
    examined: Number(json?.examined ?? 0),
    learned: Number(json?.learned ?? 0),
    nextCursor: json?.nextCursor ?? null,
  };
};

export const runEmailPatternJobs = async () =>
  postJson(`${BASE}/run-jobs`, { clientId: adminClientId() }, "The jobs could not run");
