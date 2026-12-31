import { strToU8, zipSync } from "fflate";

export type Workbook = Record<string, unknown[][]>;
export function archive(files: Record<string, string | Uint8Array>) {
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, value]) => [name, typeof value === "string" ? strToU8(value) : value]),
    ),
    { level: 4 },
  );
}

function xml(v: unknown) {
  return String(v ?? "")
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const sheetNS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
function relationships(type: string, targets: string[]) {
  return (
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    targets
      .map((target, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + rel + "/" + type + '" Target="' + target + '"/>')
      .join("") +
    "</Relationships>"
  );
}
function officeParts(types: Record<string, string>) {
  return {
    "_rels/.rels": relationships("officeDocument", [Object.keys(types)[0]]),
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      Object.entries(types)
        .map(
          ([name, type]) =>
            '<Override PartName="/' +
            name +
            '" ContentType="application/vnd.openxmlformats-officedocument.' +
            type +
            '+xml"/>',
        )
        .join("") +
      "</Types>",
  };
}
export function workbook(sheets: Workbook) {
  const entries = Object.entries(sheets);
  const targets = entries.map((_, i) => "worksheets/sheet" + (i + 1) + ".xml");
  const files: Record<string, string> = {
    "xl/_rels/workbook.xml.rels": relationships("worksheet", targets),
    "xl/workbook.xml":
      '<workbook xmlns="' +
      sheetNS +
      '" xmlns:r="' +
      rel +
      '"><sheets>' +
      entries
        .map(([name], i) => '<sheet name="' + xml(name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>')
        .join("") +
      "</sheets></workbook>",
  };
  const parts: Record<string, string> = { "xl/workbook.xml": "spreadsheetml.sheet.main" };
  entries.forEach(([, rows], i) => {
    const path = "xl/" + targets[i];
    parts[path] = "spreadsheetml.worksheet";
    // Use inline strings so untrusted fields never become formulas.
    files[path] =
      '<worksheet xmlns="' +
      sheetNS +
      '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="' +
      rows[0].length +
      '" width="24" customWidth="1"/></cols><sheetData>' +
      rows
        .map(
          (row) =>
            "<row>" +
            row
              .map((v) =>
                typeof v === "number" && Number.isFinite(v)
                  ? "<c><v>" + v + "</v></c>"
                  : '<c t="inlineStr"><is><t xml:space="preserve">' + xml(v) + "</t></is></c>",
              )
              .join("") +
            "</row>",
        )
        .join("") +
      "</sheetData></worksheet>";
  });
  return archive({ ...officeParts(parts), ...files });
}
export function wordDocument(markdown: string) {
  function paragraph(line: string, bold = false) {
    const level = line.match(/^#+(?= )/)?.[0].length ?? 0;
    return (
      "<w:p><w:r><w:rPr>" +
      (level || bold ? "<w:b/>" : "") +
      '<w:sz w:val="' +
      (level ? Math.max(24, 38 - 4 * level) : 22) +
      '"/></w:rPr><w:t xml:space="preserve">' +
      xml(line.replace(/^#+ /, "").replaceAll("**", "")) +
      "</w:t></w:r></w:p>"
    );
  }
  let body = "";
  let inTable = false;
  for (const line of [...markdown.split("\n"), ""]) {
    if (line.startsWith("|") && line.endsWith("|")) {
      if (/^[| :\-]+$/.test(line)) continue;
      if (!inTable) body += '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid/>';
      body +=
        "<w:tr>" +
        line
          .slice(1, -1)
          .split(/(?<!\\)\|/)
          .map((v) => "<w:tc>" + paragraph(v.trim().replaceAll("\\|", "|"), !inTable) + "</w:tc>")
          .join("") +
        "</w:tr>";
      inTable = true;
    } else {
      if (inTable) body += "</w:tbl>";
      inTable = false;
      body += paragraph(line);
    }
  }
  return archive({
    ...officeParts({ "word/document.xml": "wordprocessingml.document.main" }),
    "word/document.xml":
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      body +
      "</w:body></w:document>",
  });
}
