import * as userDates from "../common/dateTimePreferences";
import { useRef, useCallback, useState, useEffect, useMemo } from "react";
import React from "react";
import { createPortal } from "react-dom";
import PaginationControls from "./PaginationControls";
import CommonSidePanel from "../common/CommonSidePanel";
import ValidateContactsButton, { ValidationRunProgress } from "./validation/ValidateContactsButton";
import { enrichedCellsForRow, type EnrichedCell } from "./validation/enrichedCells";
import EnrichedValueCell from "./validation/EnrichedValueCell";
import InsightAnswerCell from "./validation/InsightAnswerCell";
import { insightAnswerFor } from "./validation/insightAnswer";
import OriginalsPicker from "./validation/OriginalsPicker";
import { linkOriginalColumns, useHasOriginalsPicker, useOriginalsMode } from "./validation/originalsView";
import { GridDetailModeProvider, type GridDetailMode } from "../common/GridDetailMode";
import { lessPriorityButtonStyle } from "../../styles/buttonStyles";
import type { ColumnPreference, ColumnSnapshot } from "../../api/columnPreferences";
import "./DynamicContactsTable.css";
import API_BASE_URL from "../../config";
import { useAppData } from "../../contexts/AppDataContext";
import { Link } from "lucide-react";
import { CustomAttributeDefinition, getAttributeHyperlink, getHyperlinkAttributeKeys, normalizeAttributeKey } from "../../utils/customAttributeLinks";

// ---------- Types ----------
interface ColumnConfig {
  key: string;
  label: string;
  visible: boolean;
  width?: string;
  type?: "string" | "number" | "date" | "boolean" | "url" | "email" | "custom";
  formatter?: (value: any, item: any) => React.ReactNode | string;
  searchable?: boolean;
  sortable?: boolean;
}

/**
 * One heading set over a run of columns — see `columnGroups`.
 *
 * `columns` names every column that belongs under the heading, in the order
 * they are meant to read. Which of them the band actually covers is worked out
 * from where they are, not from this list.
 */
export interface ColumnGroup {
  /** Stable id, used for the band's own class so a group can be styled. */
  key: string;
  label: string;
  columns: string[];
  /**
   * What a column is called once the band above it carries the group's name.
   *
   * A score column is headed "Employment Match" when it stands alone, because
   * alone it has to say which check it belongs to. Under a band already
   * saying Employment Match it only has to say which part it is — "Score" —
   * and repeating the check's name would print it twice in two rows. Applied
   * only where the band is actually drawn, so a column dragged out from under
   * one gets its full name back.
   */
  shortLabels?: Record<string, string>;
}

type PageSize = number | "All";

export interface BulkAction {
  key: string;
  label: string;
  icon?: React.ReactNode;
  /** Destructive actions sit apart, at the far end of the bar. */
  danger?: boolean;
  /** Greys the action out — "Deleting…" while the last click is still running. */
  disabled?: boolean;
  /** Hover text, when the label alone does not say enough. */
  title?: string;
  onClick: (selectedIds: string[]) => void;
}

interface DynamicContactsTableProps {
  onSortChange?: (sort: { key: string; direction: "asc" | "desc" }) => void;
  serverSort?: { key: string | null; direction: "asc" | "desc" };
  customAttributeClientId?: string | number | null;
  customAttributeDefinitions?: CustomAttributeDefinition[];
  data: any[];
  isLoading: boolean;
  search: string;
  setSearch: (s: string) => void;
  showCheckboxes?: boolean;
  paginated?: boolean;
  currentPage?: number;
  pageSize?: number | "All";
  serverSidePagination?: boolean;
  onPageChange: (pg: number) => void;
  selectedItems?: Set<string>;
  onSelectItem?: (id: string) => void;
  totalItems?: number;

  autoGenerateColumns?: boolean;
  /**
   * Offers the "Show details" switch beside the Columns button.
   *
   * Only the grids whose cells have something to expand turn it on — on a grid
   * of plain fields the switch would be a control that changes nothing.
   */
  showDetailToggle?: boolean;
  validationAction?: {
    onClick: () => void;
    selectedCount: number;
    /** The run in flight, so the button can stand in as its progress bar. */
    progress?: ValidationRunProgress | null;
  };
  /**
   * The Enrich action, which opens the second run panel — email discovery and
   * Customisable Data Enhancement. Same shape as `validationAction` because it
   * is the same button with a different word; a grid that offers one usually
   * offers both, but they are separate props so a grid can offer only one.
   */
  enrichAction?: {
    onClick: () => void;
    selectedCount: number;
    progress?: ValidationRunProgress | null;
  };
  customColumns?: ColumnConfig[];
  excludeFields?: string[];
  includeFields?: string[];
  customFormatters?: { [key: string]: (value: any, item: any) => React.ReactNode | string };
  /**
   * Keys whose cell is a bare icon — a globe for the website, the LinkedIn
   * mark for a profile. Their headers shrink to the initials of the column
   * name ("LinkedIn URL" becomes "LU") with the full name on hover, so a
   * column one icon wide stops reserving the width of its own title.
   *
   * Hyperlink custom attributes are included automatically; this is for the
   * fixed columns a grid formats itself.
   */
  iconColumns?: string[];
  /**
   * Keys that are icon columns only while "Show details" is off — the
   * validation scores, whose cells are a bare number and an info dot until the
   * switch expands them into readable text.
   */
  compactIconColumns?: string[];
  /**
   * A picture to head an icon column with once it has been shortened, keyed by
   * column key.
   *
   * Initials are only readable when the words behind them are already known:
   * "W" for Website is obvious, "TAM" for Target Audience Match is not. A
   * column with an icon here shows that icon in place of its initials, and the
   * written-out name stays on hover either way.
   */
  /**
   * A glyph to set before a heading's text, by column key. The heading still
   * reads as its own name — the glyph is a way of finding the column again,
   * not a replacement for the word. A string is taken as an image URL.
   */
  headerIcons?: Record<string, React.ReactNode>;
  /**
   * Keys whose heading can be minimised to its glyph alone — the check
   * columns, whose scores are read in bursts and then stop being the point of
   * the grid.
   *
   * A minimised column keeps its slot rather than leaving the grid: hiding it
   * in the Columns panel is the way to be rid of it, and a column that has
   * left is hard to find again. Only a key that also has a `headerIcons`
   * glyph may be minimised, because the glyph is all that is left of the
   * heading once the words have gone.
   */
  collapsibleColumns?: string[];
  /**
   * Headings that span several columns, drawn as a band above the column
   * headings proper.
   *
   * For a question with more than one part: the two research checks each ask
   * about the company and about the job title and then say how sure they are,
   * which is three columns answering one thing. Three headings each repeating
   * the check's name would spend the width saying it three times and still not
   * say the three belong together.
   *
   * Membership rather than position. The band spans whichever of a group's
   * columns happen to be adjacent, so hiding one, minimising one or dragging
   * one out simply narrows the band — a group whose columns a user has
   * scattered gets a band over each piece, which is the truth about where they
   * now are. Columns in no group sit under a blank stretch of band.
   */
  columnGroups?: ColumnGroup[];
  /**
   * Keys that start hidden while no loaded row has a value for them.
   *
   * The grid's habit is to show a column its rows are empty for, and for most
   * columns that is right — an empty column says "nothing here yet", which is
   * information. It is wrong for a column whose emptiness would read as an
   * answer rather than as an absence; those wait until something fills them.
   * Still listed in the Columns panel, so a user who wants the empty column
   * can have it.
   */
  hideWhenEmptyColumns?: string[];
  searchFields?: string[];
  primaryKey?: string;

  viewMode?: "table" | "detail";
  detailTitle?: string;
  detailDescription?: string;
  onBack?: () => void;
  backLabel?: string;
  onAddItem?: () => void;
  onRefresh?: () => void | Promise<void>;
  onDownload?: () => void;
  /**
   * Anything the surface wants in the detail header between Refresh and Add
   * contact — the filter builder's trigger, today. It is a slot rather than a
   * prop per button because what belongs there is the surface's business, not
   * the grid's.
   */
  headerActions?: React.ReactNode;
  isRefreshing?: boolean;
  hideSearch?: boolean;
  customHeader?: React.ReactNode;
  /**
   * A row of its own between the detail header and the toolbar — the four
   * actions over the list.
   *
   * A slot rather than a prop per action, for the same reason `headerActions`
   * is one: what belongs there is the surface's business. It is here rather
   * than above the grid in each page because it belongs under the name of the
   * list it acts on, and the name is drawn by this component.
   */
  actionBar?: React.ReactNode;
  /** Fires with the full column list in display order — position is the sequence. */
  onColumnsChange?: (columns: ColumnConfig[]) => void;
  onColumnsSnapshotChange?: (columns: ColumnSnapshot[]) => void;
  revealColumn?: { key: string; requestId: number } | null;
  onRevealHandled?: () => void;
  columnNameMap?: Record<string, string>;

  /**
   * Client-level saved layout (visibility + order). Columns it doesn't mention
   * keep their default visibility and are appended after the saved ones.
   */
  persistedColumnLayout?: ColumnPreference[];
  /** Clears the saved layout. When omitted, "Reset to default" only resets locally. */
  onResetColumns?: () => void;
  /**
   * Columns shown when the client has no saved layout, and what "Reset to
   * default" restores. Anything outside the list starts hidden. Falls back to a
   * name/email/company heuristic when not supplied.
   */
  defaultVisibleColumns?: string[];
  onPageSizeChange?: (size: PageSize) => void;

  currentTab?: string;

  /**
   * What can be done with the rows that are ticked.
   *
   * These render in the toolbar row itself, which the selection takes over
   * while anything is ticked — the search, the Columns button and the
   * pagination are all for choosing rows, and once rows have been chosen they
   * are in the way of the thing the user is now doing. Grids that pass no
   * actions keep their toolbar and get the floating bar at the foot instead.
   */
  bulkActions?: BulkAction[];
  /** Called when the selection bar's "Clear" button is pressed */
  onClearSelection?: () => void;

  /**
   * When provided, the table can open a row's profile. An extra icon column is
   * shown only when the "full_name" column is hidden, so there is always a way
   * to reach the contact profile even if the name column isn't visible.
   */
  onOpenProfile?: (row: any) => void;
  /** Optional fixed first data column, rendered immediately after checkboxes. */
  leadingColumn?: {
    header: string;
    width?: string;
    render: (row: any) => React.ReactNode;
  };
}

type SortDirection = "asc" | "desc";
interface SortConfig { key: string | null; direction: SortDirection; }

// ---------- Helpers ----------
const flattenObject = (obj: any) => {
  const flattened: any = { ...obj };
  Object.keys(obj).forEach((key) => {
    const value = obj[key];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      Object.entries(value).forEach(([nestedKey, nestedValue]) => {
        flattened[nestedKey] =
          nestedValue && typeof nestedValue === "object" && !Array.isArray(nestedValue)
            ? JSON.stringify(nestedValue)
            : nestedValue;
      });
      delete flattened[key];
    }
  });
  return flattened;
};

// Date columns out of an uploaded file are stored as the ISO day the importer
// normalised them to. Only that exact shape is reformatted, so a reference like
// "2024-0012" or a note that merely contains a date is left as it is.
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/;

const formatStoredDate = (value: string): string | null => {
  const m = ISO_DAY.exec(value);
  if (!m) return null;
  const day = userDates.formatUserDateNumbers(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!m[4]) return day;
  return `${day}, ${userDates.formatUserClock(Number(m[4]), Number(m[5]))}`;
};

/**
 * How much of a cell's text is shown before the rest moves into its tooltip.
 * Long free text — notes, addresses, a pasted comment — otherwise sets the
 * width of its whole column and pushes everything else off screen.
 */
const MAX_CELL_CHARS = 50;

const clampText = (text: string): React.ReactNode => {
  if (text.length <= MAX_CELL_CHARS) return text;
  return <span title={text}>{text.slice(0, MAX_CELL_CHARS).trimEnd()}…</span>;
};

