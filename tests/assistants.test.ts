import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { resetDb, makeUser } from "./helpers";
import type { Actor } from "@/server/context";
import { analyzeRequestText, clarifyingQuestions } from "@/server/assistants/sales";
import { classifyInquiry, createInquiry, saveArticle, suggestReply } from "@/server/service";
import { runAlerts } from "@/server/alerts";
import * as crm from "@/server/crm";
import * as ops from "@/server/operations";
import * as tasks from "@/server/tasks";
import * as mkt from "@/server/marketing";
import * as mgmt from "@/server/management";
import * as admin from "@/server/admin";
import { can } from "@/lib/rbac";
import { computeTotals } from "@/lib/money";
import { transitionBlockers } from "@/lib/workflow";

let admin1: Actor, cs: Actor, csMgr: Actor, ops1: Actor, ops2: Actor, opsMgr: Actor, sales: Actor, mktUser: Actor, mktMgr: Actor;

beforeAll(async () => {
  await resetDb();
  admin1 = await makeUser("SUPER_ADMIN", "MANAGEMENT", "Admin");
  cs = await makeUser("CUSTOMER_SERVICE", "CUSTOMER_SERVICE", "CS");
  csMgr = await makeUser("DEPT_MANAGER", "CUSTOMER_SERVICE", "CSMgr");
  ops1 = await makeUser("OPERATIONS", "OPERATIONS", "Ops1");
  ops2 = await makeUser("OPERATIONS", "OPERATIONS", "Ops2");
  opsMgr = await makeUser("DEPT_MANAGER", "OPERATIONS", "OpsMgr");
  sales = await makeUser("SALES", "SALES", "Sales");
  mktUser = await makeUser("EMPLOYEE", "MARKETING", "Mkt");
  mktMgr = await makeUser("DEPT_MANAGER", "MARKETING", "MktMgr");
});

describe("pure rules", () => {
  it("analyses Arabic requests with Arabic digits", () => {
    const a = analyzeRequestText("ابغى رحلة إلى دبي ٣ أشخاص مع فندق وتذاكر بتاريخ 2027-02-01 ميزانية 9,000 ريال");
    expect(a.destinations).toContain("Dubai");
    expect(a.paxHint).toBe(3);
    expect(a.budgetHint).toBe(9000);
    expect(a.services).toEqual(expect.arrayContaining(["HOTEL", "FLIGHT"]));
    expect(a.missing).toContain("RETURN_DATE");
    expect(clarifyingQuestions(a, "سارة")).toContain("تاريخ العودة");
  });

  it("classifies inquiries and raises complaint priority", () => {
    expect(classifyInquiry("عندي شكوى الفندق سيء جداً وأنا الحين في المطار").category).toBe("COMPLAINT");
    expect(classifyInquiry("عندي شكوى الفندق سيء جداً وأنا الحين في المطار").priority).toBe("URGENT");
    expect(classifyInquiry("ابغى الغي الحجز واسترد المبلغ").category).toBe("CANCELLATION");
    expect(classifyInquiry("كم سعر باقة العلا؟").category).toBe("PRICE_REQUEST");
    expect(classifyInquiry("مرحبا").category).toBe("GENERAL");
  });

  it("computes totals in integer cents", () => {
    expect(computeTotals([{ quantity: 3, unitPrice: "0.10" }], 0, 15)).toMatchObject({ subtotal: "0.30", vatAmount: "0.05", total: "0.35" });
  });

  it("workflow allows going back but not skipping", () => {
    const ctx = { approvedQuotes: 0, acceptedQuotes: 0, bookings: 0, confirmedBookings: 0, issuedInvoices: 0, invoicesBalanceCents: 0, paidCents: 0, customerDocs: 0 };
    expect(transitionBlockers("PAYMENT_INVOICE", "QUOTE_REVIEW", ctx)).toEqual([]);
    expect(transitionBlockers("QUOTE_REQUESTED", "BOOKING_IN_PROGRESS", ctx)).toEqual(["SKIP_NOT_ALLOWED"]);
  });

  it("role matrix", () => {
    expect(can("SALES", "quotes:approve")).toBe(false);
    expect(can("DEPT_MANAGER", "quotes:approve")).toBe(true);
    expect(can("DEPT_MANAGER", "users:manage")).toBe(false);
    expect(can("CUSTOMER_SERVICE", "finance:read")).toBe(false);
    expect(can("ACCOUNTANT", "payments:allocate")).toBe(true);
  });
});

describe("customer service assistants", () => {
  it("suggests replies from the knowledge base and escalates complaints with a task", async () => {
    await saveArticle(csMgr, { question: "متى تصل التذاكر؟", answer: "تصل التذاكر خلال 24 ساعة من تأكيد الدفع.", category: "DOCUMENTS", keywords: ["التذاكر", "تذكرة"] });
    const s = await suggestReply("متى توصلني التذاكر؟", "DOCUMENTS", "منى");
    expect(s.reply).toContain("24 ساعة");
    const c = await crm.createCustomer(sales, { fullName: "Complainer" });
    const r = await crm.createRequest(sales, { customerId: c.id, title: "Trip", services: ["HOTEL"] });
    const inq = await createInquiry(cs, { customerId: c.id, requestId: r.id, message: "عندي شكوى، الفندق سيء والغرفة غير نظيفة" });
    const after = await db.query.inquiries.findFirst({ where: eq(schema.inquiries.id, inq.id) });
    expect(after?.status).toBe("ESCALATED");
    expect(after?.assigneeId).toBe(sales.id); // routed to the request owner
    const t = await db.select().from(schema.tasks).where(eq(schema.tasks.autoKey, `inquiry:${inq.id}`));
    expect(t).toHaveLength(1);
    const n = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, sales.id));
    expect(n.some((x) => x.type === "INQUIRY_ESCALATED")).toBe(true);
  });
});

