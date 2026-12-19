/**
 * Sales assistants
 *  1. Request analyser  — reads a free-text request and lists what is known / missing.
 *  2. Quote drafter     — turns a request + chosen supplier offers into a quote draft (handled in quotes.ts).
 *  3. Quote follow-up   — finds quotes waiting on the customer (handled in alerts.ts / followups below).
 */

const DESTINATIONS: { key: string; ar: string[]; en: string[] }[] = [
  { key: "Makkah", ar: ["مكة", "مكه", "العمرة", "عمرة", "الحرم"], en: ["makkah", "mecca", "umrah"] },
  { key: "Madinah", ar: ["المدينة", "المدينه"], en: ["madinah", "medina"] },
  { key: "AlUla", ar: ["العلا"], en: ["alula", "al ula", "al-ula"] },
  { key: "Riyadh", ar: ["الرياض"], en: ["riyadh"] },
  { key: "Jeddah", ar: ["جدة", "جده"], en: ["jeddah", "jedda"] },
  { key: "Dubai", ar: ["دبي"], en: ["dubai"] },
  { key: "Istanbul", ar: ["اسطنبول", "إسطنبول", "تركيا"], en: ["istanbul", "turkey"] },
  { key: "Cairo", ar: ["القاهرة", "مصر"], en: ["cairo", "egypt"] },
  { key: "Paris", ar: ["باريس", "فرنسا"], en: ["paris", "france"] },
  { key: "London", ar: ["لندن"], en: ["london"] },
  { key: "Maldives", ar: ["المالديف"], en: ["maldives"] },
  { key: "Bali", ar: ["بالي", "اندونيسيا", "إندونيسيا"], en: ["bali", "indonesia"] },
  { key: "Malaysia", ar: ["ماليزيا", "كوالالمبور"], en: ["malaysia", "kuala lumpur"] },
  { key: "Georgia", ar: ["جورجيا", "تبليسي"], en: ["georgia", "tbilisi"] },
  { key: "Baku", ar: ["أذربيجان", "باكو", "اذربيجان"], en: ["baku", "azerbaijan"] },
  { key: "Moscow", ar: ["موسكو", "روسيا"], en: ["moscow", "russia"] },
  { key: "Amman", ar: ["عمان الأردن", "الأردن", "الاردن"], en: ["amman", "jordan"] },
];

const SERVICES: { key: string; words: string[] }[] = [
  { key: "FLIGHT", words: ["طيران", "تذكرة", "تذاكر", "رحلة جوية", "flight", "ticket", "airline"] },
  { key: "HOTEL", words: ["فندق", "فنادق", "سكن", "إقامة", "اقامة", "شقة", "hotel", "accommodation", "stay"] },
  { key: "VISA", words: ["تأشيرة", "تاشيرة", "فيزا", "visa"] },
  { key: "TRANSPORT", words: ["نقل", "باص", "سيارة", "استقبال", "توصيل", "transfer", "bus", "car", "transport"] },
  { key: "TOUR", words: ["جولة", "جولات", "برنامج", "زيارة", "tour", "sightseeing", "excursion"] },
  { key: "INSURANCE", words: ["تأمين", "insurance"] },
];

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const normDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));

export type RequestAnalysis = {
  destinations: string[];
  services: string[];
  dates: string[];
  paxHint: number | null;
  budgetHint: number | null;
  missing: string[];
  completeness: number; // 0..100
  checklist: { key: string; ok: boolean }[];
};

export function analyzeRequestText(
  text: string,
  known: { destination?: string | null; departureDate?: string | null; returnDate?: string | null; adults?: number; budget?: string | null; services?: string[] } = {},
): RequestAnalysis {
  const t = normDigits(text.toLowerCase());
  const destinations = DESTINATIONS.filter((d) => [...d.ar, ...d.en].some((w) => t.includes(w.toLowerCase()))).map((d) => d.key);
  const services = SERVICES.filter((s) => s.words.some((w) => t.includes(w.toLowerCase()))).map((s) => s.key);
  const dates = Array.from(t.matchAll(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?)\b/g)).map((m) => m[1]);
  const paxMatch = t.match(/(\d{1,3})\s*(?:أشخاص|اشخاص|شخص|افراد|أفراد|مسافر|مسافرين|pax|people|persons|adults|travell?ers)/);
  const budgetMatch = t.match(/(\d[\d,]{2,})\s*(?:ريال|sar|ر\.س|يورو|eur|€|دولار|usd|\$)/);
  const destination = known.destination || destinations[0];
  const allServices = Array.from(new Set([...(known.services ?? []), ...services]));
  const checklist = [
    { key: "DESTINATION", ok: !!destination },
    { key: "DEPARTURE_DATE", ok: !!known.departureDate || dates.length > 0 },
    { key: "RETURN_DATE", ok: !!known.returnDate || dates.length > 1 },
    { key: "TRAVELLERS", ok: (known.adults ?? 0) > 0 || !!paxMatch },
    { key: "SERVICES", ok: allServices.length > 0 },
    { key: "BUDGET", ok: !!known.budget || !!budgetMatch },
  ];
  const missing = checklist.filter((c) => !c.ok).map((c) => c.key);
  return {
    destinations, services: allServices, dates,
    paxHint: paxMatch ? Number(paxMatch[1]) : null,
    budgetHint: budgetMatch ? Number(budgetMatch[1].replace(/,/g, "")) : null,
    missing,
    completeness: Math.round((checklist.filter((c) => c.ok).length / checklist.length) * 100),
    checklist,
  };
}

export const MISSING_LABELS: Record<string, { ar: string; en: string; question: string }> = {
  DESTINATION: { ar: "الوجهة", en: "Destination", question: "ما هي الوجهة أو المدن المطلوبة؟" },
  DEPARTURE_DATE: { ar: "تاريخ السفر", en: "Departure date", question: "ما هو تاريخ السفر المتوقع؟" },
  RETURN_DATE: { ar: "تاريخ العودة", en: "Return date", question: "ما هو تاريخ العودة؟" },
  TRAVELLERS: { ar: "عدد المسافرين", en: "Travellers", question: "كم عدد المسافرين (بالغين / أطفال / رضع)؟" },
  SERVICES: { ar: "الخدمات المطلوبة", en: "Services", question: "ما الخدمات المطلوبة: طيران، فندق، تأشيرة، نقل، جولات؟" },
  BUDGET: { ar: "الميزانية", en: "Budget", question: "هل لديك ميزانية تقريبية للرحلة؟" },
};

/** Drafts the clarifying message the salesperson can send to the customer (still requires approval to send). */
export function clarifyingQuestions(a: RequestAnalysis, customerName: string) {
  if (!a.missing.length) return null;
  const lines = a.missing.map((k, i) => `${i + 1}. ${MISSING_LABELS[k]?.question ?? k}`);
  return `مرحباً ${customerName}،\nشكراً لتواصلك مع Waai Travel. لتجهيز عرض سعر دقيق نحتاج بعض التفاصيل:\n${lines.join("\n")}\n\nمع التحية،\nفريق Waai Travel`;
}
