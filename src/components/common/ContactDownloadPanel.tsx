import React, { useEffect, useMemo, useState } from "react";
import CommonSidePanel from "./CommonSidePanel";

export type DownloadColumn = { key: string; header: string; getValue?: (contact: any) => any };
export type DownloadFormat = "csv" | "xlsx";
export type DownloadMode = "populated" | "all" | "visible" | "manual";

type Props = {
  isOpen: boolean;
  onClose: () => void;
  contacts: any[];
  columns: DownloadColumn[];
  visibleColumnKeys?: string[];
  loading?: boolean;
  chosenIds?: string[];
  onDownload: (keys: string[], format: DownloadFormat, chosenOnly: boolean, mode: DownloadMode, emptyColumnsExcluded: number) => void;
};

const ContactDownloadPanel: React.FC<Props> = ({ isOpen, onClose, contacts, columns, visibleColumnKeys, loading = false, chosenIds, onDownload }) => {
  const [contactScope, setContactScope] = useState<"all" | "chosen">("all");
  const [mode, setMode] = useState<DownloadMode>("populated");
  const [selected, setSelected] = useState<string[]>([]);
  const [format, setFormat] = useState<DownloadFormat>("xlsx");
  const [search, setSearch] = useState("");
  const [columnTab, setColumnTab] = useState<"system" | "custom">("system");
  const exportContacts = useMemo(() => contactScope === "chosen"
    ? contacts.filter((contact) => chosenIds?.includes(String(contact.id))) : contacts, [contactScope, contacts, chosenIds]);
  const populated = useMemo(() => columns.filter((column) => exportContacts.some((contact) => {
    const value = column.getValue ? column.getValue(contact) : contact[column.key];
    return value !== null && value !== undefined && value !== "";
  })), [columns, exportContacts]);
  const activeKeys = mode === "populated" ? populated.map((column) => column.key)
    : mode === "all" ? columns.map((column) => column.key)
    : mode === "visible" ? (visibleColumnKeys ?? []).filter((key) => columns.some((column) => column.key === key))
    : selected;

  useEffect(() => {
    if (isOpen) { setContactScope("all"); setMode("populated"); setSelected([]); setFormat("xlsx"); setSearch(""); setColumnTab("system"); }
  }, [isOpen]);

  const visibleColumns = columns.filter((column) =>
    column.key.startsWith("custom_") === (columnTab === "custom") &&
    column.header.toLowerCase().includes(search.toLowerCase()));
  return <CommonSidePanel isOpen={isOpen} onClose={onClose} title="Download contacts" width={520}
    footerContent={<>
      <span className="text-sm font-medium">{loading ? "Loading contacts..." : `${exportContacts.length.toLocaleString()} contacts · ${activeKeys.length} columns`}</span>
      <button type="button" className="button primary" disabled={loading || !activeKeys.length || !exportContacts.length}
        onClick={() => onDownload(activeKeys, format, contactScope === "chosen", mode, mode === "populated" ? columns.length - populated.length : 0)}>Download</button>
    </>}>
    <p className="mb-5 text-sm text-gray-500">Export contacts from your current list, view or segment.</p>
    {chosenIds && <>
      <label className="mb-1 block text-sm font-semibold">Contacts to download</label>
      <select value={contactScope} onChange={(event) => setContactScope(event.target.value as "all" | "chosen")}
        className="mb-4 w-full rounded-lg border border-gray-300 p-2 text-sm">
        <option value="all">All contacts ({contacts.length.toLocaleString()})</option>
        <option value="chosen">Chosen contacts ({chosenIds.length.toLocaleString()})</option>
      </select>
    </>}
    <label className="mb-1 block text-sm font-semibold">Columns to download</label>
    <select value={mode} onChange={(event) => setMode(event.target.value as DownloadMode)}
      className="w-full rounded-lg border border-gray-300 p-2 text-sm">
      <option value="populated">All populated columns</option>
      <option value="all">All columns (including empty)</option>
      <option value="visible">All visible columns</option>
      <option value="manual">Choose columns manually</option>
    </select>
    {mode === "populated" ?
      <p className="mt-1 text-xs text-gray-500">{columns.length - populated.length} completely empty columns will be excluded.</p> :
      mode === "all" ? <p className="mt-1 text-xs text-gray-500">Empty columns will also be included.</p> :
      mode === "visible" ? <p className="mt-1 text-xs text-gray-500">Exports columns shown in this grid, including empty ones.</p> :
      <div className="mt-3 rounded-lg border border-gray-200 p-3">
        <div className="mb-3 flex border-b border-gray-200" role="tablist" aria-label="Column types">
          {(["system", "custom"] as const).map((tab) => <button key={tab} type="button" role="tab"
            aria-selected={columnTab === tab} onClick={() => { setColumnTab(tab); setSearch(""); }}
            className={`flex-1 border-b-2 pb-2 text-sm font-semibold ${columnTab === tab
              ? "border-[#238552] text-[#238552]" : "border-transparent text-gray-500 hover:text-[#238552]"}`}>
            {tab === "system" ? "System columns" : "Custom columns"}
          </button>)}
        </div>
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search columns..."
          className="mb-2 w-full rounded border border-gray-300 p-2 text-sm" />
        <div className="mb-2 flex gap-4 text-xs text-[#238552]">
          <button type="button" onClick={() => setSelected(populated.map((column) => column.key))}>Select populated</button>
          <button type="button" onClick={() => setSelected(columns.map((column) => column.key))}>Select all</button>
          <button type="button" onClick={() => setSelected([])}>Clear</button>
        </div>
        <div className="max-h-64 overflow-y-auto overscroll-contain border-t border-gray-100 pt-2 pb-4">
          {visibleColumns.map((column) => <label key={column.key} className="flex min-h-8 items-center gap-2 py-1 text-sm">
            <input type="checkbox" checked={selected.includes(column.key)} onChange={(event) => setSelected((current) => event.target.checked
              ? [...current, column.key] : current.filter((key) => key !== column.key))} />
            <span className="min-w-0 flex-1 break-words">{column.header}</span>
            <span className="shrink-0 text-xs text-gray-500">{exportContacts.length ? Math.round(100 * exportContacts.filter((contact) => {
              const value = column.getValue ? column.getValue(contact) : contact[column.key];
              return value !== null && value !== undefined && value !== "";
            }).length / exportContacts.length) : 0}%</span>
          </label>)}
          {visibleColumns.length === 0 && <p className="py-2 text-sm text-gray-500">No columns found.</p>}
        </div>
      </div>}
    <fieldset className="mt-5 flex gap-6 text-sm">
      <legend className="mb-2 font-semibold">File format</legend>
      <label><input type="radio" checked={format === "xlsx"} onChange={() => setFormat("xlsx")} /> Excel (.xlsx)</label>
      <label><input type="radio" checked={format === "csv"} onChange={() => setFormat("csv")} /> CSV (.csv)</label>
    </fieldset>
  </CommonSidePanel>;
};

export default ContactDownloadPanel;
