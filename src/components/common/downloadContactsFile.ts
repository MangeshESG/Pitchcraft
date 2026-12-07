import { formatIsoDate } from "./dateTimePreferences";
import type { DownloadColumn, DownloadFormat } from "./ContactDownloadPanel";

export async function downloadContactsFile(contacts: any[], columns: DownloadColumn[], filename: string, format: DownloadFormat) {
  const headers = columns.map((column) => column.header);
  const rows = contacts.map((contact) => columns.map((column) => {
    let value = column.getValue ? column.getValue(contact) : contact[column.key];
    if (value === null || value === undefined) return "";
    if (["hasLinkedInInfo", "hasWebSearchData", "hasNotes", "hasOpened", "hasClicked"].includes(column.key) && typeof value === "boolean")
      return value ? "Yes" : "No";
    if (["created_at", "updated_at", "email_sent_at"].includes(column.key) && value)
      value = formatIsoDate(value);
    return String(value);
  }));

  if (format === "xlsx") {
    const XLSX = await import("xlsx");
    const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Contacts");
    XLSX.writeFile(book, `${filename}.xlsx`);
    return;
  }

  const escape = (value: string) => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const csv = "\uFEFF" + [headers, ...rows].map((row) => row.map(escape).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
