/**
 * Customer-request lifecycle (7 stages) — pure rules, no DB access.
 * The DB side lives in src/server/requests.ts.
 */
export const STAGES = [
  "QUOTE_REQUESTED",
  "QUOTE_REVIEW",
  "CUSTOMER_ACCEPTED",
  "BOOKING_IN_PROGRESS",
  "PAYMENT_INVOICE",
  "CONFIRMED_DOCUMENTS",
  "CLOSED_FOLLOWUP",
] as const;
export type Stage = (typeof STAGES)[number];

/** Which department owns each stage (used for routing tasks & notifications). */
export const STAGE_OWNER: Record<Stage, "SALES" | "OPERATIONS" | "FINANCE" | "CUSTOMER_SERVICE"> = {
  QUOTE_REQUESTED: "SALES",
  QUOTE_REVIEW: "SALES",
  CUSTOMER_ACCEPTED: "SALES",
  BOOKING_IN_PROGRESS: "OPERATIONS",
  PAYMENT_INVOICE: "FINANCE",
  CONFIRMED_DOCUMENTS: "OPERATIONS",
  CLOSED_FOLLOWUP: "CUSTOMER_SERVICE",
};

/** Expected max days in a stage before it is flagged as late. */
export const STAGE_SLA_DAYS: Record<Stage, number> = {
  QUOTE_REQUESTED: 1,
  QUOTE_REVIEW: 1,
  CUSTOMER_ACCEPTED: 3,
  BOOKING_IN_PROGRESS: 3,
  PAYMENT_INVOICE: 3,
  CONFIRMED_DOCUMENTS: 2,
  CLOSED_FOLLOWUP: 7,
};

/** Checklist tasks auto-created when a request enters a stage. */
export const STAGE_TASKS: Record<Stage, { ar: string; en: string; dueInHours: number }[]> = {
  QUOTE_REQUESTED: [
    { ar: "تحليل طلب العميل واستكمال البيانات الناقصة", en: "Analyse the customer request and complete missing details", dueInHours: 4 },
    { ar: "جمع أسعار الموردين المطلوبة", en: "Collect the required supplier prices", dueInHours: 24 },
    { ar: "تجهيز مسودة عرض السعر", en: "Prepare the quote draft", dueInHours: 24 },
  ],
  QUOTE_REVIEW: [
    { ar: "مراجعة واعتماد عرض السعر", en: "Review and approve the quote", dueInHours: 8 },
  ],
  CUSTOMER_ACCEPTED: [
    { ar: "تأكيد بيانات المسافرين وصور الجوازات", en: "Confirm traveller details and passport copies", dueInHours: 24 },
  ],
  BOOKING_IN_PROGRESS: [
    { ar: "تنفيذ حجوزات الطيران والفنادق والخدمات", en: "Execute flight, hotel and service bookings", dueInHours: 48 },
    { ar: "إرسال تحديث للعميل عن حالة الحجز", en: "Send the customer a booking status update", dueInHours: 24 },
  ],
  PAYMENT_INVOICE: [
    { ar: "مطابقة دفعة العميل مع الحجز", en: "Match the customer payment to the booking", dueInHours: 24 },
    { ar: "إصدار الفاتورة واعتمادها", en: "Issue and approve the invoice", dueInHours: 24 },
  ],
  CONFIRMED_DOCUMENTS: [
    { ar: "إرفاق التذاكر وقسائم الفنادق في ملف العميل", en: "Attach tickets and hotel vouchers to the customer file", dueInHours: 24 },
    { ar: "إرسال مستندات الحجز للعميل بعد الاعتماد", en: "Send booking documents to the customer after approval", dueInHours: 24 },
  ],
  CLOSED_FOLLOWUP: [
    { ar: "متابعة العميل بعد انتهاء الرحلة وطلب تقييمه", en: "Follow up with the customer after the trip and ask for feedback", dueInHours: 72 },
  ],
};

export type GuardContext = {
  approvedQuotes: number;
  acceptedQuotes: number;
  bookings: number;
  confirmedBookings: number;
  issuedInvoices: number;
  invoicesBalanceCents: number; // remaining unpaid on issued invoices
  paidCents: number;
  customerDocs: number;
};

/** Returns the list of unmet requirements for moving into `to`. Empty = allowed. */
export function transitionBlockers(from: Stage, to: Stage, c: GuardContext): string[] {
  const fi = STAGES.indexOf(from);
  const ti = STAGES.indexOf(to);
  if (ti === fi) return ["SAME_STAGE"];
  // moving backwards is always allowed (e.g. customer asks for changes) — it is audited
  if (ti < fi) return [];
  if (ti > fi + 1) return ["SKIP_NOT_ALLOWED"];
  const b: string[] = [];
  switch (to) {
    case "QUOTE_REVIEW":
      break; // a quote draft must exist — checked by caller via quotes count
    case "CUSTOMER_ACCEPTED":
      if (c.approvedQuotes + c.acceptedQuotes === 0) b.push("NEEDS_APPROVED_QUOTE");
      break;
    case "BOOKING_IN_PROGRESS":
      if (c.acceptedQuotes === 0) b.push("NEEDS_ACCEPTED_QUOTE");
      break;
    case "PAYMENT_INVOICE":
      if (c.bookings === 0) b.push("NEEDS_BOOKING");
      break;
    case "CONFIRMED_DOCUMENTS":
      if (c.issuedInvoices === 0) b.push("NEEDS_ISSUED_INVOICE");
      if (c.paidCents <= 0) b.push("NEEDS_PAYMENT");
      break;
    case "CLOSED_FOLLOWUP":
      if (c.bookings > 0 && c.confirmedBookings < c.bookings) b.push("NEEDS_ALL_BOOKINGS_CONFIRMED");
      if (c.customerDocs === 0) b.push("NEEDS_DOCUMENTS");
      if (c.invoicesBalanceCents > 0) b.push("NEEDS_FULL_PAYMENT");
      break;
  }
  return b;
}

export function daysBetween(a: Date, b: Date) {
  return Math.max(0, (b.getTime() - a.getTime()) / 86_400_000);
}
export const SERVICES = ["FLIGHT", "HOTEL", "VISA", "TRANSPORT", "TOUR", "INSURANCE", "OTHER"] as const;
