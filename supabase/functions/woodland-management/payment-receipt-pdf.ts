import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

type ReceiptSnapshot = {
  receiptNumber: string;
  issuedAt: string;
  customer: string;
  phone: string;
  orderNumber: string;
  furniture: string;
  subtotal: number;
  discount: number;
  transport: number;
  previousPayments: number;
  received: number;
  method: string;
  reference?: string;
  purpose: string;
  staff: string;
  taxInvoice?: string;
  correctedName?: boolean;
};

const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function words(value: number): string {
  if (value < 20) return small[value];
  if (value < 100) return tens[Math.floor(value / 10)] + (value % 10 ? "-" + words(value % 10) : "");
  for (const [unit, name] of [[1e9, "billion"], [1e6, "million"], [1000, "thousand"], [100, "hundred"]] as const) {
    if (value >= unit) return words(Math.floor(value / unit)) + " " + name + (value % unit ? " " + words(value % unit) : "");
  }
  throw new RangeError("Invalid amount");
}

export async function renderPaymentReceipt(snapshot: ReceiptSnapshot, logoPng: Uint8Array, sample = false) {
  const { subtotal, discount, transport, previousPayments, received } = snapshot;
  if (![subtotal, discount, transport, previousPayments, received].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 999999999999)) {
    throw new RangeError("Expected non-negative integer minor units");
  }
  const total = subtotal - discount + transport;
  const paid = previousPayments + received;
  if (received <= 0 || discount > subtotal || paid > total) throw new RangeError("Receipt amounts do not reconcile");
  const currency = (cents: number) => "KES " + Math.floor(cents / 100).toLocaleString("en-KE") + "." + String(cents % 100).padStart(2, "0");
  const whole = Math.floor(received / 100);
  const fraction = received % 100;
  const inWords = words(whole) + (whole === 1 ? " Kenyan shilling" : " Kenyan shillings") +
    (fraction ? " and " + words(fraction) + (fraction === 1 ? " cent" : " cents") : "") + " only";
  const issued = new Intl.DateTimeFormat("en-KE", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Nairobi" })
    .format(new Date(snapshot.issuedAt)) + " EAT";

  const doc = await PDFDocument.create();
  doc.setTitle("Woodland Payment Receipt " + snapshot.receiptNumber);
  doc.setAuthor("Woodland Furnitures & Interiors");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedPng(logoPng);
  const page = doc.addPage([595.28, 841.89]);
  const forestGreen = rgb(.14, .32, .24);
  const cream = rgb(.93, .96, .92);
  const ink = rgb(.14, .20, .16);
  const white = rgb(1, 1, 1);
  const muted = rgb(.35, .42, .37);
  const rule = rgb(.85, .90, .85);
  const left = 44, right = 551, width = right - left;
  const clean = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim().replace(/[^\u0020-\u007e\u00a0-\u00ff]/gu, "?");
  const box = (x: number, y: number, w: number, h: number, color: typeof ink) =>
    page.drawRectangle({ x, y, width: w, height: h, color });
  const line = (y: number) => box(left, y, width, .6, rule);
  const text = (value: string, x: number, y: number, size = 11, font = regular, color = ink, max = right - x) => {
    const content = clean(value);
    const measured = font.widthOfTextAtSize(content, size);
    const fitted = measured > max ? size * max / measured : size;
    if (fitted < 8) throw new RangeError("Receipt text does not fit the selected field");
    page.drawText(content, { x, y, size: fitted, font, color });
  };
  const aligned = (value: string, y: number, size: number, font = regular, color = ink) =>
    text(value, right - 13 - font.widthOfTextAtSize(value, size), y, size, font, color);
  const field = (label: string, value: string, x: number, y: number, max: number) => {
    text(label, x, y, 9, bold, muted, max);
    text(value, x, y - 17, 12, regular, ink, max);
  };

  box(0, 707, 595.28, 135, forestGreen);
  box(left, 735, 98, 76, white);
  const scale = Math.min(90 / logo.width, 68 / logo.height);
  const mark = logo.scale(scale);
  page.drawImage(logo, { x: left + (98 - mark.width) / 2, y: 735 + (76 - mark.height) / 2, ...mark });
  text("Woodland Furnitures & Interiors", 158, 789, 19, bold, white);
  text("87 Junction along Waiyaki Highway", 158, 766, 11, regular, white);
  text("0721 897 920  |  0707 013 834", 158, 748, 11, regular, white);
  if (sample) text("DESIGN SAMPLE - FICTIONAL DETAILS", left, 688, 9, bold, forestGreen);
  else if(snapshot.correctedName)text("CORRECTED COPY - CUSTOMER NAME ONLY",left,688,9,bold,forestGreen);
  text("PAYMENT RECEIPT", left, 655, 27, bold, forestGreen);
  text(snapshot.receiptNumber, left, 631, 12, bold);
  aligned(issued, 631, 10, regular, muted);
  line(615);
  field("CUSTOMER", snapshot.customer, left, 591, 245);
  field("CUSTOMER PHONE", snapshot.phone, 310, 591, 240);
  field("ORDER REFERENCE", snapshot.orderNumber, left, 543, 245);
  field("FURNITURE", snapshot.furniture, 310, 543, 240);
  box(left, 434, width, 62, cream);
  text("AMOUNT RECEIVED", left + 13, 475, 10, bold, forestGreen);
  aligned(currency(received), 462, 24, bold, forestGreen);
  text(inWords, left + 13, 447, 10, regular, ink, width - 26);

  const rows: [string, number][] = [
    ["Furniture subtotal", subtotal],
    ...(discount > 0 ? [["Discount", -discount] as [string, number]] : []),
    ["Agreed customer transport charge", transport],
    ["Total order amount", total],
    ["Previous payments", previousPayments],
    ["Current payment received", received],
    ["Total amount paid", paid],
  ];
  let y = 408;
  for (const [label, amount] of rows) {
    const font = label === "Total order amount" || label === "Total amount paid" ? bold : regular;
    text(label, left + 13, y, 11, font);
    aligned((amount < 0 ? "-" : "") + currency(Math.abs(amount)), y, 11, font);
    line(y - 8);
    y -= discount > 0 ? 21 : 25;
  }
  box(left, 221, width, 35, forestGreen);
  text("OUTSTANDING BALANCE", left + 13, 233, 11, bold, white);
  aligned(currency(total - paid), 232, 15, bold, white);
  field("PAYMENT METHOD", ({cash:"Cash",mpesa:"M-Pesa",bank_transfer:"Bank"}[snapshot.method]||snapshot.method), left, 196, 245);
  field("TRANSACTION REFERENCE", snapshot.reference ?? "Not applicable", 310, 196, 240);
  field("PAYMENT PURPOSE", snapshot.purpose, left, 151, 245);
  field("AUTHORIZED RECEIVING STAFF", snapshot.staff, 310, 151, 240);
  if (snapshot.taxInvoice) text("Tax invoice reference: " + snapshot.taxInvoice, left, 109, 10);
  line(94);
  text("System-generated payment receipt. This is not a tax invoice.", left, 75, 10, regular, muted);
  text("Thank you for choosing Woodland.", left, 53, 11, bold, forestGreen);
  return await doc.save();
}

