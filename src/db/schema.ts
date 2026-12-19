import {
  pgTable, pgEnum, uuid, text, varchar, integer, boolean, timestamp, numeric, jsonb, date, index, uniqueIndex,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

/* ───────────── Enums ───────────── */

export const roleEnum = pgEnum("role", [
  "SUPER_ADMIN", "DEPT_MANAGER", "EMPLOYEE", "ACCOUNTANT", "SALES", "OPERATIONS", "CUSTOMER_SERVICE",
]);

export const deptCodeEnum = pgEnum("dept_code", [
  "SALES", "OPERATIONS", "CUSTOMER_SERVICE", "FINANCE", "PROCUREMENT", "MARKETING", "MANAGEMENT",
]);

/** The 7 stages of a customer request lifecycle */
export const stageEnum = pgEnum("request_stage", [
  "QUOTE_REQUESTED",      // 1. طلب عرض سعر
  "QUOTE_REVIEW",         // 2. انتظار مراجعة واعتماد العرض
  "CUSTOMER_ACCEPTED",    // 3. قبول العميل للعرض
  "BOOKING_IN_PROGRESS",  // 4. بدء تنفيذ الحجز
  "PAYMENT_INVOICE",      // 5. مطابقة الدفعة وإصدار الفاتورة
  "CONFIRMED_DOCUMENTS",  // 6. تأكيد الحجوزات وإرفاق المستندات
  "CLOSED_FOLLOWUP",      // 7. إغلاق الطلب ومتابعة العميل
]);

export const requestStatusEnum = pgEnum("request_status", ["OPEN", "WON", "LOST", "CANCELLED", "CLOSED"]);
export const priorityEnum = pgEnum("priority", ["LOW", "NORMAL", "HIGH", "URGENT"]);
export const taskStatusEnum = pgEnum("task_status", ["TODO", "IN_PROGRESS", "BLOCKED", "DONE", "CANCELLED"]);
export const quoteStatusEnum = pgEnum("quote_status", [
  "DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "ACCEPTED", "REJECTED", "EXPIRED",
]);
export const bookingTypeEnum = pgEnum("booking_type", ["FLIGHT", "HOTEL", "TRANSPORT", "VISA", "TOUR", "INSURANCE", "OTHER"]);
export const bookingStatusEnum = pgEnum("booking_status", ["PENDING", "ON_HOLD", "CONFIRMED", "TICKETED", "CANCELLED"]);
export const invoiceStatusEnum = pgEnum("invoice_status", [
  "DRAFT", "PENDING_APPROVAL", "ISSUED", "PARTIALLY_PAID", "PAID", "VOID",
]);
export const paymentMethodEnum = pgEnum("payment_method", ["BANK_TRANSFER", "CASH", "CARD", "ONLINE", "OTHER"]);
export const docTypeEnum = pgEnum("doc_type", [
  "E_TICKET", "HOTEL_VOUCHER", "VISA", "PASSPORT", "INVOICE", "RECEIPT", "ITINERARY", "OTHER",
]);
export const interactionTypeEnum = pgEnum("interaction_type", ["CALL", "EMAIL", "WHATSAPP", "MEETING", "NOTE", "SMS"]);
export const inquiryCategoryEnum = pgEnum("inquiry_category", [
  "BOOKING_QUESTION", "PRICE_REQUEST", "CHANGE_REQUEST", "CANCELLATION", "PAYMENT", "DOCUMENTS", "COMPLAINT", "GENERAL",
]);
export const inquiryStatusEnum = pgEnum("inquiry_status", ["NEW", "IN_PROGRESS", "ESCALATED", "RESOLVED", "CLOSED"]);
export const messageChannelEnum = pgEnum("message_channel", ["EMAIL", "WHATSAPP"]);
export const messageStatusEnum = pgEnum("message_status", [
  "DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "FAILED", "REJECTED",
]);
export const supplierTypeEnum = pgEnum("supplier_type", ["AIRLINE", "HOTEL", "TRANSPORT", "VISA_AGENT", "DMC", "OTHER"]);
export const offerStatusEnum = pgEnum("offer_status", ["ACTIVE", "SELECTED", "EXPIRED", "REJECTED"]);
export const contentStatusEnum = pgEnum("content_status", ["IDEA", "DRAFT", "PENDING_APPROVAL", "APPROVED", "PUBLISHED", "ARCHIVED"]);
export const approvalStatusEnum = pgEnum("approval_status", ["PENDING", "APPROVED", "REJECTED"]);

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const money = (name: string) => numeric(name, { precision: 14, scale: 2 });

/* ───────────── Organisation ───────────── */

export const departments = pgTable("departments", {
  id: id(),
  code: deptCodeEnum("code").notNull().unique(),
  nameAr: text("name_ar").notNull(),
  nameEn: text("name_en").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  managerId: uuid("manager_id"),
  createdAt: createdAt(),
});

/** 21 functional assistants (3 per department). Each one is a built-in helper module. */
export const assistants = pgTable("assistants", {
  id: id(),
  key: varchar("key", { length: 64 }).notNull().unique(),
  departmentId: uuid("department_id").notNull().references(() => departments.id),
  nameAr: text("name_ar").notNull(),
  nameEn: text("name_en").notNull(),
  descriptionAr: text("description_ar").notNull(),
  descriptionEn: text("description_en").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const users = pgTable("users", {
  id: id(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  name: text("name").notNull(),
  phone: varchar("phone", { length: 32 }),
  passwordHash: text("password_hash").notNull(),
  role: roleEnum("role").notNull().default("EMPLOYEE"),
  departmentId: uuid("department_id").references(() => departments.id),
  locale: varchar("locale", { length: 5 }).notNull().default("ar"),
  active: boolean("active").notNull().default(true),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ───────────── CRM ───────────── */

export const customers = pgTable("customers", {
  id: id(),
  code: varchar("code", { length: 20 }).notNull().unique(),
  fullName: text("full_name").notNull(),
  type: varchar("type", { length: 16 }).notNull().default("INDIVIDUAL"), // INDIVIDUAL | COMPANY | GROUP
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 32 }),
  whatsapp: varchar("whatsapp", { length: 32 }),
  nationality: varchar("nationality", { length: 64 }),
  city: varchar("city", { length: 64 }),
  passportNumber: varchar("passport_number", { length: 32 }),
  passportExpiry: date("passport_expiry"),
  source: varchar("source", { length: 32 }), // website, whatsapp, referral, instagram...
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  ownerId: uuid("owner_id").references(() => users.id),
  portalToken: varchar("portal_token", { length: 64 }).unique(),
  portalEnabled: boolean("portal_enabled").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("customers_name_idx").on(t.fullName), index("customers_phone_idx").on(t.phone)]);

/** Travellers attached to a customer (group members / family) */
export const travelers = pgTable("travelers", {
  id: id(),
  customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
  fullName: text("full_name").notNull(),
  passportNumber: varchar("passport_number", { length: 32 }),
  passportExpiry: date("passport_expiry"),
  nationality: varchar("nationality", { length: 64 }),
  birthDate: date("birth_date"),
  createdAt: createdAt(),
});

export const interactions = pgTable("interactions", {
  id: id(),
  customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
  requestId: uuid("request_id"),
  type: interactionTypeEnum("type").notNull(),
  direction: varchar("direction", { length: 8 }).notNull().default("OUT"), // IN | OUT
  subject: text("subject"),
  body: text("body").notNull(),
  userId: uuid("user_id").references(() => users.id),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
});

export const notes = pgTable("notes", {
  id: id(),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
  requestId: uuid("request_id"),
  body: text("body").notNull(),
  internal: boolean("internal").notNull().default(true),
  userId: uuid("user_id").references(() => users.id),
  createdAt: createdAt(),
});

/* ───────────── Requests / workflow ───────────── */

export const requests = pgTable("requests", {
  id: id(),
  code: varchar("code", { length: 20 }).notNull().unique(),
  customerId: uuid("customer_id").notNull().references(() => customers.id),
  title: text("title").notNull(),
  description: text("description"),
  destination: text("destination"),
  departureDate: date("departure_date"),
  returnDate: date("return_date"),
  adults: integer("adults").notNull().default(1),
  children: integer("children").notNull().default(0),
  infants: integer("infants").notNull().default(0),
  budget: money("budget"),
  currency: varchar("currency", { length: 3 }).notNull().default("SAR"),
  services: jsonb("services").$type<string[]>().notNull().default([]), // FLIGHT, HOTEL, VISA ...
  stage: stageEnum("stage").notNull().default("QUOTE_REQUESTED"),
  stageEnteredAt: timestamp("stage_entered_at", { withTimezone: true }).notNull().defaultNow(),
  status: requestStatusEnum("status").notNull().default("OPEN"),
  priority: priorityEnum("priority").notNull().default("NORMAL"),
  assigneeId: uuid("assignee_id").references(() => users.id),
  departmentId: uuid("department_id").references(() => departments.id),
  source: varchar("source", { length: 32 }),
  analysis: jsonb("analysis").$type<Record<string, unknown>>(),
  lastCustomerContactAt: timestamp("last_customer_contact_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdById: uuid("created_by_id").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("requests_stage_idx").on(t.stage), index("requests_customer_idx").on(t.customerId)]);

export const stageHistory = pgTable("stage_history", {
  id: id(),
  requestId: uuid("request_id").notNull().references(() => requests.id, { onDelete: "cascade" }),
  stage: stageEnum("stage").notNull(),
  enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().defaultNow(),
  leftAt: timestamp("left_at", { withTimezone: true }),
  userId: uuid("user_id").references(() => users.id),
  note: text("note"),
});

/* ───────────── Tasks ───────────── */

export const tasks = pgTable("tasks", {
  id: id(),
  title: text("title").notNull(),
  description: text("description"),
  status: taskStatusEnum("status").notNull().default("TODO"),
  priority: priorityEnum("priority").notNull().default("NORMAL"),
  dueAt: timestamp("due_at", { withTimezone: true }),
  assigneeId: uuid("assignee_id").references(() => users.id),
  departmentId: uuid("department_id").references(() => departments.id),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
  requestId: uuid("request_id").references(() => requests.id, { onDelete: "set null" }),
  bookingId: uuid("booking_id"),
  invoiceId: uuid("invoice_id"),
  stage: stageEnum("stage"),
  autoKey: varchar("auto_key", { length: 120 }), // dedupe key for tasks created by assistants
  createdById: uuid("created_by_id").references(() => users.id),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("tasks_assignee_idx").on(t.assigneeId), uniqueIndex("tasks_auto_key_idx").on(t.autoKey)]);

/* ───────────── Quotes ───────────── */

export const quotes = pgTable("quotes", {
  id: id(),
  code: varchar("code", { length: 20 }).notNull().unique(),
  requestId: uuid("request_id").notNull().references(() => requests.id, { onDelete: "cascade" }),
  customerId: uuid("customer_id").notNull().references(() => customers.id),
  version: integer("version").notNull().default(1),
  title: text("title").notNull(),
  status: quoteStatusEnum("status").notNull().default("DRAFT"),
  currency: varchar("currency", { length: 3 }).notNull().default("SAR"),
  subtotal: money("subtotal").notNull().default("0"),
  discount: money("discount").notNull().default("0"),
  vatRate: numeric("vat_rate", { precision: 5, scale: 2 }).notNull().default("15"),
  vatAmount: money("vat_amount").notNull().default("0"),
  total: money("total").notNull().default("0"),
  costTotal: money("cost_total").notNull().default("0"),
  validUntil: date("valid_until"),
  terms: text("terms"),
  notesForCustomer: text("notes_for_customer"),
  preparedById: uuid("prepared_by_id").references(() => users.id),
  approvedById: uuid("approved_by_id").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  respondedAt: timestamp("responded_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const quoteItems = pgTable("quote_items", {
  id: id(),
  quoteId: uuid("quote_id").notNull().references(() => quotes.id, { onDelete: "cascade" }),
  type: bookingTypeEnum("type").notNull().default("OTHER"),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 10, scale: 2 }).notNull().default("1"),
  unitPrice: money("unit_price").notNull().default("0"),
  unitCost: money("unit_cost").notNull().default("0"),
  supplierOfferId: uuid("supplier_offer_id"),
  sortOrder: integer("sort_order").notNull().default(0),
});

/* ───────────── Bookings & documents ───────────── */

export const suppliers = pgTable("suppliers", {
  id: id(),
  name: text("name").notNull(),
  type: supplierTypeEnum("type").notNull(),
  contactName: text("contact_name"),
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 32 }),
  city: varchar("city", { length: 64 }),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const supplierOffers = pgTable("supplier_offers", {
  id: id(),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
  requestId: uuid("request_id").references(() => requests.id, { onDelete: "set null" }),
  type: bookingTypeEnum("type").notNull(),
  title: text("title").notNull(),
  details: text("details"),
  serviceDate: date("service_date"),
  serviceEndDate: date("service_end_date"),
  price: money("price").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("SAR"),
  validUntil: timestamp("valid_until", { withTimezone: true }),
  status: offerStatusEnum("status").notNull().default("ACTIVE"),
  receivedById: uuid("received_by_id").references(() => users.id),
  createdAt: createdAt(),
});

export const bookings = pgTable("bookings", {
  id: id(),
  code: varchar("code", { length: 20 }).notNull().unique(),
  requestId: uuid("request_id").references(() => requests.id, { onDelete: "set null" }),
  customerId: uuid("customer_id").notNull().references(() => customers.id),
  supplierId: uuid("supplier_id").references(() => suppliers.id),
  type: bookingTypeEnum("type").notNull(),
  status: bookingStatusEnum("status").notNull().default("PENDING"),
  title: text("title").notNull(),
  reference: varchar("reference", { length: 64 }), // PNR / confirmation no.
  serviceDate: timestamp("service_date", { withTimezone: true }),
  serviceEndDate: timestamp("service_end_date", { withTimezone: true }),
  pax: integer("pax").notNull().default(1),
  cost: money("cost").notNull().default("0"),
  sellPrice: money("sell_price").notNull().default("0"),
  currency: varchar("currency", { length: 3 }).notNull().default("SAR"),
  details: text("details"),
  optionDeadline: timestamp("option_deadline", { withTimezone: true }), // hold expiry
  assigneeId: uuid("assignee_id").references(() => users.id),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("bookings_service_idx").on(t.serviceDate)]);

export const documents = pgTable("documents", {
  id: id(),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").references(() => requests.id, { onDelete: "set null" }),
  bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
  invoiceId: uuid("invoice_id"),
  type: docTypeEnum("type").notNull().default("OTHER"),
  fileName: text("file_name").notNull(),
  storageKey: text("storage_key").notNull(),
  mimeType: varchar("mime_type", { length: 120 }),
  sizeBytes: integer("size_bytes"),
  visibleToCustomer: boolean("visible_to_customer").notNull().default(false),
  approvedById: uuid("approved_by_id").references(() => users.id),
  uploadedById: uuid("uploaded_by_id").references(() => users.id),
  createdAt: createdAt(),
});

/* ───────────── Finance ───────────── */

export const invoices = pgTable("invoices", {
  id: id(),
  number: varchar("number", { length: 24 }).notNull().unique(),
  customerId: uuid("customer_id").notNull().references(() => customers.id),
  requestId: uuid("request_id").references(() => requests.id, { onDelete: "set null" }),
  quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "set null" }),
  status: invoiceStatusEnum("status").notNull().default("DRAFT"),
  currency: varchar("currency", { length: 3 }).notNull().default("SAR"),
  subtotal: money("subtotal").notNull().default("0"),
  vatAmount: money("vat_amount").notNull().default("0"),
  total: money("total").notNull().default("0"),
  amountPaid: money("amount_paid").notNull().default("0"),
  issueDate: date("issue_date"),
  dueDate: date("due_date"),
  notes: text("notes"),
  preparedById: uuid("prepared_by_id").references(() => users.id),
  approvedById: uuid("approved_by_id").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const invoiceItems = pgTable("invoice_items", {
  id: id(),
  invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 10, scale: 2 }).notNull().default("1"),
  unitPrice: money("unit_price").notNull().default("0"),
  bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** Money received (bank transfers etc.) — may be unmatched until finance links it */
export const payments = pgTable("payments", {
  id: id(),
  reference: varchar("reference", { length: 64 }),
  payerName: text("payer_name").notNull(),
  customerId: uuid("customer_id").references(() => customers.id),
  amount: money("amount").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("SAR"),
  method: paymentMethodEnum("method").notNull().default("BANK_TRANSFER"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  bankAccount: varchar("bank_account", { length: 64 }),
  notes: text("notes"),
  recordedById: uuid("recorded_by_id").references(() => users.id),
  createdAt: createdAt(),
});

export const paymentAllocations = pgTable("payment_allocations", {
  id: id(),
  paymentId: uuid("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
  invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  amount: money("amount").notNull(),
  allocatedById: uuid("allocated_by_id").references(() => users.id),
  createdAt: createdAt(),
});

/** Outgoing costs paid to suppliers etc. — used for profit reporting */
export const expenses = pgTable("expenses", {
  id: id(),
  description: text("description").notNull(),
  amount: money("amount").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("SAR"),
  paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
  supplierId: uuid("supplier_id").references(() => suppliers.id),
  requestId: uuid("request_id").references(() => requests.id, { onDelete: "set null" }),
  bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
  recordedById: uuid("recorded_by_id").references(() => users.id),
  createdAt: createdAt(),
});

/* ───────────── Customer service ───────────── */

export const inquiries = pgTable("inquiries", {
  id: id(),
  code: varchar("code", { length: 20 }).notNull().unique(),
  customerId: uuid("customer_id").references(() => customers.id),
  requestId: uuid("request_id").references(() => requests.id, { onDelete: "set null" }),
  channel: interactionTypeEnum("channel").notNull().default("WHATSAPP"),
  subject: text("subject"),
  message: text("message").notNull(),
  category: inquiryCategoryEnum("category").notNull().default("GENERAL"),
  status: inquiryStatusEnum("status").notNull().default("NEW"),
  priority: priorityEnum("priority").notNull().default("NORMAL"),
  suggestedReply: text("suggested_reply"),
  finalReply: text("final_reply"),
  assigneeId: uuid("assignee_id").references(() => users.id),
  firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Company knowledge used to suggest replies and build FAQs */
export const knowledgeArticles = pgTable("knowledge_articles", {
  id: id(),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  category: inquiryCategoryEnum("category").notNull().default("GENERAL"),
  keywords: jsonb("keywords").$type<string[]>().notNull().default([]),
  isFaq: boolean("is_faq").notNull().default(false),
  timesUsed: integer("times_used").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ───────────── Marketing ───────────── */

export const contentItems = pgTable("content_items", {
  id: id(),
  kind: varchar("kind", { length: 16 }).notNull().default("POST"), // IDEA | POST | CAMPAIGN
  title: text("title").notNull(),
  body: text("body"),
  channels: jsonb("channels").$type<string[]>().notNull().default([]),
  status: contentStatusEnum("status").notNull().default("IDEA"),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  sourceNote: text("source_note"),
  ownerId: uuid("owner_id").references(() => users.id),
  approvedById: uuid("approved_by_id").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ───────────── Messaging, approvals, notifications, audit ───────────── */

export const outboundMessages = pgTable("outbound_messages", {
  id: id(),
  channel: messageChannelEnum("channel").notNull().default("EMAIL"),
  purpose: varchar("purpose", { length: 32 }).notNull(), // QUOTE, BOOKING_CONFIRMATION, TICKET, VOUCHER, REMINDER, INVOICE, GENERAL
  financial: boolean("financial").notNull().default(false),
  customerId: uuid("customer_id").references(() => customers.id),
  requestId: uuid("request_id").references(() => requests.id, { onDelete: "set null" }),
  quoteId: uuid("quote_id"),
  invoiceId: uuid("invoice_id"),
  toAddress: text("to_address").notNull(),
  subject: text("subject"),
  body: text("body").notNull(),
  attachmentIds: jsonb("attachment_ids").$type<string[]>().notNull().default([]),
  status: messageStatusEnum("status").notNull().default("DRAFT"),
  createdById: uuid("created_by_id").references(() => users.id),
  approvedById: uuid("approved_by_id").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  error: text("error"),
  createdAt: createdAt(),
});

export const approvals = pgTable("approvals", {
  id: id(),
  entityType: varchar("entity_type", { length: 32 }).notNull(), // QUOTE | INVOICE | MESSAGE | CONTENT | DOCUMENT
  entityId: uuid("entity_id").notNull(),
  title: text("title").notNull(),
  requiredRole: roleEnum("required_role"),
  departmentId: uuid("department_id").references(() => departments.id),
  status: approvalStatusEnum("status").notNull().default("PENDING"),
  requestedById: uuid("requested_by_id").references(() => users.id),
  decidedById: uuid("decided_by_id").references(() => users.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  comment: text("comment"),
  createdAt: createdAt(),
}, (t) => [index("approvals_entity_idx").on(t.entityType, t.entityId)]);

export const notifications = pgTable("notifications", {
  id: id(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  departmentId: uuid("department_id").references(() => departments.id),
  type: varchar("type", { length: 40 }).notNull(),
  severity: varchar("severity", { length: 10 }).notNull().default("INFO"), // INFO | WARNING | CRITICAL
  title: text("title").notNull(),
  body: text("body"),
  entityType: varchar("entity_type", { length: 32 }),
  entityId: uuid("entity_id"),
  link: text("link"),
  dedupeKey: varchar("dedupe_key", { length: 160 }),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("notifications_dedupe_idx").on(t.dedupeKey), index("notifications_user_idx").on(t.userId)]);

export const auditLogs = pgTable("audit_logs", {
  id: id(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  actorLabel: text("actor_label"),
  action: varchar("action", { length: 48 }).notNull(), // CREATE, UPDATE, DELETE, APPROVE, REJECT, STAGE_CHANGE, LOGIN, SEND ...
  entityType: varchar("entity_type", { length: 32 }).notNull(),
  entityId: uuid("entity_id"),
  customerId: uuid("customer_id"),
  summary: text("summary"),
  changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>(),
  ip: varchar("ip", { length: 64 }),
  createdAt: createdAt(),
}, (t) => [index("audit_entity_idx").on(t.entityType, t.entityId), index("audit_customer_idx").on(t.customerId)]);

export const integrationSettings = pgTable("integration_settings", {
  id: id(),
  key: varchar("key", { length: 32 }).notNull().unique(), // EMAIL_SMTP | WHATSAPP | BOOKING_GDS
  enabled: boolean("enabled").notNull().default(false),
  config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
  lastTestAt: timestamp("last_test_at", { withTimezone: true }),
  lastTestOk: boolean("last_test_ok"),
  lastTestMessage: text("last_test_message"),
  updatedById: uuid("updated_by_id").references(() => users.id),
  updatedAt: updatedAt(),
});

export const counters = pgTable("counters", {
  key: varchar("key", { length: 32 }).primaryKey(),
  value: integer("value").notNull().default(0),
});

/* ───────────── Relations ───────────── */

export const usersRelations = relations(users, ({ one }) => ({
  department: one(departments, { fields: [users.departmentId], references: [departments.id] }),
}));
export const departmentsRelations = relations(departments, ({ many }) => ({
  assistants: many(assistants),
  users: many(users),
}));
export const assistantsRelations = relations(assistants, ({ one }) => ({
  department: one(departments, { fields: [assistants.departmentId], references: [departments.id] }),
}));
export const customersRelations = relations(customers, ({ one, many }) => ({
  owner: one(users, { fields: [customers.ownerId], references: [users.id] }),
  requests: many(requests),
  travelers: many(travelers),
}));
export const requestsRelations = relations(requests, ({ one, many }) => ({
  customer: one(customers, { fields: [requests.customerId], references: [customers.id] }),
  assignee: one(users, { fields: [requests.assigneeId], references: [users.id] }),
  history: many(stageHistory),
  quotes: many(quotes),
  bookings: many(bookings),
}));
export const travelersRelations = relations(travelers, ({ one }) => ({
  customer: one(customers, { fields: [travelers.customerId], references: [customers.id] }),
}));
export const stageHistoryRelations = relations(stageHistory, ({ one }) => ({
  request: one(requests, { fields: [stageHistory.requestId], references: [requests.id] }),
  user: one(users, { fields: [stageHistory.userId], references: [users.id] }),
}));
export const quotesRelations = relations(quotes, ({ one, many }) => ({
  request: one(requests, { fields: [quotes.requestId], references: [requests.id] }),
  customer: one(customers, { fields: [quotes.customerId], references: [customers.id] }),
  items: many(quoteItems),
}));
export const quoteItemsRelations = relations(quoteItems, ({ one }) => ({
  quote: one(quotes, { fields: [quoteItems.quoteId], references: [quotes.id] }),
}));
export const bookingsRelations = relations(bookings, ({ one }) => ({
  request: one(requests, { fields: [bookings.requestId], references: [requests.id] }),
  customer: one(customers, { fields: [bookings.customerId], references: [customers.id] }),
  supplier: one(suppliers, { fields: [bookings.supplierId], references: [suppliers.id] }),
}));
export const invoicesRelations = relations(invoices, ({ one, many }) => ({
  customer: one(customers, { fields: [invoices.customerId], references: [customers.id] }),
  items: many(invoiceItems),
  allocations: many(paymentAllocations),
}));
export const invoiceItemsRelations = relations(invoiceItems, ({ one }) => ({
  invoice: one(invoices, { fields: [invoiceItems.invoiceId], references: [invoices.id] }),
}));
export const paymentsRelations = relations(payments, ({ one, many }) => ({
  customer: one(customers, { fields: [payments.customerId], references: [customers.id] }),
  allocations: many(paymentAllocations),
}));
export const paymentAllocationsRelations = relations(paymentAllocations, ({ one }) => ({
  payment: one(payments, { fields: [paymentAllocations.paymentId], references: [payments.id] }),
  invoice: one(invoices, { fields: [paymentAllocations.invoiceId], references: [invoices.id] }),
}));
export const supplierOffersRelations = relations(supplierOffers, ({ one }) => ({
  supplier: one(suppliers, { fields: [supplierOffers.supplierId], references: [suppliers.id] }),
}));
