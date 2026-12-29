import React, { useMemo, useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import API_BASE_URL from "../../config";
import DashboardWorkspaces from "./DashboardWorkspaces";
import FavoriteContactStar, { FAVORITES_CHANGED_EVENT } from "../common/FavoriteContactStar";
import FavoriteCollectionStar, { COLLECTION_FAVORITES_CHANGED, fetchFavoriteCollections } from "../common/FavoriteCollectionStar";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip,
  ResponsiveContainer, CartesianGrid,
} from "recharts";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faPlayCircle,
  faCheck,
  faCircleQuestion,
} from "@fortawesome/free-solid-svg-icons";

import CreateATemplete from "../../assets/images/Dashboard-blueprint.jpg";
import ImportContact from "../../assets/images/Dashboard-contact.jpg";
import CreateACampaign from "../../assets/images/Dashboard-campgain.jpg";
import GenerateEmail from "../../assets/images/Dashboard-kraft-email.jpg";


/* ------------------------------------------------------------------
   Types
------------------------------------------------------------------- */

type StepStatus = "done" | "active" | "todo" | "optional";

interface OnboardingStep {
  id: string;
  n: string | number;
  title: string;
  time: string;
  status: StepStatus;
  body: string;
  cta: string;
  ctaPath?: string;
  /** CTA shown instead of `cta` once the step is complete. */
  doneCta?: string;
  doneCtaPath?: string;
  illustration?: string;
  videoSrc?: string;
  tipsUrl?: string;
}

interface KpiTileData {
  label: string;
  value: string;
  delta: string;
  deltaPos?: boolean;
  series: number[];
  color?: string;
  valueColor?: string;
  onClick?: () => void;
}


interface ContactApiRow {
  id: number;
  dataFileId: number;
  full_name: string;
  email: string;
  company_name: string;
  job_title: string;
  country_or_address: string;
  updated_at: string | null;
  email_sent_at: string | null;
  unsubscribe: string;
}

interface DashboardSummary {
  totalContacts: number;
  emailsGenerated: number;
  emailsSent: number;
  sendRate: number;
  kraftRate: number;
  chartData: { label: string; gen: number; sent: number }[];
}

interface ContactListResponse {
  contacts?: ContactApiRow[];
  hasNextPage?: boolean;
}

interface DashboardList {
  id: number;
  name: string;
  contactCount: number;
  isWebsiteContactList: boolean;
}

interface DashboardView {
  id: number;
  name: string;
  description?: string;
}

interface RecentUnsubscribe {
  email: string;
  name?: string;
  company?: string;
  createdAt: string;
}

interface RecentMailEvent {
  email?: string;
  name?: string;
  detail?: string;
  date?: string;
}

const getDashboardJson = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load dashboard data");
  return response.json();
};

export interface DashboardProps {
  /** Override automatic detection: if you know setup is complete, pass true. */
  setupComplete?: boolean;
  /** First name used in the welcome line. */
  firstName?: string;
  /** Client/user ID used for API step-completion checks. */
  clientId?: number | string;
  /** Onboarding step statuses keyed by step id (blueprint/contacts/campaign/kraft/schedule). */
  stepStatus?: Partial<Record<string, StepStatus>>;
  unreadEmailCount?: number;
  /** KPI numbers — pass real values once available. */
  kpis?: {
    totalContacts?: string;
    emailsGenerated?: string;
    emailsSent?: string;
    replies?: string;
  };
}

/* ------------------------------------------------------------------
   Constants
------------------------------------------------------------------- */

const BRAND = "#3f9f42";

/* ------------------------------------------------------------------
   Onboarding view helpers
------------------------------------------------------------------- */

const buildSteps = (
  override: Partial<Record<string, StepStatus>> | undefined
): OnboardingStep[] => {
  const base: OnboardingStep[] = [
    {
      id: "contacts",
      n: 1,
      title: "Import contacts",
      time: "5 minutes",
      status: "active",
      body: "Add your contacts. Import from a spreadsheet, and the columns will be mapped automatically. You can also add them individually. You'll need contacts to send your beautifully personalized emails to.",
      cta: "Import contacts",
      ctaPath: "/main?tab=DataCampaigns&subtab=List",
      doneCta: "View contacts",
      doneCtaPath: "/main?tab=DataCampaigns&subtab=List",
      illustration: ImportContact,
      videoSrc: "https://www.youtube.com/embed/tO7r20HDjUo",
      tipsUrl: "https://www.pitchkraft.ai/contacts",
    },
    {
      id: "blueprint",
      n: 2,
      title: "Create a blueprint",
      time: "10 minutes",
      status: "todo",
      body: "Similar to a template, but so much more. A blueprint is the recipe to personalize the emails in a campaign. This is the most important part of the process but only takes 10 minutes. PitchKraft will talk you through it.",
      cta: "Create blueprint",
      ctaPath: "/main?tab=TestTemplate",
      illustration: CreateATemplete,
      videoSrc: "https://www.youtube.com/embed/eVNMhPXB3eU",
      tipsUrl: "https://www.pitchkraft.ai/blueprints",
    },
    {
      id: "campaign",
      n: 3,
      title: "Create a campaign",
      time: "1 minute",
      status: "todo",
      body: "Connect your blueprint and contacts to form an email campaign. This takes a minute at most.",
      cta: "New campaign",
      ctaPath: "/main?tab=Campaigns",
      illustration: CreateACampaign,
      videoSrc: "https://www.youtube.com/embed/A9v62GRIXfs",
      tipsUrl: "https://www.pitchkraft.ai/campaigns",
    },
    {
      id: "kraft",
      n: 4,
      title: "Kraft emails",
      time: "5 minutes",
      status: "todo",
      body: "This is where the magic happens. You've done all the work now, so all you have to do is click the 'Kraft emails' button and watch the emails being krafted, one-by-one, hypnotically. Prepare to be amazed.",
      cta: "Kraft emails",
      ctaPath: "/main?tab=Output",
      illustration: GenerateEmail,
      videoSrc: "https://www.youtube.com/embed/yvtSIWUBnFg",
      tipsUrl: "https://www.pitchkraft.ai/kraft-email/",
    },
  ];

  if (!override) return base;
  return base.map((s) => (override[s.id] ? { ...s, status: override[s.id]! } : s));
};

const ProgressBar: React.FC<{ pct: number }> = ({ pct }) => (
  <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
    <div
      className="h-full rounded-full transition-all duration-500"
      style={{ width: `${pct}%`, background: BRAND }}
    />
  </div>
);

