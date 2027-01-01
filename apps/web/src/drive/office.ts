const OFFICE_EXTENSIONS = new Set([
  "doc",
  "docm",
  "docx",
  "dot",
  "dotm",
  "dotx",
  "odp",
  "ods",
  "odt",
  "otp",
  "ots",
  "ott",
  "pot",
  "potx",
  "pps",
  "ppsx",
  "ppt",
  "pptm",
  "pptx",
  "rtf",
  "xls",
  "xlsm",
  "xlsx",
  "xlt",
  "xltx",
]);

/** True for the document, spreadsheet and presentation types an office editor opens. */
export function isOfficeFileName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return false;
  return OFFICE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}