/**
 * Clamps whatever a formatter returned. Plain text is clamped outright; an
 * element — a link, a styled name — is clamped through its own text, keeping
 * the element's behaviour and any tooltip it set for itself.
 *
 * Only the element's immediate text is reached. A formatter that builds a
 * nested tree is left alone rather than rebuilt blind.
 */
const clampNode = (node: React.ReactNode): React.ReactNode => {
  if (typeof node === "string") return clampText(node);
  if (!React.isValidElement(node)) return node;

  const text = (node.props as { children?: React.ReactNode }).children;
  if (typeof text !== "string" || text.length <= MAX_CELL_CHARS) return node;

  const hasOwnTooltip = Boolean((node.props as { title?: string }).title);
  return React.cloneElement(
    node,
    hasOwnTooltip ? {} : ({ title: text } as any),
    text.slice(0, MAX_CELL_CHARS).trimEnd() + "…",
  );
};

/**
 * The text of a kept original, for the line under the value that replaced it.
 * Empty where there is nothing worth drawing: no snapshot, or a snapshot that
 * says the same as the cell — a run that proposed the value already there,
 * or one accepted and then put back.
 */
const originalLineText = (original: any, current: any): string => {
  if (original === null || original === undefined) return "";
  const was = String(original).trim();
  if (!was) return "";
  const now =
    current === null || current === undefined ? "" : String(current).trim();
  return was === now ? "" : was;
};

const getSafeRenderableValue = (value: any): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") {
    if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : "—";
    const keys = Object.keys(value);
    return keys.length > 0 ? JSON.stringify(value) : "—";
  }
  return typeof value === "string" ? formatStoredDate(value) ?? value : String(value);
};

// Avatar initials & palette
const AVATAR_PALETTE: [string, string][] = [
  ["#e8f3e9", "#2d7a30"], ["#e6efff", "#1d4ed8"], ["#fff3da", "#b45309"],
  ["#fce7f3", "#be185d"], ["#f3e8ff", "#6d28d9"], ["#fee2e2", "#b91c1c"],
  ["#ecfeff", "#0e7490"], ["#f0fdf4", "#15803d"],
];
const initialsFor = (row: any): string => {
  const f = (row.first_name || row.firstName || "").trim();
  const l = (row.last_name  || row.lastName  || "").trim();
  if (f || l) return ((f[0] || "") + (l[0] || "")).toUpperCase() || "?";
  const full = (row.full_name || row.fullName || row.email || "").trim();
  return full.slice(0, 2).toUpperCase() || "?";
};
/**
 * "Website" -> "W", "LinkedIn URL" -> "LU". Only for icon columns, where the
 * written-out heading is the widest thing in the column by far.
 */
const abbreviateLabel = (label: string): string => {
  const initials = label
    .split(/[\s/_-]+/)
    .filter(Boolean)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  return initials || label;
};

const paletteFor = (id: any): [string, string] => {
  const n = Number(id) || 0;
  return AVATAR_PALETTE[Math.abs(n) % AVATAR_PALETTE.length];
};

const GridRefreshButton: React.FC<{
  onClick: () => void | Promise<void>;
  loading: boolean;
}> = ({ onClick, loading }) => (
  <button
    type="button"
    onClick={() => void onClick()}
    disabled={loading}
    className="h-9 w-9 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
    title="Refresh grid"
    aria-label="Refresh grid"
  >
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="#374151"
      className={loading ? "animate-spin" : ""}
    >
      <path d="M8 1.5A6.5 6.5 0 001.5 8a.75.75 0 01-1.5 0A8 8 0 0113.5 2.19V1.25a.75.75 0 011.5 0v3a.75.75 0 01-.75.75h-3a.75.75 0 010-1.5h1.44A6.479 6.479 0 008 1.5zm7.25 5.75a.75.75 0 01.75.75A8 8 0 012.5 13.81v.94a.75.75 0 01-1.5 0v-3a.75.75 0 01.75-.75h3a.75.75 0 010 1.5H3.31A6.5 6.5 0 0014.5 8a.75.75 0 01.75-.75z" />
    </svg>
  </button>
);

/**
 * Minimised headings, remembered between visits.
 *
 * Which columns are minimised is one person's way of reading the grid, not the
 * account's layout: the saved layout carries visibility and order for everyone
 * on the account, so putting this there would fold a passing glance away for
 * colleagues too. It is held per browser and shared by every grid, because the
 * check columns are the same five columns wherever they appear and a person who
 * has folded Data Integrity away on one list means the check, not the list.
 */
const COLLAPSED_COLUMNS_KEY = "pk.collapsedColumns.v1";

/** A minimised column is its glyph plus the padding either side of it. */
const COLLAPSED_COLUMN_WIDTH = "56px";

/**
 * How much of the column rides with the cursor. Enough rows to recognise the
 * column by its values, few enough that the card never covers the grid it is
 * being dropped into.
 */
const COLUMN_PREVIEW_ROWS = 6;

/** The carried column, as the card under the cursor draws it. */
type ColumnDragPreview = {
  label: string;
  /** The column's own width on screen, so the card is the size of the hole it left. */
  width: number;
  values: string[];
  /** Rows below the ones shown, counted for the card's footer. */
  hidden: number;
};

/**
 * Hides the browser's own drag picture — a washed-out snapshot of the grip —
 * so the only thing travelling with the cursor is the column's own card.
 */
let blankDragImage: HTMLImageElement | null = null;
const getBlankDragImage = (): HTMLImageElement | null => {
  if (typeof document === "undefined") return null;
  if (!blankDragImage) {
    blankDragImage = new Image();
    blankDragImage.src =
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  }
  return blankDragImage;
};

const readCollapsedColumns = (): Set<string> => {
  try {
    const saved = JSON.parse(localStorage.getItem(COLLAPSED_COLUMNS_KEY) || "[]");
    return new Set(Array.isArray(saved) ? saved.filter((key) => typeof key === "string") : []);
  } catch {
    return new Set<string>();
  }
};

const writeCollapsedColumns = (keys: Set<string>) => {
  try {
    if (keys.size) localStorage.setItem(COLLAPSED_COLUMNS_KEY, JSON.stringify([...keys]));
    else localStorage.removeItem(COLLAPSED_COLUMNS_KEY);
  } catch {
    /* A browser that refuses storage still folds columns, just not for next time. */
  }
};

