import API_BASE_URL from "../../config";
import store from "../../Redux/store";
import type { DownloadColumn, DownloadFormat, DownloadMode } from "./ContactDownloadPanel";

type DownloadDetails = {
  clientId: number;
  sourceType: "List" | "View" | "Segment";
  sourceName: string;
  sourceId: number;
  contactCount: number;
  chosenOnly: boolean;
  mode: DownloadMode;
  emptyColumnsExcluded: number;
  columns: DownloadColumn[];
  format: DownloadFormat;
  filename: string;
};

export async function notifyContactDownload(details: DownloadDetails): Promise<void> {
  const auth = store.getState().auth;
  const userAgent = navigator.userAgent;
  const browser = /Edg\//.test(userAgent) ? "Edge" : /Chrome\//.test(userAgent) ? "Chrome"
    : /Firefox\//.test(userAgent) ? "Firefox" : /Safari\//.test(userAgent) ? "Safari" : "Not available";
  const operatingSystem = /Windows/.test(userAgent) ? "Windows" : /Mac OS/.test(userAgent) ? "macOS"
    : /Android/.test(userAgent) ? "Android" : /iPhone|iPad/.test(userAgent) ? "iOS" : /Linux/.test(userAgent) ? "Linux" : "Not available";
  const response = await fetch(`${API_BASE_URL}/api/Crm/contact-download-notification`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}) },
    body: JSON.stringify({
      clientId: details.clientId,
      sourceType: details.sourceType,
      sourceName: details.sourceName,
      sourceId: details.sourceId,
      contactSelection: details.chosenOnly ? "Chosen contacts" : "All contacts",
      contactCount: details.contactCount,
      columnSelection: {
        manual: "Manually selected",
        all: "All columns",
        visible: "All visible columns",
        populated: "All populated columns",
      }[details.mode],
      columns: details.columns.map((column) => column.header),
      emptyColumnsExcluded: details.emptyColumnsExcluded,
      fileFormat: details.format === "xlsx" ? "Excel" : "CSV",
      fileName: `${details.filename}.${details.format}`,
      pageUrl: window.location.href,
      sourceLocation: `Contacts > ${details.sourceType === "List" ? "Lists" : details.sourceType === "View" ? "Views" : "Segments"}`,
      browser,
      operatingSystem,
      device: /Mobi|Android|iPhone/.test(userAgent) ? "Mobile" : "Desktop",
      browserLanguage: navigator.language,
    }),
  });
  if (!response.ok) throw new Error(`Download notification failed (${response.status})`);
}