const StepRow: React.FC<{
  step: OnboardingStep;
  active: boolean;
  onClick: () => void;
}> = ({ step, active, onClick }) => {
  const isDone = step.status === "done";

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left flex items-center justify-between gap-3 rounded-xl px-4 py-3.5 border transition
        ${
          active
            ? "border-[#3f9f42] bg-[#f1f8f2]"
            : "border-gray-200 bg-white hover:border-gray-300"
        }`}
      style={
        active
          ? { boxShadow: "0 0 0 1px #3f9f42, 0 4px 12px rgba(63,159,66,0.18)" }
          : undefined
      }
    >
      <div className="flex items-center gap-3 min-w-0">
        <span
          className={`shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-[15px] font-semibold
            ${
              isDone
                ? "text-white"
                : active
                ? "bg-white text-[#3f9f42] border-2 border-[#3f9f42]"
                : "bg-white border border-gray-200 text-gray-600"
            }`}
          style={isDone ? { background: BRAND } : undefined}
        >
          {isDone ? (
            <FontAwesomeIcon icon={faCheck} className="text-[14px]" />
          ) : (
            step.n
          )}
        </span>
        <div className="min-w-0">
          <div className="text-[16px] font-semibold text-gray-900 truncate">
            {step.title}
          </div>
          <div
            className={`text-[13px] mt-0.5 ${isDone ? "font-medium" : "text-gray-500"}`}
            style={isDone ? { color: BRAND } : undefined}
          >
            {isDone ? "Done" : step.time}
          </div>
        </div>
      </div>
      {!isDone && (
        <span
          className={`shrink-0 text-[13px] font-medium px-2.5 py-1 rounded-full
            ${active ? "bg-[#e2f1e3] text-[#3f9f42]" : "bg-gray-50 text-gray-500"}`}
        >
          {step.time}
        </span>
      )}
    </button>
  );
};

/** Convert a YouTube embed URL to a regular watch URL for opening in a new tab. */
const toYouTubeWatchUrl = (embedUrl: string): string =>
  embedUrl.replace("/embed/", "/watch?v=");

const HelpAndTipsLink: React.FC<{ href: string }> = ({ href }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="text-[14px] text-gray-500 hover:text-[#3f9f42] flex items-center gap-1.5 whitespace-nowrap"
  >
    <FontAwesomeIcon
      icon={faCircleQuestion}
      className="text-[17px]"
      style={{ color: BRAND }}
    />
    Help and tips
  </a>
);

/**
 * The contact Lists screen keeps the last opened list detail mounted, so a plain
 * navigate() to the lists subtab can land on that detail instead of the grid.
 * The ?t= token is what ContactList watches to reset back to the grid.
 */
const withNavToken = (path: string) =>
  path.includes("subtab=List") && !path.includes("dataFileId=")
    ? `${path}&t=${Date.now()}`
    : path;

const StepDetail: React.FC<{
  step: OnboardingStep;
}> = ({ step }) => {
  const navigate = useNavigate();
  const isDone = step.status === "done";
  const ctaLabel = isDone && step.doneCta ? step.doneCta : step.cta;
  const ctaPath = isDone && step.doneCta ? step.doneCtaPath : step.ctaPath;
  return (
    <div className="h-full rounded-2xl border border-gray-200 bg-white p-7 flex items-center gap-6 relative overflow-hidden max-lg:flex-col max-lg:items-stretch max-sm:p-4 max-sm:gap-5">
      <div aria-hidden className="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-[#f1f8f2]" />
      <div aria-hidden className="absolute bottom-6 right-12 w-3 h-3 rounded-full bg-[#52b056]/30" />
      <div aria-hidden className="absolute top-12 left-6 w-2 h-2 rounded-full bg-[#52b056]/30" />

      <div className="flex-1 min-w-0 relative z-10">
        <div className="text-[26px] font-bold text-gray-900 leading-tight max-sm:text-xl">
          {step.title}
        </div>
        <div className="text-[14px] font-medium text-gray-500 mt-1">
          {step.time}
        </div>
        <p className="text-[16px] text-gray-600 mt-3 leading-relaxed max-w-[46ch] max-sm:text-sm">
          {step.body}
        </p>
        <div className="flex items-center gap-4 mt-6 max-sm:flex-wrap max-sm:gap-y-3">
          <button
            type="button"
            onClick={() => ctaPath && navigate(withNavToken(ctaPath))}
            disabled={!ctaPath}
            className={`h-11 px-5 rounded-lg text-[15px] font-semibold border transition
              ${ctaPath ? "hover:bg-[var(--btn-default-bg-hover)]" : "opacity-60 cursor-not-allowed"}`}
            style={{
              background: "var(--btn-default-bg)",
              color: "var(--btn-default-fg)",
              borderColor: "var(--btn-default-border)",
            }}
          >
            {ctaLabel}
          </button>
          {step.videoSrc && (
            <a
              href={toYouTubeWatchUrl(step.videoSrc)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[14px] text-gray-500 hover:text-gray-700 flex items-center gap-1.5"
            >
              <FontAwesomeIcon
                icon={faPlayCircle}
                className="text-[17px]"
                style={{ color: BRAND }}
              />
              Watch intro
            </a>
          )}
          {step.tipsUrl && <HelpAndTipsLink href={step.tipsUrl} />}
        </div>
      </div>

      {step.illustration && (
        <div className="w-[340px] shrink-0 relative z-10 flex items-center justify-center max-lg:w-full">
          <div className="w-[320px] h-[260px] rounded-2xl bg-[#f1f8f2] overflow-hidden flex items-center justify-center max-lg:w-full max-lg:max-w-[420px] max-lg:h-auto max-lg:aspect-[16/10]">
            <img
              src={step.illustration}
              alt={step.title}
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      )}
    </div>
  );
};

const OnboardingView: React.FC<{
  firstName: string;
  stepStatus?: Partial<Record<string, StepStatus>>;
}> = ({ firstName, stepStatus }) => {
  const steps = useMemo(() => buildSteps(stepStatus), [stepStatus]);
  const firstActive = steps.find((s) => s.status === "active") || steps[0];
  const [activeId, setActiveId] = useState<string>(firstActive.id);

  const active = steps.find((s) => s.id === activeId) || firstActive;
  const required = steps.filter((s) => s.status !== "optional");
  const completed = required.filter((s) => s.status === "done").length;
  const pct = required.length ? Math.round((completed / required.length) * 100) : 0;

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-7 shadow-[0_1px_3px_rgba(16,24,40,0.06)] max-sm:p-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-[32px] font-bold text-gray-900 tracking-tight max-sm:text-2xl max-sm:leading-tight max-sm:break-words">
            Welcome to PitchKraft{firstName !== "there" ? `, ${firstName}` : ""}!
          </h1>
          <p className="text-[16px] text-gray-600 mt-1.5">
            {pct === 0
              ? "You're on your way to running your first successful campaign."
              : `You're ${pct}% closer to running your first successful campaign.`}
          </p>
          <div className="flex items-center gap-3 mt-5 max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
            <span className="text-[15px] font-medium text-gray-600 whitespace-nowrap tabular-nums">
              {completed} of {required.length} complete
            </span>
            <ProgressBar pct={pct} />
          </div>
        </div>
        <HelpAndTipsLink href="https://www.pitchkraft.ai/getting-started/" />
      </div>

      <div className="grid grid-cols-12 gap-6 mt-7 max-sm:gap-4 max-sm:mt-6">
        <div className="col-span-12 lg:col-span-5 flex flex-col gap-2.5">
          {steps.map((s) => (
            <StepRow
              key={s.id}
              step={s}
              active={s.id === activeId}
              onClick={() => setActiveId(s.id)}
            />
          ))}
        </div>
        <div className="col-span-12 lg:col-span-7">
          <StepDetail step={active} />
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------
   Post-onboarding view (K1 — KPI tiles + sparklines + activity)
------------------------------------------------------------------- */

const Sparkline: React.FC<{
  data: number[];
  w?: number;
  h?: number;
  color?: string;
}> = ({ data, w = 120, h = 52, color = BRAND }) => {
  const id = useMemo(() => "spk-" + Math.random().toString(36).slice(2, 8), []);
  const max = Math.max(...data);
  const min = Math.min(...data);
  const sx = w / (data.length - 1);
  const sy = (v: number) => h - 6 - ((v - min) / (max - min || 1)) * (h - 12);
  const pts = data.map((v, i) => [i * sx, sy(v)] as [number, number]);
  const path = pts.reduce((acc, [x, y], i) => {
    if (i === 0) return `M ${x} ${y}`;
    const [px, py] = pts[i - 1];
    return `${acc} Q ${px} ${py} ${(px + x) / 2} ${(py + y) / 2} T ${x} ${y}`;
  }, "");
  const fill = `${path} L ${w} ${h} L 0 ${h} Z`;
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className="overflow-visible max-sm:w-full max-sm:max-w-[120px] max-sm:min-w-0">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={fill} fill={`url(#${id})`} />
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last[0]} cy={last[1]} r={3} fill={color} stroke="#fff" strokeWidth={1.5} />
    </svg>
  );
};