// ---------- Component ----------
const DynamicContactsTable: React.FC<DynamicContactsTableProps> = ({
  onSortChange,
  serverSort,
  customAttributeClientId,
  customAttributeDefinitions,
  data,
  isLoading,
  search,
  setSearch,
  showCheckboxes = false,
  paginated = false,
  currentPage = 1,
  pageSize: pageSizeProp = 10,
  serverSidePagination = false,
  onPageChange,
  onPageSizeChange,
  selectedItems,
  onSelectItem,
  totalItems,
  autoGenerateColumns = true,
  showDetailToggle = false,
  validationAction,
  enrichAction,
  customColumns,
  excludeFields = [],
  includeFields = [],
  customFormatters = {},
  iconColumns,
  compactIconColumns,
  headerIcons,
  collapsibleColumns,
  columnGroups,
  hideWhenEmptyColumns,
  searchFields = [],
  primaryKey = "id",
  viewMode = "table",
  detailTitle,
  detailDescription,
  onBack,
  backLabel = "Back",
  onAddItem,
  onRefresh,
  onDownload,
  headerActions,
  actionBar,
  isRefreshing = false,
  hideSearch = false,
  customHeader,
  onColumnsChange,
  onColumnsSnapshotChange,
  revealColumn,
  onRevealHandled,
  columnNameMap,
  persistedColumnLayout = [],
  onResetColumns,
  defaultVisibleColumns,
  currentTab,
  bulkActions,
  onClearSelection,
  onOpenProfile,
  leadingColumn,
}) => {
  const [loadedAttributes, setLoadedAttributes] = useState<CustomAttributeDefinition[]>([]);
  const { refreshTrigger } = useAppData();
  useEffect(() => {
    setLoadedAttributes([]);
    if (customAttributeDefinitions || !customAttributeClientId) return;
    const controller = new AbortController();
    fetch(`${API_BASE_URL}/api/crm/custom-fields?clientId=${encodeURIComponent(customAttributeClientId)}`, {
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load custom attribute types");
        return response.json();
      })
      .then((fields) => {
        if (!controller.signal.aborted) setLoadedAttributes(Array.isArray(fields) ? fields : []);
      })
      .catch((error) => {
        if (!controller.signal.aborted) console.error(error);
      });
    return () => controller.abort();
  }, [customAttributeClientId, customAttributeDefinitions, refreshTrigger]);
  const hyperlinkAttributeKeys = useMemo(
    () => getHyperlinkAttributeKeys(customAttributeDefinitions || loadedAttributes),
    [customAttributeDefinitions, loadedAttributes],
  );
  const [columns, setColumns]           = useState<ColumnConfig[]>([]);
  const [showColumnPanel, setShowColumnPanel] = useState(false);
  const [columnSearch, setColumnSearch] = useState("");
  /**
   * Which cells write their detail into the column instead of leaving it on
   * hover. Off by default, and reset per tab like the column panel.
   */
  const [detailMode, setDetailMode] = useState<GridDetailMode>("off");
  const showDetails = detailMode !== "off";

  /**
   * Every column whose heading may be shortened to initials. A hyperlink
   * attribute is always drawn as a link icon, so it joins whatever the grid
   * declared; the compact set drops out as soon as details are switched on and
   * those cells start carrying text.
   */
  const iconColumnsKey = (iconColumns || []).join("|");
  const compactIconColumnsKey = (compactIconColumns || []).join("|");
  const iconColumnKeys = useMemo(() => {
    const keys = new Set<string>(hyperlinkAttributeKeys);
    const add = (list: string) =>
      list.split("|").filter(Boolean).forEach((key) => keys.add(normalizeAttributeKey(key)));
    add(iconColumnsKey);
    if (!showDetails) add(compactIconColumnsKey);
    return keys;
  }, [hyperlinkAttributeKeys, iconColumnsKey, compactIconColumnsKey, showDetails]);
  const [pageSize, setPageSize]         = useState<PageSize>(pageSizeProp);
  const [localSortConfig, setSortConfig]     = useState<SortConfig>({ key: null, direction: "asc" });
  const isInitializedRef                = useRef(false);
  /** Column order before any saved layout is applied — restored by "Reset to default". */
  const naturalOrderRef                 = useRef<string[]>([]);

  // Column reordering (drag & drop in the Columns panel)
  const [dragKey, setDragKey]           = useState<string | null>(null);
  const [dragOverKey, setDragOverKey]   = useState<string | null>(null);

  // Column reordering by dragging the heading itself.
  const [headerDragKey, setHeaderDragKey]         = useState<string | null>(null);
  const [headerDragOverKey, setHeaderDragOverKey] = useState<string | null>(null);
  /**
   * The column that rides with the cursor while it is being carried.
   *
   * It is moved by writing to the node rather than through state: a drag
   * reports the cursor many times a second, and re-rendering a grid of a
   * thousand rows at that rate to shift one card would stutter the drag it is
   * meant to describe.
   */
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  /**
   * A snapshot of the column being carried — its width and the first few
   * values under the heading — so what travels with the cursor is the column
   * itself rather than a bare name. Read off the rendered grid at the moment
   * the drag starts, which keeps every custom formatter, link and badge
   * exactly as the person sees it in the row.
   */
  const [headerDragPreview, setHeaderDragPreview] = useState<ColumnDragPreview | null>(null);

  /** The cursor's last horizontal position, for the card's lean. */
  const lastGhostXRef = useRef(0);

  useEffect(() => {
    if (!headerDragKey) return;
    const follow = (e: DragEvent) => {
      const ghost = dragGhostRef.current;
      // A drag ends with a last event at 0,0 in some browsers. Ignore it, so
      // the column does not jump to the corner on the way out.
      if (!ghost || (!e.clientX && !e.clientY)) return;
      const x = Math.min(e.clientX + 16, window.innerWidth - ghost.offsetWidth - 8);
      const y = Math.min(e.clientY - 18, window.innerHeight - ghost.offsetHeight - 8);
      // Tilted a touch, the way a card lifts off a table, and leaning into
      // the direction of travel so the carry reads as movement.
      const lean = Math.max(-5, Math.min(5, (e.clientX - lastGhostXRef.current) * 0.6));
      lastGhostXRef.current = e.clientX;
      ghost.style.transform =
        `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px) rotate(${(-2.5 + lean).toFixed(2)}deg)`;
      ghost.style.opacity = "1";
    };
    document.addEventListener("dragover", follow);
    return () => document.removeEventListener("dragover", follow);
  }, [headerDragKey]);


  /** Reads the carried column straight off the grid as the drag begins. */
  const captureColumnPreview = (grip: HTMLElement, label: string) => {
    const cell = grip.closest("th") as HTMLTableCellElement | null;
    const table = cell?.closest("table") as HTMLTableElement | null;
    if (!cell) return;
    const index = cell.cellIndex;
    const values: string[] = [];
    let hidden = 0;
    const bodyRows = Array.from(table?.tBodies?.[0]?.rows || []);
    bodyRows.forEach((row, i) => {
      if (i < COLUMN_PREVIEW_ROWS) values.push((row.cells[index]?.textContent || "").trim());
      else hidden += 1;
    });
    setHeaderDragPreview({
      label,
      width: Math.round(Math.max(132, Math.min(260, cell.getBoundingClientRect().width))),
      values,
      hidden,
    });
  };

  /** Puts the grid back the way it was once a carried column is let go. */
  const endHeaderDrag = () => {
    setHeaderDragKey(null);
    setHeaderDragOverKey(null);
    setHeaderDragPreview(null);
  };

  /**
   * The column that has just been dropped. It is tinted for a moment so the
   * eye can follow where it landed — a grid of fifty columns otherwise gives
   * no sign that anything moved.
   */
  const [landedKey, setLandedKey] = useState<string | null>(null);
  const landedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setLandedColumn = (key: string) => {
    if (landedTimerRef.current) clearTimeout(landedTimerRef.current);
    setLandedKey(key);
    landedTimerRef.current = setTimeout(() => setLandedKey(null), 900);
  };
  useEffect(() => () => {
    if (landedTimerRef.current) clearTimeout(landedTimerRef.current);
  }, []);

  /** Which headings are minimised to their glyph. */
  const [collapsedColumns, setCollapsedColumns] = useState<Set<string>>(readCollapsedColumns);
  const collapsibleKey = (collapsibleColumns || []).join("|");
  const collapsibleKeys = useMemo(
    () => new Set(collapsibleKey.split("|").filter(Boolean)),
    [collapsibleKey]
  );
  const isCollapsible = (key: string) => collapsibleKeys.has(key);
  const isCollapsed = (key: string) => collapsedColumns.has(key) && collapsibleKeys.has(key);
  const setColumnCollapsed = (key: string, collapsed: boolean) => {
    setCollapsedColumns((current) => {
      const next = new Set(current);
      if (collapsed) next.add(key); else next.delete(key);
      writeCollapsedColumns(next);
      return next;
    });
  };

  // ---------- Column generation ----------
  const generateColumnsFromData = useCallback((dataArray: any[]): ColumnConfig[] => {
    const generated: ColumnConfig[] = [];

    if (showCheckboxes) {
      generated.push({ key: "checkbox", label: "", visible: true, width: "44px", type: "custom", searchable: false, sortable: false });
    }

    // Schema, saved layout, and every loaded row contribute columns. A field
    // stays available in the picker even when this page has no value for it.
    const allKeys = new Set<string>();
    defaultVisibleColumns?.forEach((key) => allKeys.add(key));
    Object.keys(columnNameMap || {}).forEach((key) => allKeys.add(key));
    (customAttributeDefinitions || loadedAttributes).forEach((field) => {
      const key = field.field_name || field.fieldName || field.field_key || field.fieldKey;
      if (key) allKeys.add(key);
    });
    dataArray.forEach((item) => Object.keys(item).forEach((key) => allKeys.add(key)));
    persistedColumnLayout.forEach((item) => allKeys.add(item.columnKey));

    Array.from(allKeys).forEach((key) => {
      if (key === "checkbox" || excludeFields.includes(key)) return;
      if (includeFields.length > 0 && !includeFields.includes(key)) return;

      const sample = dataArray.find((item) => item[key] !== null && item[key] !== undefined)?.[key];
      const type = detectColumnType(key, sample);
      // A column whose blankness would be read as an answer decides for
      // itself: present when something has filled it, absent until then.
      //
      // It has to decide both halves, not just the hiding. Each grid passes
      // its own default-visible list, and a column added to the product after
      // that list was written is in nobody's — so leaving the showing to
      // `getDefaultVisibility` means a column that can never appear however
      // much data arrives. Checked against this page rather than the whole
      // list, because this page is what the user is looking at.
      const sparse = !!hideWhenEmptyColumns?.includes(key);
      generated.push({
        key,
        label: columnNameMap?.[key] || generateLabel(key),
        visible: sparse ? sample !== undefined : getDefaultVisibility(key, type),
        type,
        searchable: ["string", "email", "url"].includes(type || "string"),
        sortable: true,
        formatter: customFormatters[key] || getDefaultFormatter(type),
      });
    });

    if (!defaultVisibleColumns?.length) return generated;
    const order = new Map(defaultVisibleColumns.map((key, index) => [key, index]));
    const rank = (key: string) => key === "checkbox" ? -1 : order.get(key) ?? defaultVisibleColumns.length;
    return generated.sort((a, b) => rank(a.key) - rank(b.key));
  }, [showCheckboxes, excludeFields, includeFields, customFormatters, defaultVisibleColumns, columnNameMap, persistedColumnLayout, customAttributeDefinitions, loadedAttributes, hideWhenEmptyColumns]); // eslint-disable-line

  const detectColumnType = (key: string, value: any): ColumnConfig["type"] => {
    const k = key.toLowerCase();
    if (typeof value === "boolean" || k === "haslinkedininfo" || k === "hasnotes" || k.includes("success") || k.includes("active") || k.includes("enabled")) return "boolean";
    if (k.includes("url") || k.includes("website") || k.includes("linkedin")) return "url";
    if (k.includes("email")) return "email";
    if (k.includes("date") || k.includes("time") || k.includes("at") || k.includes("timestamp")) return "date";
    if (typeof value === "number" || k.includes("count") || k.includes("amount") || k.includes("id")) return "number";
    return "string";
  };

  const generateLabel = (key: string): string => {
    if (key === "hasLinkedInInfo") return "LinkedIn information";
    if (key === "hasNotes") return "Notes";
    if (key.toLowerCase().includes("linkedin") && key.toLowerCase().includes("url")) {
      return key.toLowerCase().includes("company") ? "Company LinkedIn URL" : "LinkedIn URL";
    }
    const raw = key.replace(/^custom_/, "").trim();

    // Custom attributes come from the DB already written as readable text
    // ("DNC reason", "DJ - data status") — show them exactly as stored.
    if (/\s/.test(raw)) return raw;

    return raw
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")     // camelCase  -> camel Case
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")  // DNCReason  -> DNC Reason
      .replace(/[_-]/g, " ")
      .replace(/\b[a-z]/g, (l) => l.toUpperCase())
      .trim();
  };

  // Pure default — the saved layout is applied separately by applyLayout(), so
  // that "Reset to default" really does fall back to defaults.
  const getDefaultVisibility = (key: string, _type: ColumnConfig["type"]): boolean => {
    if (defaultVisibleColumns && defaultVisibleColumns.length > 0)
      return defaultVisibleColumns.includes(key);

    const k = key.toLowerCase();
    if (["body", "html", "content", "description", "notes"].some((h) => k.includes(h))) return false;
    if (["name", "email", "company", "title", "type", "status", "date"].some((s) => k.includes(s))) return true;
    return true;
  };

  // ---------- Default cell formatters ----------
  const getDefaultFormatter = (type: ColumnConfig["type"]) => {
    switch (type) {
      case "date":
        return (value: any) => {
          if (!value) return <span className="dt-muted">—</span>;
          try {
            // A stored day — "2024-03-15", or that plus a wall clock — is already
            // in the account's time zone, so it is laid out as it stands. Handing
            // it to Date would read the bare day as UTC and give back the day
            // before in a western zone, with a 00:00 the cell never carried.
            if (typeof value === "string") {
              const stored = formatStoredDate(value);
              if (stored) return <span className="dt-num">{stored}</span>;
            }
            const d = new Date(value);
            if (isNaN(d.getTime())) return <span>{value}</span>;
            return (
              <span className="dt-num">
                {userDates.formatUserDateTime(d)}
              </span>
            );
          } catch { return <span>{value}</span>; }
        };

      case "boolean":
        return (value: any) => {
          let truthy: boolean | null = null;
          if (value === true)  truthy = true;
          else if (value === false) truthy = false;
          else if (typeof value === "string") {
            if (/success|true|yes/i.test(value))  truthy = true;
            else if (/fail|false|no/i.test(value)) truthy = false;
          }
          if (truthy === null) return <span className="dt-muted">—</span>;
          return truthy ? (
            <span className="dt-pill dt-pill-yes">
              <svg viewBox="0 0 24 24" className="dt-pill-icon">
                <path fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" d="m5 12 5 5 9-11"/>
              </svg>
              Yes
            </span>
          ) : (
            <span className="dt-pill dt-pill-no">
              <svg viewBox="0 0 24 24" className="dt-pill-icon">
                <path fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" d="m6 6 12 12M18 6 6 18"/>
              </svg>
              No
            </span>
          );
        };

      case "url":
        return (value: any) => {
          if (!value || value === "—" || value === "-") return <span className="dt-muted">—</span>;
          if (typeof value !== "string") return <span>{getSafeRenderableValue(value)}</span>;
          const url = value.startsWith("http") ? value : `https://${value}`;
          return (
            <a href={url} target="_blank" rel="noopener noreferrer" className="dt-link" onClick={(e) => e.stopPropagation()}>
              {value.length > 30 ? value.substring(0, 30) + "…" : value}
              <svg viewBox="0 0 24 24" className="dt-link-icon">
                <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" d="M7 17 17 7M9 7h8v8"/>
              </svg>
            </a>
          );
        };

      case "email":
        return (value: any) => {
          if (!value || value === "—" || value === "-") return <span className="dt-muted">—</span>;
          return (
            <a href={`mailto:${value}`} className="dt-link" onClick={(e) => e.stopPropagation()}>
              {value}
            </a>
          );
        };

      default:
        return (value: any) => {
          const v = getSafeRenderableValue(value);
          return v === "—" ? <span className="dt-muted">—</span> : <span>{v}</span>;
        };
    }
  };

  // ---------- Processed data ----------
  const processedData = useMemo(() => {
    if (!data || data.length === 0) return [];
    return data.map((item) => flattenObject(item));
  }, [data]);

  // ---------- Initialize columns ----------
  const rememberNaturalOrder = (cols: ColumnConfig[]) => {
    naturalOrderRef.current = cols.map((c) => c.key);
    return cols;
  };

  useEffect(() => {
    const available = customColumns || (autoGenerateColumns ? generateColumnsFromData(processedData) : []);
    if (available.length === 0) return;

    if (customColumns) {
      isInitializedRef.current = true;
      setColumns(applyLayout(rememberNaturalOrder(available), persistedColumnLayout, columnGroups));
      return;
    }

    setColumns((current) => {
      if (!isInitializedRef.current) {
        isInitializedRef.current = true;
        return applyLayout(rememberNaturalOrder(available), persistedColumnLayout, columnGroups);
      }

      const known = new Set(current.map((column) => column.key));
      const additions = available.filter((column) => !known.has(column.key));
      if (additions.length === 0) return current;

      naturalOrderRef.current = [...naturalOrderRef.current, ...additions.map((column) => column.key)];
      return applyLayout([...current, ...additions], persistedColumnLayout, columnGroups);
    });
  }, [processedData, customColumns, autoGenerateColumns, generateColumnsFromData,
      persistedColumnLayout, columnGroups]);

  useEffect(() => {
    if (!revealColumn) return;

    const target = columns.find((column) => column.key === revealColumn.key);
    if (!target) return;

    if (!target.visible) {
      // A newly revealed validation result belongs after the current columns.
      const updated = [
        ...columns.filter((column) => column.key !== revealColumn.key),
        { ...target, visible: true },
      ];
      setColumns(updated);
      onColumnsChange?.(updated);
    }

    onRevealHandled?.();
  }, [revealColumn, columns, onColumnsChange, onRevealHandled]);

  useEffect(() => {
    setPageSize(pageSizeProp);
  }, [pageSizeProp]);

  // The layout can land after the columns are built (it is fetched separately).
  useEffect(() => {
    if (persistedColumnLayout.length === 0) return;
    setColumns((prev) => (prev.length > 0 ? applyLayout(prev, persistedColumnLayout, columnGroups) : prev));
  }, [persistedColumnLayout]); // eslint-disable-line

  useEffect(() => { setShowColumnPanel(false); setDetailMode("off"); }, [currentTab]);

  // ---------- Search ----------
  const filteredData = useMemo(() => {
    if (serverSidePagination) return processedData;
    if (!search.trim()) return processedData;
    const q = search.toLowerCase();
    const fields = searchFields.length > 0
      ? searchFields
      : columns.filter((c) => c.searchable !== false).map((c) => c.key);
    return processedData.filter((item) =>
      fields.some((f) => {
        const v = item[f];
        return v != null && String(v).toLowerCase().includes(q);
      })
    );
  }, [processedData, search, searchFields, columns, serverSidePagination]);

  // ---------- Column reordering ----------
  /** Moves `fromKey` into the slot currently held by `toKey` and persists the new sequence. */
  const moveColumn = (fromKey: string, toKey: string) => {
    if (!fromKey || !toKey || fromKey === toKey) return;

    const movedColumn = columns.find((c) => c.key === fromKey);
    const targetColumn = columns.find((c) => c.key === toKey);
    if (!movedColumn || !targetColumn || movedColumn.visible !== targetColumn.visible) return;

    // The picker groups selected columns first. Reorder within that group while
    // leaving the other group's saved order untouched.
    const group = columns.filter((c) => c.key !== "checkbox" && c.visible === movedColumn.visible);
    const from = group.findIndex((c) => c.key === fromKey);
    const to   = group.findIndex((c) => c.key === toKey);
    if (from < 0 || to < 0) return;

    const [moved] = group.splice(from, 1);
    group.splice(to, 0, moved);
    const list = columns.map((c) => c.key !== "checkbox" && c.visible === movedColumn.visible
      ? group.shift()!
      : c);

    setColumns(list);
    onColumnsChange?.(list);
  };

  /**
   * The same move from the keyboard, for anyone who cannot drag: the arrow
   * keys walk a column one place at a time, Home and End take it to either end.
   */
  const moveColumnByKeyboard = (columnKey: string, move: "left" | "right" | "start" | "end") => {
    const keys = visibleColumns.filter((c) => c.key !== "checkbox").map((c) => c.key);
    const from = keys.indexOf(columnKey);
    if (from < 0) return;
    const to = move === "left" ? from - 1
      : move === "right" ? from + 1
      : move === "start" ? 0
      : keys.length - 1;
    if (to < 0 || to >= keys.length || to === from) return;
    moveColumn(columnKey, keys[to]);
  };

  const toggleColumn = (columnKey: string) => {
    const column = columns.find((c) => c.key === columnKey);
    if (!column) return;

    // Newly selected columns go after the existing selected columns. Keep
    // their order as-is until the user explicitly drags a column.
    const updated = column.visible
      ? columns.map((c) => c.key === columnKey ? { ...c, visible: false } : c)
      : [
          ...columns.filter((c) => c.key === "checkbox" || (c.visible && c.key !== columnKey)),
          { ...column, visible: true },
          ...columns.filter((c) => !c.visible && c.key !== columnKey),
        ];

    setColumns(updated);
    onColumnsChange?.(updated);
  };

  const sortConfig = serverSort || localSortConfig;
  // ---------- Sort ----------
  const handleSort = (columnKey: string) => {
    const next = { key: columnKey, direction: sortConfig.key === columnKey && sortConfig.direction === "asc" ? "desc" as const : "asc" as const };
    setSortConfig(next);
    onSortChange?.(next);
    onPageChange(1);
  };

  const sortedData = useMemo(() => {
    // Server-paginated contact pages already arrive in global sort order.
    if ((serverSidePagination && onSortChange) || !sortConfig.key) return filteredData;
    const k = sortConfig.key;
    return [...filteredData].sort((a, b) => {
      const va = a?.[k], vb = b?.[k];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === "number" && typeof vb === "number")
        return sortConfig.direction === "asc" ? va - vb : vb - va;
      const da = Date.parse(va), db = Date.parse(vb);
      if (/(date|time|_at$|At$)/i.test(k) && !isNaN(da) && !isNaN(db))
        return sortConfig.direction === "asc" ? da - db : db - da;
      const sa = String(va).toLowerCase(), sb = String(vb).toLowerCase();
      return sortConfig.direction === "asc" ? sa.localeCompare(sb) : sb.localeCompare(sa);
    });
  }, [filteredData, sortConfig, serverSidePagination, onSortChange]);

  const totalRecords = serverSidePagination && typeof totalItems === "number"
    ? totalItems
    : filteredData.length;
  const totalPages = pageSize === "All" ? 1 : Math.max(1, Math.ceil(totalRecords / (pageSize as number)));
  const displayData = serverSidePagination || !paginated || pageSize === "All"
    ? sortedData
    : sortedData.slice((currentPage - 1) * (pageSize as number), currentPage * (pageSize as number));

  /**
   * How the values a check replaced are drawn: struck through under the new
   * one, in a column of their own, or not at all. Read from the shared store
   * rather than a prop because the control is in the checks strip, which
   * reaches this grid through the opaque `actionBar` slot.
   */
  const originalsMode = useOriginalsMode();

  const originalsUnder = originalsMode === "under";
  /** Whether the checks strip is already offering the control. */
  const originalsPickerElsewhere = useHasOriginalsPicker();

  /** Each "Original …" column against the column it is a snapshot of. */
  const originalLinks = useMemo(
    () => linkOriginalColumns(columns, columnNameMap),
    [columns, columnNameMap]
  );

  /**
   * The columns actually drawn.
   *
   * Originals are the mode's to place, not the Columns panel's: ticking ten
   * snapshot columns one by one is the work the mode exists to replace, so a
   * snapshot is shown when the mode says to show it and hidden when it does
   * not, whatever the panel holds. The panel still lists them, and what it
   * holds is left untouched — turning the mode back Off restores exactly the
   * grid the user had.
   *
   * A snapshot with no column of its own — an attribute deleted since the run
   * — is the exception. It has nothing to sit under, so outside Off it keeps
   * whatever place the panel gave it rather than taking the only copy of its
   * value off the page.
   */
  const visibleColumns = useMemo(() => {
    const shown = columns.filter((c) => c.visible);
    const { originalKeys, originalByBase, baseByOriginal } = originalLinks;
    if (originalKeys.size === 0) return shown;

    if (originalsMode !== "separate") {
      return shown.filter(
        (c) =>
          !originalKeys.has(c.key) ||
          (originalsMode === "under" && !baseByOriginal.has(c.key))
      );
    }

    const byKey = new Map(columns.map((c) => [c.key, c]));
    const emitted = new Set<string>();
    const out: ColumnConfig[] = [];

    shown.forEach((column) => {
      // A paired snapshot is drawn beside its own column below, not where the
      // panel happened to leave it.
      if (originalKeys.has(column.key) && baseByOriginal.has(column.key)) return;

      out.push(column);

      const originalKey = originalByBase.get(column.key);
      const original = originalKey ? byKey.get(originalKey) : undefined;
      if (original && !emitted.has(original.key)) {
        out.push(original);
        emitted.add(original.key);
      }
    });

    // A snapshot the panel shows whose own column is hidden: it was asked for
    // explicitly, so it stays, at the end rather than beside nothing.
    shown.forEach((column) => {
      if (originalKeys.has(column.key) && baseByOriginal.has(column.key) && !emitted.has(column.key))
        out.push(column);
    });

    return out;
  }, [columns, columnNameMap, originalsMode, originalLinks]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Which group a column belongs under, if any. */
  const groupByColumn = useMemo(() => {
    const map = new Map<string, ColumnGroup>();
    (columnGroups || []).forEach((group) =>
      group.columns.forEach((key) => map.set(key, group))
    );
    return map;
  }, [columnGroups]);


  useEffect(() => {
    onColumnsSnapshotChange?.(columns.filter((column) => column.key !== "checkbox")
      .map(({ key, label, visible, type }) => ({ key, label, visible, type })));
  }, [columns, onColumnsSnapshotChange]);

  /**
   * Which cells a validation or enrichment run rewrote, per row.
   *
   * Worked out once per page of data rather than per render: reading them
   * means parsing up to five JSON blobs off every row, and the grid
   * re-renders on every sort, search keystroke and column toggle. Keyed by
   * the row object, which sorting and paging pass through untouched.
   */
  const enrichedByRow = useMemo(() => {
    const byRow = new WeakMap<object, Record<string, EnrichedCell>>();
    processedData.forEach((row: any) => {
      if (row && typeof row === "object") byRow.set(row, enrichedCellsForRow(row));
    });
    return byRow;
  }, [processedData]);

  // ---------- Twin horizontal scrollbars ----------
  // A wide column set is otherwise only scrollable from the bottom of the
  // grid, which on a full page of rows is off screen. The strip above the
  // header scrolls the same box, and is left out entirely when the table fits.
  const topScrollRef  = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const tableRef      = useRef<HTMLTableElement | null>(null);
  const scrollSourceRef = useRef<"top" | "body" | null>(null);
  const [topScrollWidth, setTopScrollWidth] = useState(0);
  /**
   * Icon headings are only worth shortening when the grid has run out of room.
   * With columns to spare the full name reads better, so it stays.
   */
  const [abbreviateIcons, setAbbreviateIcons] = useState(false);

  useEffect(() => {
    const body = bodyScrollRef.current;
    const table = tableRef.current;
    if (!body || !table) { setTopScrollWidth(0); return; }

    const measure = () => {
      /**
       * Whether to shorten the icon headings is decided from the width the
       * grid wants with every heading written out — never from the width it
       * has while already shortened. Measuring the shortened grid would find
       * that it now fits, write the headings back out, overflow again, and
       * flip between the two on every frame.
       */
      const previousWidth = table.style.width;
      table.classList.add("dt-table--measuring");
      table.style.width = "max-content";
      const naturalWidth = table.offsetWidth;
      table.style.width = previousWidth;
      table.classList.remove("dt-table--measuring");

      // The extra pixel keeps sub-pixel table widths from flickering either in.
      setAbbreviateIcons(naturalWidth > body.clientWidth + 1);

      const width = table.scrollWidth;
      setTopScrollWidth(width > body.clientWidth + 1 ? width : 0);
    };
    measure();

    if (typeof ResizeObserver === "undefined") return;
    // Only the scroll box is watched: measuring resizes the table itself, and
    // an observer on it would report that as a change and loop.
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
    // abbreviateIcons is a dependency so the bar's width is re-read once the
    // headings have actually changed length.
  }, [visibleColumns.length, displayData.length, showDetails, viewMode, isLoading, abbreviateIcons, collapsedColumns]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Each bar drives the other. The source flag stops the mirrored scroll from
   * echoing back and fighting a drag mid-flight.
   */
  const syncScroll = (source: "top" | "body") => () => {
    const from = source === "top" ? topScrollRef.current : bodyScrollRef.current;
    const to   = source === "top" ? bodyScrollRef.current : topScrollRef.current;
    if (!from || !to) return;
    if (scrollSourceRef.current && scrollSourceRef.current !== source) {
      scrollSourceRef.current = null;
      return;
    }
    scrollSourceRef.current = source;
    to.scrollLeft = from.scrollLeft;
  };
  const columnSearchTerm = columnSearch.trim().toLocaleLowerCase();
  const panelColumns = [
    ...columns.filter((c) => c.key !== "checkbox" && c.visible),
    ...columns.filter((c) => c.key !== "checkbox" && !c.visible),
  ].filter((c) => `${columnNameMap?.[c.key] || c.label} ${c.key}`.toLocaleLowerCase().includes(columnSearchTerm));

  // Show a dedicated profile-link column only when the "Full name" column is
  // hidden — otherwise the name itself is the link to the profile.
  const fullNameVisible = columns.some((c) => c.key === "full_name" && c.visible);
  const showProfileCol = !!onOpenProfile && !fullNameVisible && !leadingColumn;
  const totalColSpan = visibleColumns.length + (showProfileCol ? 1 : 0) + (leadingColumn ? 1 : 0);

  /**
   * The band above the headings, as a run of cells to span.
   *
   * Built from the columns as they actually stand, so a group that has been
   * split by a drag, a hidden column or a minimised one gets a band over each
   * surviving run rather than one band reaching across a column that is not
   * the check's. The leading and profile columns belong to no group and fall
   * into the blank stretches, in the same order the heading row places them.
   */
  const headerBands = useMemo(() => {
    const none = {
      bands: [] as { key: string | null; label: string; span: number }[],
      shortLabels: new Map<string, string>(),
    };
    if (!columnGroups?.length) return none;

    // One entry per header cell, in the order the heading row prints them,
    // each carrying its group and the column it stands for. The leading and
    // profile cells stand for no column, which is what null says here.
    const slots: { group: ColumnGroup | null; key: string | null }[] = [];
    const extras = () => {
      if (leadingColumn) slots.push({ group: null, key: null });
      if (showProfileCol) slots.push({ group: null, key: null });
    };

    if (!showCheckboxes) extras();
    visibleColumns.forEach((column) => {
      slots.push({ group: groupByColumn.get(column.key) ?? null, key: column.key });
      if (column.key === "checkbox" && (leadingColumn || showProfileCol)) extras();
    });

    // Runs of neighbouring cells that share a group.
    const runs: { group: ColumnGroup | null; keys: (string | null)[] }[] = [];
    slots.forEach((slot) => {
      const last = runs[runs.length - 1];
      if (last && (last.group?.key ?? null) === (slot.group?.key ?? null)) last.keys.push(slot.key);
      else runs.push({ group: slot.group, keys: [slot.key] });
    });

    /*
     * A band over a single column is dropped.
     *
     * It would either repeat the heading directly beneath it word for word —
     * the check's name twice, in two rows, saying nothing the second time —
     * or, worse, label a stray member sitting on its own far from the rest of
     * its group, which puts the check's name over a column that is not
     * answering the check. A heading alone already names one column; the band
     * exists for the case a heading cannot cover, which is several columns
     * answering together.
     */
    const drawn = runs.map((run) => (run.keys.length > 1 ? run : { group: null, keys: run.keys }));

    if (!drawn.some((run) => run.group)) return none;

    const bands: { key: string | null; label: string; span: number }[] = [];
    const shortLabels = new Map<string, string>();

    drawn.forEach((run) => {
      const last = bands[bands.length - 1];
      // Dropping a band can leave two blank stretches side by side.
      if (!run.group && last && last.key === null) last.span += run.keys.length;
      else bands.push({
        key: run.group?.key ?? null,
        label: run.group?.label ?? "",
        span: run.keys.length,
      });

      // Only a column a band is really drawn over gives up its full name.
      if (!run.group?.shortLabels) return;
      run.keys.forEach((key) => {
        const short = key ? run.group!.shortLabels![key] : undefined;
        if (key && short) shortLabels.set(key, short);
      });
    });

    return { bands, shortLabels };
  }, [columnGroups, groupByColumn, visibleColumns, leadingColumn, showProfileCol, showCheckboxes]);
  /** The carried column's name, as the chip under the cursor shows it. */
  const headerDragLabel = headerDragKey
    ? columnNameMap?.[headerDragKey]
      || columns.find((c) => c.key === headerDragKey)?.label
      || headerDragKey
    : "";
  /** Where the heading being dragged started, so the drop mark picks an edge. */
  const headerDragIndex = headerDragKey
    ? visibleColumns.findIndex((c) => c.key === headerDragKey)
    : -1;

  const leadingHeaderCell = leadingColumn ? (
    <th key="__leading__" style={{ width: leadingColumn.width || "64px" }}>
      <span className="dt-th-label">{leadingColumn.header}</span>
    </th>
  ) : null;

  const renderLeadingBodyCell = (item: any) =>
    leadingColumn ? <td key="__leading__">{leadingColumn.render(item)}</td> : null;

  // Profile-link column cells. Rendered as the first data column (immediately
  // after the selection checkbox) so there is always a leading way to reach the
  // contact profile when the "Full name" column is hidden.
  const profileHeaderCell = showProfileCol ? (
    <th key="__profile__" style={{ width: "70px" }}>
      <span className="dt-th-label">Profile</span>
    </th>
  ) : null;

  const renderProfileBodyCell = (item: any) =>
    showProfileCol ? (
      <td key="__profile__">
        <button
          type="button"
          title="Open contact profile"
          onClick={(e) => { e.stopPropagation(); onOpenProfile!(item); }}
          style={{
            background: "none",
            border: "none",
            padding: 4,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="#3f9f42"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="8" r="3.2" />
            <path d="M5.5 19a6.5 6.5 0 0 1 13 0" />
          </svg>
        </button>
      </td>
    ) : null;

  // ---------- Cell rendering ----------
  const getFormattedValue = (item: any, column: ColumnConfig, index?: number): React.ReactNode => {
    if (column.key === "checkbox") {
      const id = item[primaryKey]?.toString();
      return (
        <input
          type="checkbox"
          className="dt-checkbox"
          checked={!!selectedItems?.has(id)}
          onChange={() => onSelectItem?.(id)}
          onClick={(e) => e.stopPropagation()}
        />
      );
    }

    // "id" is a row counter by default. A grid that passes its own formatter
    // for it means the real key instead — the contact grids show the contact
    // id, which clients match against the records in their CRM.
    if (column.key === "id" && typeof index === "number" && !customFormatters.id) {
      return pageSize === "All" ? index + 1 : (currentPage - 1) * (pageSize as number) + index + 1;
    }

    const rawValue = item[column.key];
    if (hyperlinkAttributeKeys.has(normalizeAttributeKey(column.key))) {
      const href = getAttributeHyperlink(rawValue);
      if (!href) return <span className="dt-muted">—</span>;
      return (
        <a href={href} target="_blank" rel="noopener noreferrer"
          title={String(rawValue)} aria-label={`Open ${column.label}`}
          style={{ display: "inline-flex", color: "#3f9f42", textDecoration: "none" }}
          onClick={(event) => event.stopPropagation()}>
          <Link size={16} aria-hidden="true" />
        </a>
      );
    }
    if (customFormatters[column.key]) return clampNode(customFormatters[column.key](rawValue, item));
    if (column.formatter) return clampNode(column.formatter(rawValue, item));
    const v = getSafeRenderableValue(rawValue);
    return v === "—" ? <span className="dt-muted">—</span> : clampText(v);
  };

  // Avatar name cell (used only when no customFormatter overrides the column)
  const renderNameCell = (item: any): React.ReactNode => {
    const [bg, fg] = paletteFor(item[primaryKey]);
    const ini  = initialsFor(item);
    const name = ((item.full_name || `${item.first_name || ""} ${item.last_name || ""}`).trim()) || item.email || "—";
    return (
      <div className="dt-name">
        <div className="dt-avatar" style={{ background: bg, color: fg }}>{ini}</div>
        <div className="dt-name__text">
          <div className="dt-name__primary">{name}</div>
          {item.job_title && (
            <div className="dt-name__secondary">{item.job_title}</div>
          )}
        </div>
      </div>
    );
  };

  // ---------- Select all ----------
  const pageIds    = displayData.map((i) => i[primaryKey]?.toString()).filter(Boolean) as string[];
  const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedItems?.has(id));
  const someSelected = pageIds.some((id) => selectedItems?.has(id));

  /**
   * Ticks or clears the rows on the page in front of the user, and nothing
   * else.
   *
   * Selection carries across pages, so paging through and ticking each page
   * builds a selection up rather than replacing it, and a few rows picked on
   * page 1 survive a trip to page 2. Reaching every row in one click is what
   * the "All" page size is for — that way what the header checkbox covers is
   * always exactly what is on screen, rather than silently including rows the
   * user has never seen.
   */
  const handleSelectAll = (checked: boolean) => {
    if (!onSelectItem) return;
    pageIds.forEach((id) => {
      const has = selectedItems?.has(id);
      if (checked && !has) onSelectItem(id);
      else if (!checked && has) onSelectItem(id);
    });
  };

  const selectedCount = selectedItems?.size ?? 0;

  /**
   * Whether selected rows have an inline action bar.
   *
   * Only for grids that gave the bar something to do. On a grid with no bulk
   * actions the bar would be only a count and Clear link, so those use the
   * floating bar at the foot.
   */
  const hasInlineSelectionBar =
    selectedCount > 0 &&
    ((bulkActions?.length ?? 0) > 0 || !!validationAction || !!enrichAction);

  const clearSelection = () => {
    if (onClearSelection) {
      onClearSelection();
      return;
    }
    Array.from(selectedItems ?? []).forEach((id) => onSelectItem?.(id));
  };

  // ---------- Floating bulk bar ----------
  const renderBulkBar = () => {
    // Never both: the inline bar already carries the count and the Clear.
    if (hasInlineSelectionBar) return null;
    if (!selectedItems || selectedItems.size === 0) return null;
    const ids     = Array.from(selectedItems);
    const actions = bulkActions || [];
    return (
      <div className="dt-bulkbar">
        <div className="dt-bulkbar__inner">
          <div className="dt-bulkbar__count">
            <span className="dt-bulkbar__num">{selectedItems.size}</span>
            <span>{selectedItems.size === 1 ? "selected" : "selected"}</span>
          </div>
          {actions.length > 0 && <div className="dt-bulkbar__sep" />}
          {actions.map((a) => (
            <button
              key={a.key}
              onClick={() => a.onClick(ids)}
              className={`dt-bulkbar__btn${a.danger ? " is-danger" : ""}`}
            >
              {a.icon}
              {a.label}
            </button>
          ))}
          <div className="dt-bulkbar__sep" />
          <button onClick={clearSelection} className="dt-bulkbar__clear">
            <svg viewBox="0 0 24 24" width="14" height="14">
              <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" d="m6 6 12 12M18 6 6 18"/>
            </svg>
            Clear
          </button>
        </div>
      </div>
    );
  };

  // ---------- Render ----------
  return (
    <GridDetailModeProvider value={detailMode}>
      {/* Detail view header */}
      {viewMode === "detail" && (
        <div className="dt-detail-header">
          {onBack && (
            <button
              onClick={onBack}
              style={{
                ...lessPriorityButtonStyle,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <svg viewBox="0 0 24 24" width="14" height="14">
                <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M15 6l-6 6 6 6"/>
              </svg>
              {backLabel}
            </button>
          )}
          <div className="dt-detail-header__info">
            <div className="dt-detail-header__top">
              {detailTitle && <h2 className="dt-detail-title">{detailTitle}</h2>}
              {typeof totalItems === "number" && (
                <span className="dt-count-pill">{totalItems.toLocaleString()} contacts</span>
              )}
            </div>
            {detailDescription && (
              <p className="dt-detail-desc">{detailDescription}</p>
            )}
          </div>
          {/* Refresh and the view builder belong to the list on screen, so they
              sit beside its name; the two actions that change the list stay
              pinned to the far right. */}
          {(onRefresh || headerActions) && (
            <div className="dt-detail-actions dt-detail-actions--inline">
              {onRefresh && (
                <GridRefreshButton onClick={onRefresh} loading={isRefreshing} />
              )}
              {headerActions}
            </div>
          )}
          <div className="dt-detail-actions dt-detail-actions--desktop">
            {onDownload && (
              <button type="button" className="dt-btn-default" onClick={onDownload}>
                <svg viewBox="0 0 24 24" width="14" height="14">
                  <path fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4M4 16v3a2 2 0 002 2h12a2 2 0 002-2v-3"/>
                </svg>
                Download
              </button>
            )}
            {onAddItem && (
              <button className="dt-btn-tertiary" onClick={onAddItem}>
                <svg viewBox="0 0 24 24" width="14" height="14">
                  <path fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" d="M12 5v14M5 12h14"/>
                </svg>
                Add contact
              </button>
            )}
          </div>
        </div>
      )}

      <div className="dt-custom-header-row">
        <div className="dt-custom-header-content">{customHeader}</div>
        {viewMode === "detail" && (onRefresh || onAddItem || onDownload || headerActions) && (
          <div className="dt-detail-actions dt-detail-actions--mobile">
            {onRefresh && (
              <GridRefreshButton onClick={onRefresh} loading={isRefreshing} />
            )}
            {headerActions}
            {onDownload && (
              <button type="button" className="dt-btn-default" onClick={onDownload}>
                <svg viewBox="0 0 24 24" width="14" height="14">
                  <path fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4M4 16v3a2 2 0 002 2h12a2 2 0 002-2v-3"/>
                </svg>
                Download
              </button>
            )}
            {onAddItem && (
              <button className="dt-btn-tertiary" onClick={onAddItem}>
                <svg viewBox="0 0 24 24" width="14" height="14">
                  <path fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" d="M12 5v14M5 12h14"/>
                </svg>
                Add contact
              </button>
            )}
          </div>
        )}
      </div>

      {actionBar}

      {/* Selection actions stay separate from the toolbar and pagination. */}
      {hasInlineSelectionBar && (
        <div className="dt-selbar">
          <span className="dt-selbar__count">
            <span className="dt-selbar__num">{selectedCount}</span>
            selected
          </span>

          <button type="button" className="dt-selbar__clear" onClick={clearSelection}>
            Clear
          </button>

          <span className="dt-selbar__sep" aria-hidden="true" />

          {/* The two run panels keep their own buttons rather than becoming
              plain actions: they double as the progress bar of a run that is
              still going, which a bare label cannot do. */}
          {validationAction && (
            <ValidateContactsButton
              label="Validate"
              onClick={validationAction.onClick}
              progress={validationAction.progress}
              title="Validation checks"
            />
          )}
          {enrichAction && (
            <ValidateContactsButton
              mode="enrich"
              onClick={enrichAction.onClick}
              progress={enrichAction.progress}
              title="Find missing emails, or fill and check any column with AI"
            />
          )}

          {(bulkActions ?? [])
            .filter((action) => !action.danger)
            .map((action) => (
              <button
                key={action.key}
                type="button"
                className="dt-selbar__btn"
                onClick={() => action.onClick(Array.from(selectedItems ?? []))}
                disabled={action.disabled}
                title={action.title || action.label}
              >
                {action.icon}
                {action.label}
              </button>
            ))}

          {(bulkActions ?? [])
            .filter((action) => action.danger)
            .map((action) => (
              <button
                key={action.key}
                type="button"
                className="dt-selbar__btn is-danger"
                onClick={() => action.onClick(Array.from(selectedItems ?? []))}
                disabled={action.disabled}
                title={action.title || action.label}
              >
                {action.icon}
                {action.label}
              </button>
            ))}

          <span className="dt-selbar__spacer" />
          <button type="button" className="dt-btn-tertiary" onClick={() => { setColumnSearch(""); setShowColumnPanel(true); }}>
            <svg viewBox="0 0 24 24" width="14" height="14">
              <rect x="3" y="4" width="6" height="16" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
              <rect x="11" y="4" width="6" height="16" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
              <rect x="19" y="4" width="2" height="16" rx="1" fill="currentColor" />
            </svg>
            Columns
            <span className="dt-muted dt-num">
              {visibleColumns.filter((column) => column.key !== "checkbox").length}/{columns.filter((column) => column.key !== "checkbox").length}
            </span>
          </button>
          {paginated && totalRecords > 0 && <div className="dt-selbar__pagination">
            <PaginationControls
              currentPage={currentPage}
              totalPages={totalPages}
              pageSize={pageSize}
              totalRecords={totalRecords}
              setCurrentPage={onPageChange}
              setPageSize={(size: any) => { setPageSize(size); onPageSizeChange?.(size); }}
              showPageSizeDropdown={!serverSidePagination || Boolean(onPageSizeChange)}
              pageSizeOptions={serverSidePagination ? [10, 20, 30, 40, 50, 100, 200, "All"] : undefined}
              pageLabel="Page:"
              showInfo={false}
            />
          </div>}
        </div>
      )}

      {/* The normal toolbar returns when the selection is cleared. */}
      {!hideSearch && !hasInlineSelectionBar && (
        <div className="dt-toolbar">
          <div className="dt-toolbar__left">
            <div className="dt-search">
              <svg viewBox="0 0 24 24" className="dt-search__icon">
                <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="1.7"/>
                <path stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" d="m20 20-3.5-3.5"/>
              </svg>
              <input
                type="text"
                placeholder="Search…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="dt-result-count">
              <span className="dt-result-count__num">{totalRecords.toLocaleString()}</span>
              <span>{totalRecords === 1 ? "item" : "items"}</span>
              {search && !serverSidePagination && <span className="dt-muted">· filtered from {processedData.length.toLocaleString()}</span>}
            </div>
          </div>

          <div className="dt-toolbar__right">
            {/* Validation + detail switch read as one control, so they share a frame. */}
            {(validationAction || enrichAction || showDetailToggle) && (
              <div className="dt-action-group">
                {validationAction && (
                  <ValidateContactsButton
                    onClick={validationAction.onClick}
                    progress={validationAction.progress}
                    disabled={validationAction.selectedCount === 0}
                    title={
                      validationAction.selectedCount === 0
                        ? "Select contact(s) to use validation checks"
                        : "Validation checks"
                    }
                  />
                )}
                {enrichAction && (
                  <ValidateContactsButton
                    mode="enrich"
                    onClick={enrichAction.onClick}
                    progress={enrichAction.progress}
                    disabled={enrichAction.selectedCount === 0}
                    title={
                      enrichAction.selectedCount === 0
                        ? "Select contact(s) to enrich"
                        : "Find missing emails, or fill and check any column with AI"
                    }
                  />
                )}
                {/* Inline-detail picker */}
                {showDetailToggle && (
                  <label
                    className={`dt-btn-tertiary dt-detail-select${showDetails ? " is-on" : ""}`}
                    title="Write each score's comments, sources and suggested corrections into the column instead of leaving them on hover."
                  >
                    Details
                    <select
                      value={detailMode}
                      onChange={(e) => setDetailMode(e.target.value as GridDetailMode)}
                      aria-label="Which scores show their detail in the column"
                    >
                      <option value="off">Off</option>
                      <option value="all">All</option>
                      <option value="updated">Updated</option>
                      <option value="incomplete">Not 100%</option>
                    </select>
                  </label>
                )}
              </div>
            )}

            {/* The Originals mode, where nothing else on the page offers it —
                the checks strip is its home, but the strip can be closed and
                the mode would then have no way back. Only on a grid that has
                originals to show: elsewhere it is a control over nothing. */}
            {originalLinks.originalKeys.size > 0 && !originalsPickerElsewhere && (
              <OriginalsPicker className="dt-originals" registers={false} />
            )}

            {/* Columns button */}
            <button className="dt-btn-tertiary" onClick={() => { setColumnSearch(""); setShowColumnPanel(true); }}>
              <svg viewBox="0 0 24 24" width="14" height="14">
                <rect x="3" y="4" width="6" height="16" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.7"/>
                <rect x="11" y="4" width="6" height="16" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.7"/>
                <rect x="19" y="4" width="2" height="16" rx="1" fill="currentColor"/>
              </svg>
              Columns
              <span className="dt-muted dt-num">
                {visibleColumns.filter((c) => c.key !== "checkbox").length}/{columns.filter((c) => c.key !== "checkbox").length}
              </span>
            </button>

            {/* Inline pagination */}
            <div className="dt-pagination-inline">
              <PaginationControls
                currentPage={currentPage}
                totalPages={totalPages}
                pageSize={pageSize}
                totalRecords={totalRecords}
                setCurrentPage={onPageChange}
                setPageSize={(s: any) => {
                  setPageSize(s);
                  onPageSizeChange?.(s);
                }}
                showPageSizeDropdown={!serverSidePagination || Boolean(onPageSizeChange)}
                pageSizeOptions={serverSidePagination ? [10, 20, 30, 40, 50, 100, 200, "All"] : undefined}
                pageLabel="Page:"
              />
            </div>
          </div>
        </div>
      )}

      {/* Table card */}
      <div className="dt-card">
        {topScrollWidth > 0 && (
          <div
            className="dt-scroll-top"
            ref={(node) => {
              topScrollRef.current = node;
              // The bar appears mid-session; start it where the grid already is.
              if (node && bodyScrollRef.current) node.scrollLeft = bodyScrollRef.current.scrollLeft;
            }}
            onScroll={syncScroll("top")}
            aria-hidden="true"
          >
            <div className="dt-scroll-top__spacer" style={{ width: topScrollWidth }} />
          </div>
        )}
        <div className="dt-scroll" ref={bodyScrollRef} onScroll={syncScroll("body")}>
          <table
            ref={tableRef}
            className={`dt-table${showDetails ? " dt-table--details" : ""}${abbreviateIcons ? " dt-table--abbr" : ""}`}
          >
            <thead>
              {headerBands.bands.length > 0 && (
                <tr className="dt-band-row">
                  {headerBands.bands.map((band, index) => (
                    <th
                      // The run's place in the band is its identity: two
                      // pieces of one split group are the same group.
                      key={`${band.key ?? "none"}-${index}`}
                      colSpan={band.span}
                      className={[
                        "dt-band",
                        band.key ? `dt-band--${band.key}` : "dt-band--none",
                      ].join(" ")}
                      // A blank stretch is spacing, not a heading over nothing.
                      scope={band.key ? "colgroup" : undefined}
                      aria-hidden={band.key ? undefined : true}
                    >
                      {band.key ? <span className="dt-band__label">{band.label}</span> : null}
                    </th>
                  ))}
                </tr>
              )}
              <tr>
                {leadingColumn && !showCheckboxes && leadingHeaderCell}
                {showProfileCol && !showCheckboxes && profileHeaderCell}
                {visibleColumns.map((column, columnIndex) => {
                  const isSorted = sortConfig.key === column.key;
                  const fullLabel = columnNameMap?.[column.key] || column.label;
                  // Shortened only under a band carrying the group's name.
                  // The full name stays on the drag chip, the tooltip and the
                  // screen-reader label: those are read away from the band,
                  // where "Score" alone would not say score of what.
                  const displayLabel = headerBands.shortLabels.get(column.key) ?? fullLabel;
                  const isIconColumn = iconColumnKeys.has(normalizeAttributeKey(column.key));
                  const headerIcon =
                    headerIcons?.[column.key] ??
                    headerIcons?.[normalizeAttributeKey(column.key)];
                  // A snapshot pinned beside its own column cannot be
                  // dragged anywhere: the mode puts it back. Better that the
                  // heading does not offer the grip than that the drag lands
                  // and nothing moves — move the column it belongs to instead.
                  const pinnedOriginal =
                    originalsMode === "separate" &&
                    originalLinks.baseByOriginal.has(column.key);
                  const movable = column.key !== "checkbox" && !pinnedOriginal;
                  // A heading with no glyph has nothing to stand in for its
                  // words, so it is never offered the minimise control.
                  const collapsible = movable && isCollapsible(column.key) && !!headerIcon;
                  const collapsed = collapsible && isCollapsed(column.key);
                  // A folded heading is one icon wide: a click on it opens the
                  // column again rather than sorting by a column you can't read.
                  const sortable = movable && column.sortable !== false && !collapsed;
                  const glyph = headerIcon ? (
                    typeof headerIcon === "string" ? <img src={headerIcon} alt="" /> : headerIcon
                  ) : null;
                  const headerCell = (
                    <th
                      key={column.key}
                      onClick={() => sortable && handleSort(column.key)}
                      style={{
                        width: collapsed ? COLLAPSED_COLUMN_WIDTH : column.width,
                        cursor: sortable ? "pointer" : "default",
                      }}
                      className={[
                        column.key === "checkbox" ? "dt-th-check" : "",
                        movable ? "dt-th--movable" : "",
                        originalLinks.originalKeys.has(column.key) ? "dt-th--original" : "",
                        collapsed ? "dt-th--collapsed" : "",
                        headerDragKey === column.key ? "is-dragging" : "",
                        headerDragOverKey === column.key && headerDragKey !== column.key
                          ? "is-drop-target"
                          : "",
                        // The mark goes on the edge the column would land
                        // against, which is the far edge when it is travelling
                        // right and the near one when it is travelling left.
                        headerDragOverKey === column.key && headerDragIndex > -1
                          && headerDragIndex < columnIndex
                          ? "is-drop-after"
                          : "",
                        landedKey === column.key ? "is-landed" : "",
                      ].filter(Boolean).join(" ")}
                      onDragOver={movable ? (e) => {
                        if (!headerDragKey || headerDragKey === column.key) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (headerDragOverKey !== column.key) setHeaderDragOverKey(column.key);
                      } : undefined}
                      onDragLeave={movable ? (e) => {
                        // Crossing from the heading onto one of its own
                        // buttons is still inside the heading: dropping the
                        // mark there would make it flicker under the cursor.
                        const to = e.relatedTarget as Node | null;
                        if (to && e.currentTarget.contains(to)) return;
                        setHeaderDragOverKey((current) => (current === column.key ? null : current));
                      } : undefined}
                      onDrop={movable ? (e) => {
                        e.preventDefault();
                        const from = headerDragKey || e.dataTransfer.getData("text/plain");
                        endHeaderDrag();
                        setLandedColumn(from);
                        moveColumn(from, column.key);
                      } : undefined}
                    >
                      {column.key === "checkbox" ? (
                        <input
                          type="checkbox"
                          className="dt-checkbox"
                          checked={allSelected}
                          ref={(el) => { if (el) el.indeterminate = someSelected && !allSelected; }}
                          onChange={(e) => handleSelectAll(e.target.checked)}
                        />
                      ) : (
                        <span className="dt-th-wrap">
                          <span className="dt-th-tools">
                            <button
                              type="button"
                              className="dt-th-grip"
                              draggable
                              onDragStart={(e) => {
                                setHeaderDragKey(column.key);
                                lastGhostXRef.current = e.clientX;
                                captureColumnPreview(e.currentTarget, fullLabel);
                                e.dataTransfer.effectAllowed = "move";
                                // Firefox only starts a drag when data is set,
                                // and only accepts a drag picture afterwards.
                                e.dataTransfer.setData("text/plain", column.key);
                                const blank = getBlankDragImage();
                                if (blank) {
                                  try { e.dataTransfer.setDragImage(blank, 0, 0); } catch { /* keep the default picture */ }
                                }
                              }}
                              onDragEnd={endHeaderDrag}
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => {
                                const moves: Record<string, "left" | "right" | "start" | "end"> = {
                                  ArrowLeft: "left",
                                  ArrowRight: "right",
                                  Home: "start",
                                  End: "end",
                                };
                                const move = moves[e.key];
                                if (!move) return;
                                e.preventDefault();
                                e.stopPropagation();
                                moveColumnByKeyboard(column.key, move);
                              }}
                              title={`Drag to reorder ${fullLabel} · Arrow keys to move it`}
                              aria-label={`Move ${fullLabel} column`}
                              aria-keyshortcuts="ArrowLeft ArrowRight Home End"
                            >
                              <svg viewBox="0 0 12 8" aria-hidden="true">
                                {[2, 6, 10].map((cx) =>
                                  [2, 6].map((cy) => (
                                    <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1" fill="currentColor" />
                                  ))
                                )}
                              </svg>
                            </button>
                            {collapsible && (
                              <button
                                type="button"
                                className="dt-th-fold"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setColumnCollapsed(column.key, !collapsed);
                                }}
                                aria-expanded={!collapsed}
                                title={collapsed
                                  ? `Show ${fullLabel} again`
                                  : `Minimise ${fullLabel} to its icon`}
                                aria-label={collapsed
                                  ? `Expand ${fullLabel} column`
                                  : `Minimise ${fullLabel} column`}
                              >
                                <svg viewBox="0 0 12 12" aria-hidden="true">
                                  {collapsed ? (
                                    <path
                                      d="M4.6 2.2 1 6l3.6 3.8M7.4 2.2 11 6l-3.6 3.8"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="1.5"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    />
                                  ) : (
                                    <path
                                      d="M2 6h8"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="1.5"
                                      strokeLinecap="round"
                                    />
                                  )}
                                </svg>
                              </button>
                            )}
                          </span>
                          {collapsed ? (
                            <button
                              type="button"
                              className="dt-th-stub"
                              onClick={(e) => {
                                e.stopPropagation();
                                setColumnCollapsed(column.key, false);
                              }}
                              title={`${fullLabel} — minimised. Click to show it again.`}
                              aria-label={`Expand ${fullLabel} column`}
                            >
                              <span className="dt-th-icon" aria-hidden="true">{glyph}</span>
                            </button>
                          ) : (
                            <span
                              className={`dt-th-label${headerIcon ? " dt-th-label--stacked" : ""}`}
                            >
                              {glyph && (
                                <span className="dt-th-icon" aria-hidden="true">{glyph}</span>
                              )}
                              {isIconColumn ? (
                                <abbr className="dt-th-abbr dt-th-text" title={fullLabel}>
                                  <span className="dt-th-abbr__short">
                                    {abbreviateLabel(displayLabel)}
                                  </span>
                                  <span className="dt-th-abbr__full">{displayLabel}</span>
                                </abbr>
                              ) : (
                                <span className="dt-th-text">{displayLabel}</span>
                              )}
                              {sortable && (
                                <svg viewBox="0 0 24 24" className={`dt-sort-icon${isSorted ? " is-active" : ""}`}>
                                  {isSorted && sortConfig.direction === "asc" ? (
                                    <path fill="currentColor" d="M12 6l5 7H7z"/>
                                  ) : isSorted ? (
                                    <path fill="currentColor" d="M12 18l-5-7h10z"/>
                                  ) : (
                                    <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" d="M7 4v16m0 0-3-3m3 3 3-3M17 4v16m0-16 3 3m-3-3-3 3"/>
                                  )}
                                </svg>
                              )}
                            </span>
                          )}
                        </span>
                      )}
                    </th>
                  );
                  if (column.key === "checkbox" && (leadingColumn || showProfileCol)) {
                    return (
                      <React.Fragment key={column.key}>
                        {headerCell}
                        {leadingHeaderCell}
                        {profileHeaderCell}
                      </React.Fragment>
                    );
                  }
                  return headerCell;
                })}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={totalColSpan} className="dt-state-cell">
                    <div className="dt-loading">
                      <span className="dt-spinner" />
                      Loading…
                    </div>
                  </td>
                </tr>
              ) : displayData.length === 0 ? (
                <tr>
                  <td colSpan={totalColSpan} className="dt-state-cell">
                    <div className="dt-empty">
                      <div className="dt-empty__icon">
                        <svg viewBox="0 0 24 24" width="22" height="22">
                          <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="1.7"/>
                          <path stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" d="m20 20-3.5-3.5"/>
                        </svg>
                      </div>
                      <div className="dt-empty__title">
                        {search ? "No items match your search" : "No items found"}
                      </div>
                      <div className="dt-empty__sub">
                        {search ? "Try a different search term." : "Add items to see them here."}
                      </div>
                      {search && (
                        <button className="dt-empty__clear" onClick={() => setSearch("")}>
                          Clear search
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                displayData.map((item, index) => {
                  const id         = item[primaryKey]?.toString();
                  const isSelected = !!selectedItems?.has(id);
                  // Which of this row's cells a validation or enrichment run
                  // rewrote, so they can be told apart from what was uploaded.
                  const enriched   = enrichedByRow.get(item) ?? {};
                  return (
                    <tr key={id || index} className={isSelected ? "is-selected" : ""}>
                      {leadingColumn && !showCheckboxes && renderLeadingBodyCell(item)}
                      {showProfileCol && !showCheckboxes && renderProfileBodyCell(item)}
                      {visibleColumns.map((column, columnIndex) => {
                        // The drop mark runs the height of the grid, not just
                        // the heading, so the landing place is readable while
                        // the eye is down among the rows.
                        const dropEdge = headerDragOverKey === column.key
                          && headerDragKey !== column.key
                          ? [
                              "dt-td--drop-target",
                              headerDragIndex > -1 && headerDragIndex < columnIndex
                                ? "dt-td--drop-after"
                                : "",
                            ].filter(Boolean).join(" ")
                          : "";
                        // A minimised column keeps its cells so the row stays
                        // one piece, but shows none of their values: the point
                        // of folding it was to stop reading them.
                        if (isCollapsed(column.key)) {
                          return (
                            <td
                              key={column.key}
                              className={[
                                "dt-td--collapsed",
                                headerDragKey === column.key ? "dt-td--carried" : "",
                                landedKey === column.key ? "dt-td--landed" : "",
                                dropEdge,
                              ].filter(Boolean).join(" ")}
                              title={`${columnNameMap?.[column.key] || column.label} is minimised`}
                            >
                              <span aria-hidden="true">·</span>
                            </td>
                          );
                        }
                        const isNameCol = ["name", "full_name", "first_name"].includes(column.key);
                        const hasCustomFormatter = !!customFormatters[column.key];
                        // The whole column lifts, not just its heading: it is
                        // the column that is moving, and the cells are how a
                        // person recognises which one they have hold of.
                        const carried = headerDragKey === column.key;
                        // Tinted when a check has rewritten this cell, or is
                        // offering to. Keyed in lower case because a generated
                        // column keeps whatever casing the row carried.
                        const mark = column.key === "checkbox"
                          ? undefined
                          : enriched[column.key.toLowerCase()];
                        // A researched answer runs to paragraphs, so it opens
                        // in a card of its own. A change still waiting on this
                        // cell keeps its card: that one asks for a decision.
                        const insight = hasCustomFormatter || mark?.state === "proposed"
                          ? null
                          : insightAnswerFor(item, column.key, columnNameMap?.[column.key] || column.label);
                        const content = insight
                          ? <InsightAnswerCell answer={insight} />
                          : isNameCol && !hasCustomFormatter
                            ? renderNameCell(item)
                            : getFormattedValue(item, column, index);
                        // Under mode: what this cell used to say, beneath what
                        // it says now. Only where a snapshot was kept — a run
                        // without "Keep originals" destroyed the old value, and
                        // a line guessed from anywhere else would be a claim
                        // the record cannot support.
                        const originalKey = originalsUnder
                          ? originalLinks.originalByBase.get(column.key)
                          : undefined;
                        const wasValue = originalKey
                          ? originalLineText(item[originalKey], item[column.key])
                          : "";
                        const bodyCell = (
                          <td
                            key={column.key}
                            className={[
                              column.key === "checkbox" ? "dt-td-check" : "",
                              mark ? `dt-td--${mark.state}` : "",
                              originalLinks.originalKeys.has(column.key) ? "dt-td--original" : "",
                              carried ? "dt-td--carried" : "",
                              landedKey === column.key ? "dt-td--landed" : "",
                              dropEdge,
                            ].filter(Boolean).join(" ")}
                          >
                            {mark && !insight
                              ? <EnrichedValueCell mark={mark}>{content}</EnrichedValueCell>
                              : content}
                            {wasValue && (
                              <del
                                className="dt-original"
                                title={`Original ${(columnNameMap?.[column.key] || column.label).toLowerCase()} · ${wasValue}`}
                              >
                                {wasValue.length > MAX_CELL_CHARS
                                  ? wasValue.slice(0, MAX_CELL_CHARS).trimEnd() + "\u2026"
                                  : wasValue}
                              </del>
                            )}
                          </td>
                        );
                        if (column.key === "checkbox" && (leadingColumn || showProfileCol)) {
                          return (
                            <React.Fragment key={column.key}>
                              {bodyCell}
                              {renderLeadingBodyCell(item)}
                              {renderProfileBodyCell(item)}
                            </React.Fragment>
                          );
                        }
                        return bodyCell;
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Bottom pagination */}
        {paginated && totalRecords > 0 && (
          <div className="dt-pagination-bottom">
            <PaginationControls
              currentPage={currentPage}
              totalPages={totalPages}
              pageSize={pageSize}
              totalRecords={totalRecords}
                setCurrentPage={onPageChange}
                setPageSize={(s: any) => {
                  setPageSize(s);
                  onPageSizeChange?.(s);
                }}
                showPageSizeDropdown={!serverSidePagination || Boolean(onPageSizeChange)}
                pageSizeOptions={serverSidePagination ? [10, 20, 30, 40, 50, 100, 200, "All"] : undefined}
              pageLabel="Page:"
            />
          </div>
        )}
      </div>

      {/* Keep the fixed bar outside scrolling table containers. */}
      {typeof document !== "undefined" && createPortal(renderBulkBar(), document.body)}

      {/* The carried column itself, outside the grid's own scrolling boxes. */}
      {typeof document !== "undefined" && headerDragKey && createPortal(
        <div className="dt-drag-ghost" ref={dragGhostRef} aria-hidden="true">
          <div
            className="dt-drag-ghost__card"
            style={{ width: headerDragPreview?.width || 180 }}
          >
            <div className="dt-drag-ghost__head">
              <svg viewBox="0 0 12 8" className="dt-drag-ghost__grip" aria-hidden="true">
                {[2, 6, 10].map((cx) =>
                  [2, 6].map((cy) => (
                    <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1" fill="currentColor" />
                  ))
                )}
              </svg>
              <span className="dt-drag-ghost__title">{headerDragLabel}</span>
            </div>
            <div className="dt-drag-ghost__rows">
              {(headerDragPreview?.values || []).map((value, i) => (
                <div className="dt-drag-ghost__cell" key={i} style={{ animationDelay: `${i * 22}ms` }}>
                  {value || "—"}
                </div>
              ))}
            </div>
            {!!headerDragPreview?.hidden && (
              <div className="dt-drag-ghost__more">
                +{headerDragPreview.hidden} more {headerDragPreview.hidden === 1 ? "row" : "rows"}
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Column visibility side panel */}
      <CommonSidePanel
        isOpen={showColumnPanel}
        onClose={() => setShowColumnPanel(false)}
        title="Columns"
        width={360}
        children={
          <div className="dt-cols-panel">
            <input
              className="dt-cols-panel__search"
              type="search"
              value={columnSearch}
              onChange={(e) => setColumnSearch(e.target.value)}
              placeholder="Search columns"
              aria-label="Search columns"
            />
            <div className="dt-cols-panel__actions">
              <button
                className="dt-link-btn"
                onClick={() => {
                  const updated = [
                    ...columns.filter((c) => c.key === "checkbox" || c.visible),
                    ...columns.filter((c) => c.key !== "checkbox" && !c.visible).map((c) => ({ ...c, visible: true })),
                  ];
                  setColumns(updated);
                  onColumnsChange?.(updated);
                }}
              >
                Select all
              </button>
              <span className="dt-muted">·</span>
              <button
                className="dt-link-btn dt-link-btn--muted"
                onClick={() => {
                  // Restore the original sequence as well as default visibility.
                  const natural = naturalOrderRef.current;
                  const ordered = natural.length > 0
                    ? [...columns].sort((a, b) => natural.indexOf(a.key) - natural.indexOf(b.key))
                    : columns;

                  const updated = ordered.map((c) =>
                    c.key === "checkbox" ? c : { ...c, visible: getDefaultVisibility(c.key, c.type) }
                  );

                  setColumns(updated);

                  // Folded headings are part of the layout the user is asking
                  // to be rid of, and a column left folded after a reset is a
                  // column they can no longer explain.
                  setCollapsedColumns(new Set<string>());
                  writeCollapsedColumns(new Set<string>());

                  // onResetColumns clears the stored layout; falling back to
                  // onColumnsChange would just save the defaults straight back.
                  if (onResetColumns) onResetColumns();
                  else onColumnsChange?.(updated);
                }}
              >
                Reset to default
              </button>
            </div>

            <p className="dt-cols-panel__hint">
              Drag the handle — here or on the column heading itself — to change
              the column order. Your layout is saved for everyone on this account
              and applies to every list and segment.
            </p>

            <div className="dt-cols-panel__list">
              {panelColumns.map((column) => (
                <div
                  key={column.key}
                  className={
                    "dt-col-row" +
                    (column.visible ? " is-on" : "") +
                    (dragKey === column.key ? " is-dragging" : "") +
                    (dragOverKey === column.key && dragKey !== column.key ? " is-drop-target" : "")
                  }
                  draggable
                  onDragStart={(e) => {
                    setDragKey(column.key);
                    e.dataTransfer.effectAllowed = "move";
                    // Firefox only starts a drag when data is set.
                    e.dataTransfer.setData("text/plain", column.key);
                  }}
                  onDragOver={(e) => {
                    if (columns.find((c) => c.key === dragKey)?.visible !== column.visible) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverKey !== column.key) setDragOverKey(column.key);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = dragKey || e.dataTransfer.getData("text/plain");
                    moveColumn(from, column.key);
                    setDragKey(null);
                    setDragOverKey(null);
                  }}
                  onDragEnd={() => { setDragKey(null); setDragOverKey(null); }}
                  onClick={() => toggleColumn(column.key)}
                >
                  <span
                    className="dt-col-row__grip"
                    aria-hidden="true"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <svg viewBox="0 0 16 16" width="12" height="12">
                      <circle cx="5.5" cy="3"  r="1.35" fill="currentColor"/>
                      <circle cx="10.5" cy="3"  r="1.35" fill="currentColor"/>
                      <circle cx="5.5" cy="8"  r="1.35" fill="currentColor"/>
                      <circle cx="10.5" cy="8"  r="1.35" fill="currentColor"/>
                      <circle cx="5.5" cy="13" r="1.35" fill="currentColor"/>
                      <circle cx="10.5" cy="13" r="1.35" fill="currentColor"/>
                    </svg>
                  </span>
                  <input
                    type="checkbox"
                    className="dt-checkbox"
                    checked={column.visible}
                    aria-label={columnNameMap?.[column.key] || column.label}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleColumn(column.key)}
                  />
                  <div className="dt-col-row__text">
                    <div className="dt-col-row__label">
                      {columnNameMap?.[column.key] || column.label}
                    </div>
                    <div className="dt-col-row__type">{column.type || "text"}</div>
                  </div>
                  {column.visible && (
                    <svg viewBox="0 0 24 24" className="dt-col-row__check">
                      <path fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" d="m5 12 5 5 9-11"/>
                    </svg>
                  )}
                </div>
              ))}
              {columnSearchTerm && panelColumns.length === 0 && <p className="dt-cols-panel__empty">No columns found.</p>}
            </div>
          </div>
        }
        footerContent={
          <div className="dt-cols-footer">
            <div>
              Visible: <strong>{columns.filter((c) => c.visible && c.key !== "checkbox").length}</strong>
            </div>
            <div>
              Hidden: <strong>{columns.filter((c) => !c.visible && c.key !== "checkbox").length}</strong>
            </div>
          </div>
        }
      />
    </GridDetailModeProvider>
  );
};

// ---------- Internal helper ----------
/**
 * Applies a saved client layout to a column list: visibility from the layout,
 * order from the layout's position. Columns the layout has never seen (a new
 * custom attribute, a newly returned field) keep their default visibility and
 * are appended after the saved ones. The selection checkbox always leads.
 */
function applyLayout(
  cols: ColumnConfig[],
  layout: ColumnPreference[],
  groups?: ColumnGroup[]
): ColumnConfig[] {
  if (!layout || layout.length === 0) return cols;

  const positionByKey = new Map<string, ColumnPreference>();
  layout.forEach((pref, index) => {
    positionByKey.set(pref.columnKey, { ...pref, sortOrder: index });
  });

  const checkbox: ColumnConfig[] = [];
  const saved: ColumnConfig[]    = [];
  const appended: ColumnConfig[] = [];

  cols.forEach((col) => {
    if (col.key === "checkbox") { checkbox.push(col); return; }

    const pref = positionByKey.get(col.key);
    if (pref) saved.push({ ...col, visible: pref.isVisible });
    else appended.push(col);
  });

  saved.sort(
    (a, b) => (positionByKey.get(a.key)!.sortOrder) - (positionByKey.get(b.key)!.sortOrder)
  );

  /*
   * A column that joins a group a user already has goes in beside its
   * siblings, not at the far end with the other newcomers.
   *
   * The end is the right place for a new column nobody asked for — it is out
   * of the way and easy to find. It is the wrong place for one that only means
   * anything next to the column it belongs with: "Company" four columns right
   * of every other heading, under a band of its own, says nothing about the
   * check that produced it. So a newcomer with a group is placed against the
   * nearest sibling already in the layout, in the order the group declares.
   *
   * Only the newcomer moves. Gathering the whole group would be tidier and
   * quite wrong — a user whose saved layout puts Email near the name has put
   * it there on purpose, and a new column elsewhere in its group is no reason
   * to drag it across the grid.
   */
  if (groups?.length && appended.length) {
    const groupByKey = new Map<string, ColumnGroup>();
    groups.forEach((group) => group.columns.forEach((key) => groupByKey.set(key, group)));

    const placed = appended.filter((col) => {
      const group = groupByKey.get(col.key);
      if (!group) return false;

      const rank = group.columns.indexOf(col.key);
      // Nearest sibling already present, preferring the one this column should
      // follow; failing that, the one it should precede.
      const before = group.columns.slice(0, rank).reverse()
        .map((key) => saved.findIndex((c) => c.key === key)).find((index) => index > -1);
      const after = group.columns.slice(rank + 1)
        .map((key) => saved.findIndex((c) => c.key === key)).find((index) => index > -1);

      if (before !== undefined) saved.splice(before + 1, 0, col);
      else if (after !== undefined) saved.splice(after, 0, col);
      else return false;

      return true;
    });

    return [
      ...checkbox,
      ...saved,
      ...appended.filter((col) => !placed.includes(col)),
    ];
  }

  return [...checkbox, ...saved, ...appended];
}

export default DynamicContactsTable;