describe("operations assistants", () => {
  it("dispatches unassigned ops tasks by load", async () => {
    const opsDept = (await db.query.departments.findFirst({ where: eq(schema.departments.code, "OPERATIONS") }))!.id;
    for (let i = 0; i < 4; i++) await tasks.createTask(opsMgr, { title: `t${i}`, departmentId: opsDept });
    const res = await ops.dispatchTasks(opsMgr);
    expect(res.length).toBeGreaterThanOrEqual(4);
    const counts = new Map<string, number>();
    for (const r of res) counts.set(r.userId, (counts.get(r.userId) ?? 0) + 1);
    const vals = [...counts.values()];
    expect(Math.max(...vals) - Math.min(...vals)).toBeLessThanOrEqual(1);
  });

  it("employees only see their own/department tasks", async () => {
    const t = await tasks.createTask(opsMgr, { title: "secret", assigneeId: opsMgr.id, departmentId: (await db.query.departments.findFirst({ where: eq(schema.departments.code, "MANAGEMENT") }))!.id });
    const csTasks = await tasks.listTasks(cs);
    expect(csTasks.find((x) => x.t.id === t.id)).toBeUndefined();
    await expect(tasks.setTaskStatus(cs, t.id, "DONE")).rejects.toThrow("NOT_FOUND");
  });
});

describe("alerts engine", () => {
  it("raises travel-soon, missing-docs, unconfirmed-booking and overdue-task alerts once per day", async () => {
    const c = await crm.createCustomer(sales, { fullName: "Soon Traveller" });
    const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const r = await crm.createRequest(sales, { customerId: c.id, title: "Soon", departureDate: soon, services: ["HOTEL"] });
    await db.update(schema.requests).set({ stage: "BOOKING_IN_PROGRESS" }).where(eq(schema.requests.id, r.id));
    await ops.createBooking(admin1, r.id, { type: "HOTEL", title: "Hotel", serviceDate: soon });
    await db.execute(sql`update tasks set due_at = now() - interval '1 hour' where request_id = ${r.id}`);
    const first = await runAlerts();
    expect(first.TRAVEL_SOON).toBeGreaterThan(0);
    expect(first.MISSING_DOCS).toBeGreaterThan(0);
    expect(first.BOOKING_UNCONFIRMED).toBeGreaterThan(0);
    expect(first.TASK_OVERDUE).toBeGreaterThan(0);
    const second = await runAlerts();
    expect(second.TRAVEL_SOON ?? 0).toBe(0);
    expect(second.TASK_OVERDUE ?? 0).toBe(0);
  });
});

describe("marketing & management assistants", () => {
  it("collects FAQs, drafts posts, and requires approval before publishing", async () => {
    const faqs = await mkt.frequentQuestions(mktUser);
    expect(faqs.length).toBeGreaterThan(0);
    const ideas = await mkt.contentIdeas(mktUser);
    expect(ideas.length).toBeGreaterThan(0);
    const post = await mkt.saveContent(mktUser, { kind: "POST", title: ideas[0].title, body: mkt.draftPost(ideas[0], "INSTAGRAM"), channels: ["INSTAGRAM"] });
    await expect(mkt.markPublished(mktUser, post.id)).rejects.toThrow("CONTENT_NOT_APPROVED");
    await mkt.submitContent(mktUser, post.id);
    await expect(mkt.decideContent(mktUser, post.id, true)).rejects.toThrow(/FORBIDDEN/);
    await mkt.decideContent(mktMgr, post.id, true);
    await mkt.markPublished(mktUser, post.id);
  });

  it("management dashboard numbers, issues and priorities come from real data", async () => {
    const k = await mgmt.dashboardKpis(admin1);
    expect(k.totalCustomers).toBe(2);
    expect(k.overdueTasks).toBeGreaterThan(0);
    const issues = await mgmt.issuesMonitor(admin1);
    expect(issues.lateTasks.length).toBeGreaterThan(0);
    const pr = await mgmt.priorities(admin1);
    expect(pr.length).toBeGreaterThan(0);
    expect(pr[0].score).toBeGreaterThanOrEqual(pr[pr.length - 1].score);
    await expect(mgmt.dashboardKpis(cs)).rejects.toThrow(/FORBIDDEN/);
  });

  it("audit log records actions and admin can filter it", async () => {
    const logs = await admin.listAudit(admin1, { entityType: "inquiry" });
    expect(logs.length).toBeGreaterThan(0);
    await expect(admin.listAudit(sales)).rejects.toThrow(/FORBIDDEN/);
  });

  it("user management is limited to super admin and blocks self-demotion", async () => {
    await expect(admin.saveUser(opsMgr, { name: "X", email: "x@x.com", role: "SALES", password: "12345678" })).rejects.toThrow(/FORBIDDEN/);
    const u = await admin.saveUser(admin1, { name: "New Sales", email: "NEW@x.com", role: "SALES", password: "12345678" });
    expect(u.email).toBe("new@x.com");
    await expect(admin.saveUser(admin1, { name: "Admin", email: "a@b.com", role: "SALES" }, admin1.id)).rejects.toThrow("CANNOT_DEMOTE_SELF");
  });
});