const KpiTile: React.FC<KpiTileData> = ({ label, value, series, color, valueColor, onClick }) => {
  const clickable = typeof onClick === "function";
  return (
    <div
      onClick={onClick}
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick!();
              }
            }
          : undefined
      }
      title={clickable ? `View ${label.toLowerCase()}` : undefined}
      className={`grid grid-rows-[1fr_52px] rounded-2xl border border-gray-200 bg-white p-5 transition hover:shadow-md max-sm:min-w-0 max-sm:p-4 ${
        clickable
          ? "cursor-pointer hover:border-[#3f9f42] focus:outline-none focus:ring-2 focus:ring-[#3f9f42]/40"
          : ""
      }`}
    >
      <div className="text-[12px] font-medium text-gray-400 uppercase tracking-wider">
        {label}
      </div>
      <div className="flex items-end justify-between gap-3 max-sm:gap-2 max-sm:overflow-hidden">
        <div className={`text-[30px] font-bold leading-none tabular-nums tracking-tight max-sm:shrink-0 max-sm:text-2xl ${valueColor ?? "text-gray-900"}`}>
          {value}
        </div>
        {series.length > 0 && <Sparkline data={series} color={color} />}
      </div>
    </div>
  );
};

const NonZeroChartDot = (props: any): React.ReactElement<SVGElement> => {
  const { cx, cy, stroke, value } = props;
  if (!Number(value) || cx == null || cy == null) return <g />;
  return <circle cx={cx} cy={cy} r={3.5} fill={stroke} stroke="#fff" strokeWidth={1.5} />;
};

