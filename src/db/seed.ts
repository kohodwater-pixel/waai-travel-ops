/**
 * Seeds only the structural data the system needs to run:
 *  - the 7 departments
 *  - the 21 assistants (3 per department)
 *  - the first Super Admin account (from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD)
 * No customers, bookings or other business records are created.
 * Safe to run repeatedly.
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "./index";

export const DEPARTMENTS = [
  { code: "SALES", nameAr: "المبيعات", nameEn: "Sales" },
  { code: "OPERATIONS", nameAr: "العمليات والحجوزات", nameEn: "Operations & Bookings" },
  { code: "CUSTOMER_SERVICE", nameAr: "خدمة العملاء", nameEn: "Customer Service" },
  { code: "FINANCE", nameAr: "الحسابات والمالية", nameEn: "Finance" },
  { code: "PROCUREMENT", nameAr: "المشتريات", nameEn: "Procurement" },
  { code: "MARKETING", nameAr: "التسويق", nameEn: "Marketing" },
  { code: "MANAGEMENT", nameAr: "الإدارة", nameEn: "Management" },
] as const;

export const ASSISTANTS: Record<string, { key: string; nameAr: string; nameEn: string; descriptionAr: string; descriptionEn: string }[]> = {
  SALES: [
    { key: "sales.request_analyzer", nameAr: "مساعد تحليل الطلبات", nameEn: "Request Analyst", descriptionAr: "يحلل طلب العميل ويستخرج الوجهة والتواريخ والخدمات ويحدد البيانات الناقصة.", descriptionEn: "Reads the customer request, extracts destination, dates and services, and lists what is missing." },
    { key: "sales.quote_drafter", nameAr: "مساعد تجهيز العروض", nameEn: "Quote Builder", descriptionAr: "يجهز مسودة عرض السعر من عروض الموردين المختارة مع هامش الربح.", descriptionEn: "Builds a quote draft from selected supplier offers with a margin." },
    { key: "sales.quote_followup", nameAr: "مساعد متابعة العروض", nameEn: "Quote Follow-up", descriptionAr: "ينبّه عند تأخر رد العميل على العرض أو اقتراب انتهاء صلاحيته.", descriptionEn: "Alerts when a customer has not answered a quote or it is about to expire." },
  ],
  OPERATIONS: [
    { key: "ops.trip_file", nameAr: "مساعد ملفات الرحلات", nameEn: "Trip File Builder", descriptionAr: "ينشئ ملف الرحلة وحجوزاته من العرض المقبول.", descriptionEn: "Creates the trip file and its bookings from the accepted quote." },
    { key: "ops.task_dispatcher", nameAr: "مساعد توزيع المهام", nameEn: "Task Dispatcher", descriptionAr: "يوزع مهام العمليات غير المسندة على الموظفين حسب ضغط العمل.", descriptionEn: "Assigns unassigned operations tasks to the least-loaded staff." },
    { key: "ops.customer_updates", nameAr: "مساعد تحديثات العملاء", nameEn: "Customer Updates", descriptionAr: "يجهز رسالة تحديث للعميل عن حالة الحجز وموعد السفر (بعد الموافقة).", descriptionEn: "Drafts a booking-status update for the customer (sent after approval)." },
  ],
  CUSTOMER_SERVICE: [
    { key: "cs.classifier", nameAr: "مساعد تصنيف الاستفسارات", nameEn: "Inquiry Classifier", descriptionAr: "يصنف الاستفسار ويحدد أولويته.", descriptionEn: "Classifies inquiries and sets their priority." },
    { key: "cs.reply_suggester", nameAr: "مساعد اقتراح الردود", nameEn: "Reply Suggester", descriptionAr: "يقترح رداً من قاعدة معلومات الشركة.", descriptionEn: "Suggests a reply from the company knowledge base." },
    { key: "cs.escalation", nameAr: "مساعد تحويل الشكاوى", nameEn: "Escalation Router", descriptionAr: "يحوّل الشكاوى والمشكلات للموظف المسؤول مع مهمة متابعة.", descriptionEn: "Routes complaints to the responsible employee with a follow-up task." },
  ],
  FINANCE: [
    { key: "fin.invoice_drafter", nameAr: "مساعد الفواتير", nameEn: "Invoice Drafter", descriptionAr: "يجهز مسودة الفاتورة من العرض المقبول.", descriptionEn: "Drafts the invoice from the accepted quote." },
    { key: "fin.payment_matcher", nameAr: "مساعد مطابقة المدفوعات", nameEn: "Payment Matcher", descriptionAr: "يقترح ربط التحويلات الواردة بالفواتير حسب الاسم والمبلغ.", descriptionEn: "Suggests which invoice each incoming transfer belongs to." },
    { key: "fin.receivables", nameAr: "مساعد المستحقات", nameEn: "Receivables", descriptionAr: "يحدد المبالغ المتبقية والمتأخرة على كل عميل.", descriptionEn: "Shows remaining and overdue balances per customer." },
  ],
  PROCUREMENT: [
    { key: "proc.offer_collector", nameAr: "مساعد جمع العروض", nameEn: "Offer Collector", descriptionAr: "يحدد الخدمات التي تنقصها عروض موردين وينشئ مهام جمعها.", descriptionEn: "Finds services still missing supplier offers and creates collection tasks." },
    { key: "proc.offer_comparer", nameAr: "مساعد مقارنة العروض", nameEn: "Offer Comparer", descriptionAr: "يقارن الأسعار والخدمات والمواعيد والصلاحية.", descriptionEn: "Compares prices, services, dates and validity." },
    { key: "proc.expiry_watch", nameAr: "مساعد صلاحية العروض", nameEn: "Offer Expiry Watch", descriptionAr: "ينبّه عند اقتراب انتهاء عروض الموردين.", descriptionEn: "Alerts when supplier offers are about to expire." },
  ],
  MARKETING: [
    { key: "mkt.faq_collector", nameAr: "مساعد الأسئلة المتكررة", nameEn: "FAQ Collector", descriptionAr: "يجمع أكثر أسئلة العملاء تكراراً.", descriptionEn: "Groups the most frequent customer questions." },
    { key: "mkt.content_ideas", nameAr: "مساعد أفكار المحتوى", nameEn: "Content Ideas", descriptionAr: "يقترح أفكار محتوى من الوجهات الأكثر طلباً والأسئلة المتكررة.", descriptionEn: "Suggests content from top destinations and frequent questions." },
    { key: "mkt.post_drafter", nameAr: "مساعد مسودات المنشورات", nameEn: "Post Drafter", descriptionAr: "يجهز مسودات المنشورات والحملات (تُنشر بعد الاعتماد).", descriptionEn: "Drafts posts and campaigns (published after approval)." },
  ],
  MANAGEMENT: [
    { key: "mgmt.daily_summary", nameAr: "مساعد ملخص الإنجاز", nameEn: "Progress Summary", descriptionAr: "يلخص المهام المكتملة والأحداث المهمة.", descriptionEn: "Summarises completed tasks and key events." },
    { key: "mgmt.issues_monitor", nameAr: "مساعد رصد المتأخرات", nameEn: "Issues Monitor", descriptionAr: "يرصد المهام المتأخرة والطلبات العالقة والمشكلات التشغيلية.", descriptionEn: "Finds late tasks, stuck requests and operational problems." },
    { key: "mgmt.priorities", nameAr: "مساعد ترتيب الأولويات", nameEn: "Priorities", descriptionAr: "يرتب القرارات والمهام العاجلة حسب الأولوية.", descriptionEn: "Ranks decisions and urgent tasks by priority." },
  ],
};

export async function seed() {
  for (const [i, d] of DEPARTMENTS.entries()) {
    await db.insert(schema.departments).values({ ...d, sortOrder: i })
      .onConflictDoUpdate({ target: schema.departments.code, set: { nameAr: d.nameAr, nameEn: d.nameEn, sortOrder: i } });
  }
  const depts = await db.select().from(schema.departments);
  for (const [code, list] of Object.entries(ASSISTANTS)) {
    const dept = depts.find((d) => d.code === code)!;
    for (const [i, a] of list.entries()) {
      await db.insert(schema.assistants).values({ ...a, departmentId: dept.id, sortOrder: i })
        .onConflictDoUpdate({ target: schema.assistants.key, set: { nameAr: a.nameAr, nameEn: a.nameEn, descriptionAr: a.descriptionAr, descriptionEn: a.descriptionEn, departmentId: dept.id, sortOrder: i } });
    }
  }
  const email = (process.env.SEED_ADMIN_EMAIL ?? "admin@waai.travel").toLowerCase();
  const existing = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  if (!existing) {
    const pw = process.env.SEED_ADMIN_PASSWORD;
    if (!pw || pw.length < 8) throw new Error("Set SEED_ADMIN_PASSWORD (8+ chars) to create the first admin");
    const mgmt = depts.find((d) => d.code === "MANAGEMENT")!;
    await db.insert(schema.users).values({ email, name: "مدير النظام", role: "SUPER_ADMIN", departmentId: mgmt.id, passwordHash: await bcrypt.hash(pw, 10) });
    console.log(`Created Super Admin: ${email}`);
  }
  console.log(`Departments: ${depts.length}, assistants: ${Object.values(ASSISTANTS).flat().length}`);
}

if (process.argv[1]?.endsWith("seed.ts")) {
  seed().then(() => pool.end()).catch((e) => { console.error(e); pool.end(); process.exit(1); });
}
