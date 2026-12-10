import { dayKey } from "../utils/ledgerDate.js";

export const billAcknowledgments = {
  en: "I acknowledge the harvesting services and charges listed above.",
  te: "పైన నమోదు చేసిన పని వివరాలను, ఛార్జీలను అంగీకరిస్తున్నాను.",
};

const labels = {
  en: [
    "Harvesting bill",
    "Bill no.",
    "Date",
    "Farmer",
    "Village",
    "Phone",
    "Machine",
    "Start",
    "End",
    "Duration",
    "Hourly rate",
    "Amount",
    "Harvesting charges",
    "Discount",
    "Additional charges",
    "Total",
    "Advance",
    "Paid at issue",
    "Balance at issue",
    "Credit at issue",
    "Operator signature",
    "Farmer signature",
    "Direct duration",
    "CANCELLED",
  ],
  te: [
    "హార్వెస్టింగ్ బిల్లు",
    "బిల్లు నంబరు",
    "తేదీ",
    "రైతు",
    "గ్రామము",
    "ఫోన్",
    "యంత్రం",
    "ప్రారంభ సమయం",
    "ముగింపు సమయం",
    "మొత్తం సమయం",
    "గంటకు ధర",
    "మొత్తం రూపాయలు",
    "పని ఛార్జీలు",
    "తగ్గింపు",
    "అదనపు ఛార్జీలు",
    "మొత్తం రూ",
    "అడ్వాన్స్ రూ",
    "చెల్లించిన మొత్తం",
    "బాకీ",
    "జమ",
    "ఆపరేటర్ సంతకం",
    "రైతు సంతకం",
    "నేరుగా నమోదు చేసిన సమయం",
    "రద్దు చేయబడింది",
  ],
};
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (x) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[x],
  );
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});
const amount = (value) => currency.format(value / 100);
const duration = (minutes) =>
  Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
const time = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const column = (tag, values) =>
  values
    .map((value) => "<" + tag + ">" + escape(value) + "</" + tag + ">")
    .join("");

export function renderHarvestingBill(bill, language = "en", cancelled = false) {
  const telugu = language === "te";
  const l = telugu ? labels.te : labels.en;
  const profile = bill.profile ?? {};
  const acknowledgment = telugu ? profile.acknowledgmentTe : profile.acknowledgmentEn;
  const details = [
    [l[3], bill.customer],
    [l[4], bill.village],
    [l[5], bill.mobile],
  ].filter(([, value]) => value);
  const sessions = bill.sessions
    .map(
      (session) =>
        "<tr>" +
        column("td", [
          dayKey(new Date(session.date)),
          [session.machine, session.registration].filter(Boolean).join(" / "),
          session.startedAt ? time.format(new Date(session.startedAt)) : l[22],
          session.endedAt
            ? dayKey(new Date(session.endedAt)) +
              " " +
              time.format(new Date(session.endedAt))
            : "",
          duration(session.minutes),
          amount(session.rate),
          amount(session.amount),
        ]) +
        "</tr>",
    )
    .join("");
  const totals = [
    [l[9], duration(bill.minutes)],
    [l[12], amount(bill.charges)],
    [l[13], amount(bill.discount)],
    [l[14], amount(bill.additionalCharges)],
    [l[15], amount(bill.total)],
    [l[16], amount(bill.advance)],
    [l[17], amount(bill.paid)],
    [l[18], amount(bill.pending)],
    ...(bill.credit ? [[l[19], amount(bill.credit)]] : []),
  ];
  return `<!DOCTYPE html><html lang="${language === "te" ? "te" : "en"}"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(bill.number)}</title>
<style>
@page{margin:12mm}*{box-sizing:border-box}body{font-family:system-ui,sans-serif;color:#192d51;line-height:1.5;margin:0;background:#fff}
article{border:4px double #192d51;max-width:800px;margin:auto;padding:18px;overflow-wrap:anywhere}
header{text-align:center}h1{font-size:1.6rem;margin:.25em 0}p{margin:.4em 0}.meta,.signatures{display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap}
table{width:100%;border-collapse:collapse;margin:1rem 0;font-size:.86rem;table-layout:fixed}td,th{border:1px solid #192d51;padding:5px;text-align:left}
thead{display:table-header-group}tr,.signatures{break-inside:avoid}.totals td:last-child{text-align:right}.signatures{margin-top:1.5rem}
.cancelled{font-weight:700;color:#9b2424}
</style></head><body><article>
<header>${profile.devotionalHeading ? "<p>" + escape(profile.devotionalHeading) + "</p>" : ""}<p>${l[0]}</p><h1>${escape(bill.business)}</h1>
${[profile.address, profile.proprietor, profile.phone, bill.contact].filter(Boolean).map(value => "<p>" + escape(value) + "</p>").join("")}${cancelled ? '<p class="cancelled">' + l[23] + "</p>" : ""}</header>
<div class="meta"><p>${l[1]} <strong>${escape(bill.number)}</strong></p><p>${l[2]} <strong>${dayKey(new Date(bill.date))}</strong></p></div>
${details.map(([label, value]) => "<p>" + label + " <strong>" + escape(value) + "</strong></p>").join("")}
<table><thead><tr>${column("th", [l[2], l[6], ...l.slice(7, 12)])}</tr></thead><tbody>${sessions}</tbody></table>
<table class="totals"><tbody>${totals.map((values) => "<tr>" + column("td", values) + "</tr>").join("")}</tbody></table>
${acknowledgment ? "<p>" + escape(acknowledgment) + "</p>" : ""}
<div class="signatures"><p>________________<br>${l[20]}${bill.operatorSignature ? " / " + escape(bill.operatorSignature) : ""}</p>
<p>________________<br>${l[21]}${bill.farmerSignature ? " / " + escape(bill.farmerSignature) : ""}</p></div></article></body></html>`;
}