const DualLineAreaChart: React.FC<{
  data: { label: string; gen: number; sent: number }[];
}> = ({ data }) => {
  if (!data.length) return (
    <div className="w-full h-full flex items-center justify-center text-[12px] text-gray-400">
      No data for this period
    </div>
  );
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 4 }}>
        <defs>
          <linearGradient id="dgGen" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#3b82f6" stopOpacity={0.18} />
            <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="dgSent" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#3f9f42" stopOpacity={0.22} />
            <stop offset="95%" stopColor="#3f9f42" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#f0f4f8" />
        <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} allowDecimals={false} />
        <Tooltip
          contentStyle={{ borderRadius: 10, border: "1px solid #e2e8f0", boxShadow: "0 4px 16px rgba(0,0,0,0.10)", fontSize: 12 }}
          formatter={(value: number, name: string) => [value, name === "gen" ? "Krafted" : "Sent"]}
        />
        <Area type="monotone" dataKey="gen"  name="gen"  stroke="#3b82f6" strokeWidth={2} fill="url(#dgGen)"  dot={NonZeroChartDot} activeDot={{ r: 5 }} />
        <Area type="monotone" dataKey="sent" name="sent" stroke="#3f9f42" strokeWidth={2} fill="url(#dgSent)" dot={NonZeroChartDot} activeDot={{ r: 5 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
};

const PAGE_SIZE = 8;
const emptyDashboardSummary: DashboardSummary = {
  totalContacts: 0,
  emailsGenerated: 0,
  emailsSent: 0,
  sendRate: 0,
  kraftRate: 0,
  chartData: [],
};

type DateRange = "1d" | "24h" | "yesterday" | "7d" | "30d" | "all";

const DATE_RANGE_LABELS: Record<DateRange, string> = {
  "1d": "Today",
  "24h": "Last 24 hours",
  "yesterday": "Yesterday",
  "7d": "Last 7 days",
  "30d": "Last month",
  "all": "All time",
};

const ContactStatusBadge: React.FC<{ row: ContactApiRow }> = ({ row }) => {
  if (row.email_sent_at)
    return (
      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#e2f1e3] text-[#3f9f42]">
        Sent
      </span>
    );
  if (row.updated_at)
    return (
      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#e8f0fe] text-[#3b82f6]">
        Krafted
      </span>
    );
  return (
    <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">
      Pending
    </span>
  );
};

const DashboardContactsCard: React.FC<{
  clientId: number | string;
  refreshKey: number;
}> = ({ clientId, refreshKey }) => {
  const [favoritesOnly, setFavoritesOnly] = useState(true);
  const [contacts, setContacts] = useState<ContactApiRow[]>([]);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [favoriteRefresh, setFavoriteRefresh] = useState(0);
  const [sort, setSort] = useState<{ key: string; direction: "asc" | "desc" }>({ key: "full_name", direction: "asc" });
  const sortColumn = (key: string) => {
    setSort((current) => ({ key, direction: current.key === key && current.direction === "asc" ? "desc" : "asc" }));
    setPage(1);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({
        clientId: String(clientId),
        pageNumber: String(page),
        pageSize: String(PAGE_SIZE),
        favoritesOnly: String(favoritesOnly),
        sortBy: sort.key,
        sortDirection: sort.direction,
      });
      if (search.trim()) params.set("search", search.trim());
      try {
        const response = await fetch(`${API_BASE_URL}/api/Crm/dashboard-contacts?${params}`);
        if (!response.ok) throw new Error("Could not load contacts");
        const data: ContactListResponse = await response.json();
        if (!cancelled) {
          setContacts(Array.isArray(data.contacts) ? data.contacts : []);
          setHasNextPage(Boolean(data.hasNextPage));
        }
      } catch {
        if (!cancelled) {
          setContacts([]);
          setHasNextPage(false);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, search.trim() ? 300 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [clientId, favoritesOnly, page, search, sort, refreshKey, favoriteRefresh]);

  useEffect(() => {
    if (!favoritesOnly) return;
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ clientId: string; changed: boolean }>).detail;
      if (detail?.changed && detail.clientId === String(clientId)) {
        if (page !== 1) setPage(1);
        else setFavoriteRefresh((value) => value + 1);
      }
    };
    window.addEventListener(FAVORITES_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(FAVORITES_CHANGED_EVENT, onChanged);
  }, [clientId, favoritesOnly, page]);

  return (
    <section className="min-w-0 rounded-2xl border border-gray-200 bg-white p-5 max-sm:p-4">
      <div className="flex items-center justify-between gap-3 max-sm:flex-wrap">
        <div>
          <div className="flex items-center gap-4 text-[15px] font-semibold" role="tablist" aria-label="Dashboard contacts">
            <button type="button" role="tab" aria-selected={favoritesOnly} onClick={() => { setContacts([]); setFavoritesOnly(true); setPage(1); }}
              className={favoritesOnly ? "border-b-2 border-[#3f9f42] text-[#3f9f42]" : "text-gray-500"}>Favorites</button>
            <button type="button" role="tab" aria-selected={!favoritesOnly} onClick={() => { setContacts([]); setFavoritesOnly(false); setPage(1); }}
              className={!favoritesOnly ? "border-b-2 border-[#3f9f42] text-[#3f9f42]" : "text-gray-500"}>All contacts</button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-gray-500">Page {page}</span>
            {(page > 1 || hasNextPage) && <>
              <button type="button" disabled={page === 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">Prev</button>
              <button type="button" disabled={!hasNextPage || loading} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">Next</button>
            </>}
          </div>
          {loading && <span className="text-xs text-gray-500" role="status">Loading...</span>}
          <input type="search" value={search} placeholder="Search contacts..."
            onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            className="h-9 w-44 max-w-full rounded-lg border border-gray-200 px-3 text-xs focus:border-[#3f9f42] focus:outline-none" />
        </div>
      </div>
      <div className="mt-4 min-h-[160px] overflow-x-auto rounded-xl border border-gray-100">
        <table className="w-full min-w-[820px] text-left text-xs">
          <thead className="border-b border-gray-100 text-[10px] uppercase tracking-wide text-gray-400">
            <tr>{([
              ["favorite", "Favorite"], ["full_name", "Name"], ["email", "Email"],
              ["company_name", "Company"], ["job_title", "Job title"],
              ["country_or_address", "Country"], ["status", "Status"],
            ] as const).map(([key, label]) =>
              <th key={key} className={key === "favorite" ? "py-2 pl-2" : undefined} aria-sort={sort.key === key ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>
                <button type="button" onClick={() => sortColumn(key)} className="inline-flex items-center gap-1 hover:text-[#3f9f42]" title={`Sort by ${label}`}>
                  {label}<span aria-hidden="true">{sort.key === key ? (sort.direction === "asc" ? "↑" : "↓") : "↕"}</span>
                </button>
              </th>
            )}</tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {contacts.map((contact) => <tr key={contact.id} className="hover:bg-gray-50">
              <td className="py-2 pl-1"><FavoriteContactStar clientId={clientId} contactId={contact.id} /></td>
              <td className="max-w-[130px] truncate py-2 pr-2">
                <a href={`/#/contact-details/${contact.id}?tab=DataCampaigns&subtab=List&dataFileId=${contact.dataFileId}&clientId=${clientId}`}
                  target="_blank" rel="noopener noreferrer" className="font-medium text-gray-900 hover:text-[#3f9f42] hover:underline">
                  {contact.full_name || "—"}
                </a>
              </td>
              <td className="max-w-[150px] truncate py-2 pr-2 text-gray-600">{contact.email || "—"}</td>
              <td className="max-w-[110px] truncate py-2 pr-2 text-gray-600">{contact.company_name || "—"}</td>
              <td className="max-w-[140px] truncate py-2 pr-2 text-gray-600">{contact.job_title || "—"}</td>
              <td className="py-2 pr-2 text-gray-600">{contact.country_or_address || "—"}</td>
              <td className="py-2 pr-2"><ContactStatusBadge row={contact} /></td>
            </tr>)}
            {loading && contacts.length === 0 && <tr><td colSpan={7} className="py-7 text-center text-gray-400">Loading contacts...</td></tr>}
            {!loading && contacts.length === 0 && <tr><td colSpan={7} className="py-7 text-center text-gray-400">{favoritesOnly ? "No favorite contacts yet" : "No contacts found"}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex items-center justify-end gap-2 text-xs">
        <span className="text-gray-500">Page {page}</span>
        {(page > 1 || hasNextPage) && <>
          <button type="button" disabled={page === 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">Prev</button>
          <button type="button" disabled={!hasNextPage || loading} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-gray-200 px-3 py-1 disabled:opacity-40">Next</button>
        </>}
      </div>
    </section>
  );
};

const PostOnboardingView: React.FC<{
  firstName: string;
  kpis: NonNullable<DashboardProps["kpis"]>;
  clientId?: number | string;
  unreadEmailCount: number;
}> = ({ firstName, kpis, clientId, unreadEmailCount }) => {
  const navigate = useNavigate();
  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummary>(emptyDashboardSummary);
  const [showGraph, setShowGraph] = useState(false);
  const [dashboardLists, setDashboardLists] = useState<DashboardList[]>([]);
  const [websiteFilteredCounts, setWebsiteFilteredCounts] = useState<Record<number, number> | null>(null);
  const [dashboardViews, setDashboardViews] = useState<DashboardView[]>([]);
  const [favoriteListIds, setFavoriteListIds] = useState<number[]>([]);
  const [favoriteViewIds, setFavoriteViewIds] = useState<number[]>([]);
  const [recentUnsubscribed, setRecentUnsubscribed] = useState<RecentUnsubscribe[]>([]);
  const [unsubscribedCount, setUnsubscribedCount] = useState(0);
  const [activityTab, setActivityTab] = useState<"unsubscribe" | "bounce" | "autoReply">("unsubscribe");
  const [recentBounceBack, setRecentBounceBack] = useState<RecentMailEvent[]>([]);
  const [recentAutoReplies, setRecentAutoReplies] = useState<RecentMailEvent[]>([]);
  const [bounceBackCount, setBounceBackCount] = useState(0);
  const [autoReplyCount, setAutoReplyCount] = useState(0);
  const [listsLoading, setListsLoading] = useState(true);
  const [viewsLoading, setViewsLoading] = useState(true);
  const [favoritesLoading, setFavoritesLoading] = useState(true);
  const [unsubscribeLoading, setUnsubscribeLoading] = useState(true);
  const [mailEventsLoading, setMailEventsLoading] = useState(true);
  const [websiteCountsLoading, setWebsiteCountsLoading] = useState(true);
  const [favoriteVersion, setFavoriteVersion] = useState(0);
  const [dateRange, setDateRange] = useState<DateRange>("1d");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const fetchDashboardSummary = () => {
    if (!clientId) return Promise.resolve();
    return fetch(`${API_BASE_URL}/api/Crm/dashboard-summary?clientId=${clientId}&dateRange=${dateRange}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: Partial<DashboardSummary> | null) => {
        setDashboardSummary({
          totalContacts: Number(data?.totalContacts ?? 0),
          emailsGenerated: Number(data?.emailsGenerated ?? 0),
          emailsSent: Number(data?.emailsSent ?? 0),
          sendRate: Number(data?.sendRate ?? 0),
          kraftRate: Number(data?.kraftRate ?? 0),
          chartData: Array.isArray(data?.chartData) ? data.chartData : [],
        });
      })
      .catch(() => {
        setDashboardSummary(emptyDashboardSummary);
      });
  };

  const handleRefresh = () => {
    setRefreshing(true);
    fetchDashboardSummary().finally(() => setRefreshing(false));
    setRefreshKey((value) => value + 1);
  };

  useEffect(() => {
    if (!clientId) return;
    let active = true;
    setListsLoading(true);
    setViewsLoading(true);
    getDashboardJson(`${API_BASE_URL}/api/Crm/datafile-byclientid?clientId=${clientId}`)
      .then((data) => { if (active) setDashboardLists(Array.isArray(data) ? data : []); })
      .catch(() => { if (active) setDashboardLists([]); })
      .finally(() => { if (active) setListsLoading(false); });
    getDashboardJson(`${API_BASE_URL}/api/Crm/views-by-client?clientId=${clientId}`)
      .then((data) => { if (active) setDashboardViews(Array.isArray(data) ? data : []); })
      .catch(() => { if (active) setDashboardViews([]); })
      .finally(() => { if (active) setViewsLoading(false); });
    return () => { active = false; };
  }, [clientId, refreshKey]);

  useEffect(() => {
    if (!clientId) return;
    let active = true;
    setFavoritesLoading(true);
    fetchFavoriteCollections(clientId)
      .then((data) => {
        if (active) {
          setFavoriteListIds(data.listIds || []);
          setFavoriteViewIds(data.viewIds || []);
        }
      })
      .catch(() => { if (active) { setFavoriteListIds([]); setFavoriteViewIds([]); } })
      .finally(() => { if (active) setFavoritesLoading(false); });
    return () => { active = false; };
  }, [clientId, refreshKey, favoriteVersion]);

  useEffect(() => {
    if (!clientId) return;
    let active = true;
    setUnsubscribeLoading(true);
    setMailEventsLoading(true);
    setWebsiteCountsLoading(true);
    setUnsubscribedCount(0);
    setBounceBackCount(0);
    setAutoReplyCount(0);
    setWebsiteFilteredCounts(null);
    getDashboardJson(`${API_BASE_URL}/api/Crm/dashboard-recent-unsubscribed?clientId=${clientId}&dateRange=${dateRange}`)
      .then((data) => { if (active) { setRecentUnsubscribed(data.contacts || []); setUnsubscribedCount(data.totalCount || 0); } })
      .catch(() => { if (active) { setRecentUnsubscribed([]); setUnsubscribedCount(0); } })
      .finally(() => { if (active) setUnsubscribeLoading(false); });
    getDashboardJson(`${API_BASE_URL}/api/Crm/dashboard-recent-mail-events?clientId=${clientId}&dateRange=${dateRange}`)
      .then((data) => {
        if (active) {
          setRecentBounceBack(data.bounceBack || []);
          setRecentAutoReplies(data.autoReplies || []);
          setBounceBackCount(data.bounceBackCount || 0);
          setAutoReplyCount(data.autoReplyCount || 0);
        }
      })
      .catch(() => { if (active) { setRecentBounceBack([]); setRecentAutoReplies([]); setBounceBackCount(0); setAutoReplyCount(0); } })
      .finally(() => { if (active) setMailEventsLoading(false); });
    getDashboardJson(`${API_BASE_URL}/api/Crm/dashboard-website-enquiries?clientId=${clientId}&dateRange=${dateRange}`)
      .then((data) => {
        if (active && Array.isArray(data)) setWebsiteFilteredCounts(Object.fromEntries(
          data.map((item: { dataFileId: number; filteredCount: number }) => [item.dataFileId, item.filteredCount])));
      })
      .catch(() => { if (active) setWebsiteFilteredCounts(null); })
      .finally(() => { if (active) setWebsiteCountsLoading(false); });
    return () => { active = false; };
  }, [clientId, dateRange, refreshKey]);

  useEffect(() => {
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ clientId: string; changed: boolean }>).detail;
      if (detail?.clientId === String(clientId) && detail.changed) setFavoriteVersion((value) => value + 1);
    };
    window.addEventListener(COLLECTION_FAVORITES_CHANGED, onChanged);
    return () => window.removeEventListener(COLLECTION_FAVORITES_CHANGED, onChanged);
  }, [clientId]);

  const openList = (id: number) => navigate(`/main?tab=DataCampaigns&subtab=List&dataFileId=${id}&clientId=${clientId}&t=${Date.now()}`);
  const openView = (id: number) => {
    sessionStorage.setItem(`crm_view_state_${clientId}`, JSON.stringify({ viewId: id, viewMode: "detail", source: "dashboard" }));
    navigate(`/main?tab=DataCampaigns&subtab=View&t=${Date.now()}`);
  };
  const openViews = () => {
    sessionStorage.removeItem(`crm_view_state_${clientId}`);
    navigate(`/main?tab=DataCampaigns&subtab=View&t=${Date.now()}`);
  };

  useEffect(() => {
    if (!clientId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    fetchDashboardSummary().finally(() => setLoading(false));
  }, [clientId, dateRange]);

  const chartData = dashboardSummary.chartData;
  const emailsGeneratedCount = dashboardSummary.emailsGenerated;
  const emailsSentCount = dashboardSummary.emailsSent;

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return "Good morning";
    if (h < 18) return "Good afternoon";
    return "Good evening";
  })();

  const kraftRate = dashboardSummary.kraftRate;
  const sendRate = dashboardSummary.sendRate;
  const totalContactsCount = dashboardSummary.totalContacts;
  const generatedSeries = chartData.length > 0 ? chartData.map((point) => point.gen) : [0, 0, 0, 0, 0, 0, 0];
  const sentSeries = chartData.length > 0 ? chartData.map((point) => point.sent) : [0, 0, 0, 0, 0, 0, 0];

  const tiles: KpiTileData[] = [
    {
      label: "Unread emails",
      value: unreadEmailCount.toLocaleString(),
      valueColor: unreadEmailCount > 0 ? "text-red-600" : undefined,
      delta: "",
      series: [],
      onClick: () => navigate("/main?tab=Mail&mailSubTab=Inbox"),
    },
    {
      label: "Total contacts",
      value: kpis.totalContacts ?? (totalContactsCount > 0 ? totalContactsCount.toLocaleString() : "—"),
      delta: "",
      series: [120, 132, 128, 145, 160, 178, 196],
      color: "#111827",
      onClick: () => navigate("/main?tab=DataCampaigns&subtab=List&dataFileId=-1"),
    },
    {
      label: "Emails krafted",
      value: kpis.emailsGenerated ?? (totalContactsCount > 0 ? emailsGeneratedCount.toLocaleString() : "—"),
      delta: "",
      series: generatedSeries,
      color: "#3b82f6",
    },
    {
      label: "Emails sent",
      value: kpis.emailsSent ?? (totalContactsCount > 0 ? emailsSentCount.toLocaleString() : "—"),
      delta: "",
      series: sentSeries,
      color: BRAND,
      onClick: () => navigate("/main?tab=Mail&mailSubTab=Dashboard"),
    },
    {
      label: "Send rate",
      value: totalContactsCount > 0 ? `${sendRate}%` : "—",
      delta: "",
      series: [15, 22, 30, 40, 50, 58, sendRate],
      color: BRAND,
    },
    {
      label: "Kraft rate",
      value: totalContactsCount > 0 ? `${kraftRate}%` : "—",
      delta: "",
      series: [10, 18, 24, 30, 38, 42, kraftRate],
      color: "#3b82f6",
    },
  ];

  return (
    <div className="flex flex-col gap-5 max-sm:gap-4 max-sm:min-w-0">
      {/* Greeting */}
      <div className="flex items-end justify-between gap-4 flex-wrap max-sm:flex-col max-sm:items-stretch">
        <div className="max-sm:min-w-0">
          <h1 className="text-[26px] font-bold text-gray-900 tracking-tight max-sm:text-xl max-sm:leading-tight max-sm:break-words">
            {greeting}{firstName !== "there" ? `, ${firstName}` : ""}
          </h1>
          <p className="text-[14px] text-gray-600 mt-1">
            Here's how PitchKraft is  performing.
          </p>
        </div>
        <div className="flex items-center gap-2 max-sm:flex-wrap">
          <HelpAndTipsLink href="https://www.pitchkraft.ai/getting-started/" />
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="h-9 w-9 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            title="Refresh dashboard"
          >
            <svg 
              width="16" 
              height="16" 
              viewBox="0 0 16 16" 
              fill="#3f9f42"
              className={refreshing ? "animate-spin" : ""}
            >
              <path d="M8 1.5A6.5 6.5 0 001.5 8a.75.75 0 01-1.5 0A8 8 0 0113.5 2.19V1.25a.75.75 0 011.5 0v3a.75.75 0 01-.75.75h-3a.75.75 0 010-1.5h1.44A6.479 6.479 0 008 1.5zm7.25 5.75a.75.75 0 01.75.75A8 8 0 012.5 13.81v.94a.75.75 0 01-1.5 0v-3a.75.75 0 01.75-.75h3a.75.75 0 010 1.5H3.31A6.5 6.5 0 0014.5 8a.75.75 0 01.75-.75z"/>
            </svg>
          </button>
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#3f9f42] bg-white border border-[#cfecd6] px-2.5 py-1 rounded-full">
            <FontAwesomeIcon icon={faCheck} className="text-[10px]" /> Setup complete
          </span>
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value as DateRange)}
            className="h-9 px-3 rounded-lg border border-gray-200 text-[13px] font-medium text-gray-600 bg-white hover:bg-gray-50 cursor-pointer focus:outline-none focus:border-[#3f9f42] max-sm:min-w-0 max-sm:max-w-full"
          >
            {(Object.keys(DATE_RANGE_LABELS) as DateRange[]).map((k) => (
              <option key={k} value={k}>{DATE_RANGE_LABELS[k]}</option>
            ))}
          </select>
        </div>
      </div>

      <DashboardWorkspaces />

      {/* KPI tiles */}
      <div className="grid grid-cols-[minmax(90px,0.5fr)_repeat(5,minmax(180px,1fr))] gap-4 overflow-x-auto pb-2">
        {tiles.map((t) => loading && t.label !== "Unread emails" ? (
          <div key={t.label} className="rounded-2xl border border-gray-200 bg-white p-5" role="status" aria-label={`Loading ${t.label}`}>
            <div className="text-[12px] font-medium uppercase text-gray-400">{t.label}</div>
            <div className="mt-3 h-8 w-20 animate-pulse rounded-md bg-gray-100" />
          </div>
        ) : <KpiTile key={t.label} {...t} />)}
      </div>

      <div className="flex justify-end">
        <button type="button" onClick={() => setShowGraph((current) => !current)}
          className="rounded-lg border border-[#3f9f42] px-4 py-2 text-[13px] font-medium text-[#2f7a33] hover:bg-[#f2faf3]">
          {showGraph ? "Switch to cards" : "Switch to graph"}
        </button>
      </div>

      {showGraph ? <div className="rounded-2xl border border-gray-200 bg-white p-5 max-sm:p-4 max-sm:min-w-0">
        <div className="flex items-center justify-between max-sm:flex-col max-sm:items-stretch max-sm:gap-3">
          <div>
            <div className="text-[15px] font-semibold text-gray-900">
              Emails krafted vs sent
            </div>
            <div className="text-[12px] text-gray-500 mt-0.5">{DATE_RANGE_LABELS[dateRange]}</div>
          </div>
          <div className="flex items-center gap-4 text-[12px] text-gray-600 max-sm:flex-wrap max-sm:gap-y-2">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#3b82f6]" /> Krafted
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ background: BRAND }} />{" "}
              Sent
            </span>
            <HelpAndTipsLink href="https://www.pitchkraft.ai/mail" />
          </div>
        </div>
        <div className="mt-3 h-[220px] max-sm:h-[200px] max-sm:min-w-0">
          {loading ? <div className="flex h-full items-center justify-center text-xs text-gray-500" role="status">Loading graph...</div> : <DualLineAreaChart data={chartData} />}
        </div>
      </div> : <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <section className="rounded-xl border border-gray-200 bg-white min-h-[175px]">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-gray-900"><span className="text-amber-500">★</span> Favorite lists</h2>
            <button type="button" className="text-xs font-medium text-[#2f7a33]" onClick={() => navigate(`/main?tab=DataCampaigns&subtab=List&category=all&t=${Date.now()}`)}>View all</button>
          </div>
          <div className="max-h-56 overflow-y-auto p-3">
            {listsLoading || favoritesLoading ? <p className="px-2 py-3 text-xs text-gray-500" role="status">Loading favorite lists...</p> : dashboardLists.filter((list) => favoriteListIds.includes(list.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })).map((list) =>
              <div key={list.id} className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-gray-50">
                {clientId && <FavoriteCollectionStar clientId={clientId} itemType="list" itemId={list.id} />}
                <button type="button" onClick={() => openList(list.id)} className="min-w-0 flex-1 truncate text-left text-sm font-medium text-gray-800">{list.name}</button>
                <span className="shrink-0 text-xs text-gray-500">{list.contactCount ?? 0}</span>
              </div>)}
            {!listsLoading && !favoritesLoading && !dashboardLists.some((list) => favoriteListIds.includes(list.id)) && <p className="px-2 py-3 text-xs text-gray-500">Star a list to see it here.</p>}
          </div>
        </section>
        <section className="rounded-xl border border-gray-200 bg-white min-h-[175px]">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-gray-900"><span className="text-amber-500">★</span> Favorite views</h2>
            <button type="button" className="text-xs font-medium text-[#2f7a33]" onClick={openViews}>View all</button>
          </div>
          <div className="max-h-56 overflow-y-auto p-3">
            {viewsLoading || favoritesLoading ? <p className="px-2 py-3 text-xs text-gray-500" role="status">Loading favorite views...</p> : dashboardViews.filter((view) => favoriteViewIds.includes(view.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })).map((view) =>
              <div key={view.id} className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-gray-50">
                {clientId && <FavoriteCollectionStar clientId={clientId} itemType="view" itemId={view.id} />}
                <button type="button" onClick={() => openView(view.id)} className="min-w-0 flex-1 truncate text-left text-sm font-medium text-gray-800">{view.name}</button>
              </div>)}
            {!viewsLoading && !favoritesLoading && !dashboardViews.some((view) => favoriteViewIds.includes(view.id)) && <p className="px-2 py-3 text-xs text-gray-500">Star a view to see it here.</p>}
          </div>
        </section>
        <section className="rounded-xl border border-gray-200 bg-white min-h-[175px]">
          <div className="flex items-center justify-between gap-1 border-b border-gray-100 px-2">
            <h2 className="sr-only">Contact and mail activity</h2>
            <div className="grid min-w-0 flex-1 grid-cols-3 gap-0.5" role="tablist" aria-label="Contact and mail activity">
              {([ ["unsubscribe", "Unsubscribes"], ["bounce", "Bounce Backs"], ["autoReply", "Auto replies"] ] as const).map(([key, label]) =>
                <button key={key} type="button" role="tab" aria-selected={activityTab === key}
                  onClick={() => setActivityTab(key)}
                  className={`flex min-w-0 flex-wrap items-center justify-center gap-x-1 px-0.5 py-2 text-[11px] font-semibold ${activityTab === key ? "border-b-2 border-[#3f9f42] text-[#2f7a33]" : "text-gray-500 hover:text-gray-800"}`}>
                  <span className="whitespace-nowrap">{label}</span>
                  <span>({key === "unsubscribe" ? unsubscribedCount : key === "bounce" ? bounceBackCount : autoReplyCount})</span>
                </button>)}
            </div>
            <button type="button" className="shrink-0 px-1 text-sm font-semibold text-[#2f7a33]" title={activityTab === "unsubscribe" ? "Go to view" : "Go to mail"} aria-label={activityTab === "unsubscribe" ? "Go to view" : "Go to mail"} onClick={() => activityTab === "unsubscribe" ? openView(-2) : navigate(`/main?tab=Mail&mailSubTab=Dashboard&mailDashboardTab=Details&mailDateRange=${dateRange}&mailActivity=${activityTab}`)}>›</button>
          </div>
          <div className="p-3">
            <p className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wide text-gray-500">Recently {activityTab === "unsubscribe" ? "unsubscribed" : activityTab === "bounce" ? "bounced" : "auto replied"}</p>
            {(activityTab === "unsubscribe" ? unsubscribeLoading : mailEventsLoading) && <p className="px-2 py-3 text-xs text-gray-500" role="status">Loading {activityTab === "unsubscribe" ? "unsubscribed contacts" : activityTab === "bounce" ? "bounce backs" : "auto replies"}...</p>}
            {activityTab === "unsubscribe" && !unsubscribeLoading && recentUnsubscribed.map((contact, index) =>
              <button key={`${contact.email}-${index}`} type="button" onClick={() => openView(-2)} className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left hover:bg-gray-50">
                <span className="min-w-0"><strong className="block truncate text-xs text-gray-800">{contact.name || contact.email}</strong><span className="block truncate text-[11px] text-gray-500">{contact.company || contact.email}</span></span>
                <span className="shrink-0 text-[10px] text-gray-400">{new Date(contact.createdAt).toLocaleDateString()}</span>
              </button>)}
            {activityTab === "unsubscribe" && !unsubscribeLoading && recentUnsubscribed.length === 0 && <p className="px-2 py-3 text-xs text-gray-500">No unsubscribed contacts yet.</p>}
            {activityTab !== "unsubscribe" && !mailEventsLoading && (activityTab === "bounce" ? recentBounceBack : recentAutoReplies).map((item, index) =>
              <div key={`${item.email}-${index}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-2">
                <span className="min-w-0"><strong className="block truncate text-xs text-gray-800">{item.name || item.email || "Contact"}</strong><span className="block truncate text-[11px] text-gray-500">{item.detail || item.email || "—"}</span></span>
                {item.date && <span className="shrink-0 text-[10px] text-gray-400">{new Date(item.date).toLocaleDateString()}</span>}
              </div>)}
            {activityTab === "bounce" && !mailEventsLoading && recentBounceBack.length === 0 && <p className="px-2 py-3 text-xs text-gray-500">No bounce backs yet.</p>}
            {activityTab === "autoReply" && !mailEventsLoading && recentAutoReplies.length === 0 && <p className="px-2 py-3 text-xs text-gray-500">No auto replies yet.</p>}
          </div>
        </section>
        <section className="rounded-xl border border-gray-200 bg-white min-h-[150px]">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-gray-900"><span className="text-blue-500">◎</span> Website enquiries</h2>
            <button type="button" className="text-xs font-medium text-[#2f7a33]" onClick={() => navigate(`/main?tab=DataCampaigns&subtab=List&category=website&t=${Date.now()}`)}>All websites</button>
          </div>
          <div className="max-h-56 overflow-y-auto p-3">
            {listsLoading || websiteCountsLoading ? <p className="px-2 py-3 text-xs text-gray-500" role="status">Loading website enquiries...</p> : dashboardLists.filter((list) => list.isWebsiteContactList).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })).map((list) =>
              <button key={list.id} type="button" onClick={() => openList(list.id)} className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-gray-50">
                <span className="truncate text-sm font-medium text-gray-800">{list.name}</span>
                <span className="shrink-0 rounded-full bg-blue-50 px-2 py-1 text-xs text-blue-600">{websiteFilteredCounts === null ? "—" : websiteFilteredCounts[list.id] ?? 0}/{list.contactCount ?? 0} enquiries ›</span>
              </button>)}
            {!listsLoading && !websiteCountsLoading && !dashboardLists.some((list) => list.isWebsiteContactList) && <p className="px-2 py-3 text-xs text-gray-500">No website contact lists yet.</p>}
          </div>
        </section>
      </div>}

      {clientId && <DashboardContactsCard clientId={clientId} refreshKey={refreshKey} />}

    </div>
  );
};

/* ------------------------------------------------------------------
   Exported component
------------------------------------------------------------------- */

export const Dashboard: React.FC<DashboardProps> = ({
  setupComplete,
  firstName,
  clientId,
  unreadEmailCount = 0,
  stepStatus: externalStepStatus,
  kpis,
}) => {
  const [detectedStatus, setDetectedStatus] = useState<
    Partial<Record<string, StepStatus>> | undefined
  >(undefined);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!clientId || typeof setupComplete === "boolean" || externalStepStatus) return;

    let cancelled = false;
    setChecking(true);

    const detect = async () => {
      try {
        const id = clientId;

        const [templatesRes, dataFilesRes, campaignsRes] = await Promise.all([
          fetch(`${API_BASE_URL}/api/CampaignPrompt/templates/${id}`).then((r) =>
            r.ok ? r.json() : []
          ),
          fetch(`${API_BASE_URL}/api/Crm/datafile-byclientid?clientId=${id}`).then((r) =>
            r.ok ? r.json() : []
          ),
          fetch(`${API_BASE_URL}/api/auth/campaigns/client/${id}`).then((r) =>
            r.ok ? r.json() : []
          ),
        ]);

        const templateList = Array.isArray(templatesRes?.templates)
          ? templatesRes.templates
          : Array.isArray(templatesRes)
          ? templatesRes
          : [];
        const blueprintDone = templateList.length > 0;
        const realFiles = Array.isArray(dataFilesRes)
          ? dataFilesRes.filter((f: any) => f.id !== -1 && f.id !== "-1")
          : [];
        const contactsDone = realFiles.length > 0;
        const campaignList = Array.isArray(campaignsRes) ? campaignsRes : [];
        const campaignDone = campaignList.length > 0;
        // Check kraft: dedicated endpoint checks if any contact for this client has been krafted
        let kraftDone = false;
        if (campaignDone) {
          try {
            const kraftRes = await fetch(
              `${API_BASE_URL}/api/Crm/kraft-done?clientId=${id}`
            );
            const kraftData = kraftRes.ok ? await kraftRes.json() : {};
            kraftDone = kraftData.kraftDone === true;
          } catch {
            kraftDone = false;
          }
        }

        if (!cancelled) {
          setDetectedStatus({
            contacts: contactsDone ? "done" : "active",
            blueprint: blueprintDone ? "done" : contactsDone ? "active" : "todo",
            campaign: campaignDone ? "done" : blueprintDone ? "active" : "todo",
            kraft: kraftDone ? "done" : campaignDone ? "active" : "todo",
          });
        }
      } catch {
        // silently fall back to onboarding view with no statuses
      } finally {
        if (!cancelled) setChecking(false);
      }
    };

    detect();
    return () => {
      cancelled = true;
    };
  }, [clientId, setupComplete, externalStepStatus]);

  const stepStatus = externalStepStatus ?? detectedStatus;

  const derivedComplete = useMemo(() => {
    if (typeof setupComplete === "boolean") return setupComplete;
    if (!stepStatus) return false;
    const required = ["blueprint", "contacts", "campaign", "kraft"];
    return required.every((id) => stepStatus[id] === "done");
  }, [setupComplete, stepStatus]);

  const name = firstName || "there";

  if (checking && !stepStatus && !derivedComplete) {
    return (
      <div className="w-full min-h-full flex items-center justify-center py-20">
        <div className="text-gray-400 text-sm">Loading your workspace…</div>
      </div>
    );
  }

  return (
    <div className="w-full min-h-full bg-gray-50">
      {derivedComplete ? (
        <div className="p-6 max-sm:p-3">
          <PostOnboardingView key={clientId} firstName={name} kpis={kpis ?? {}} clientId={clientId} unreadEmailCount={unreadEmailCount} />
        </div>
      ) : (
        <div className="p-6 max-sm:p-3">
          <OnboardingView firstName={name} stepStatus={stepStatus} />
        </div>
      )}
    </div>
  );
};

export default Dashboard;
