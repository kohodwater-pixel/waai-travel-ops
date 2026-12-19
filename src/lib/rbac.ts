export const ROLES = [
  "SUPER_ADMIN", "DEPT_MANAGER", "EMPLOYEE", "ACCOUNTANT", "SALES", "OPERATIONS", "CUSTOMER_SERVICE",
] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "dashboard:view",
  "customers:read", "customers:write", "customers:delete",
  "requests:read", "requests:write", "requests:stage",
  "tasks:read", "tasks:write", "tasks:assign",
  "quotes:read", "quotes:write", "quotes:approve",
  "bookings:read", "bookings:write",
  "documents:write", "documents:publish",
  "finance:read", "invoices:write", "invoices:approve", "payments:write", "payments:allocate",
  "procurement:read", "procurement:write",
  "service:read", "service:write",
  "marketing:read", "marketing:write", "marketing:approve",
  "messages:write", "messages:approve",
  "management:view", "reports:view",
  "users:manage", "settings:manage", "audit:read",
  "scope:all", // can see every record, not only own/department records
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS] as Permission[];

const MATRIX: Record<Role, Permission[]> = {
  SUPER_ADMIN: ALL,
  DEPT_MANAGER: ALL.filter((p) => !["users:manage", "settings:manage"].includes(p)),
  ACCOUNTANT: [
    "dashboard:view", "customers:read", "requests:read", "tasks:read", "tasks:write",
    "quotes:read", "bookings:read", "finance:read", "invoices:write", "payments:write", "payments:allocate",
    "procurement:read", "messages:write", "reports:view", "scope:all",
  ],
  SALES: [
    "dashboard:view", "customers:read", "customers:write", "requests:read", "requests:write", "requests:stage",
    "tasks:read", "tasks:write", "quotes:read", "quotes:write", "bookings:read", "procurement:read",
    "service:read", "messages:write", "marketing:read",
  ],
  OPERATIONS: [
    "dashboard:view", "customers:read", "customers:write", "requests:read", "requests:write", "requests:stage",
    "tasks:read", "tasks:write", "tasks:assign", "quotes:read", "bookings:read", "bookings:write",
    "documents:write", "procurement:read", "procurement:write", "service:read", "messages:write",
  ],
  CUSTOMER_SERVICE: [
    "dashboard:view", "customers:read", "customers:write", "requests:read", "tasks:read", "tasks:write",
    "bookings:read", "service:read", "service:write", "messages:write", "marketing:read",
  ],
  EMPLOYEE: [
    "dashboard:view", "customers:read", "requests:read", "tasks:read", "tasks:write", "bookings:read",
    "service:read", "marketing:read", "procurement:read",
  ],
};

/** Extra permissions an EMPLOYEE / DEPT-level user gets from the department they work in. */
const DEPT_EXTRAS: Record<string, Permission[]> = {
  SALES: ["customers:write", "requests:write", "requests:stage", "quotes:write", "messages:write"],
  OPERATIONS: ["customers:write", "requests:write", "requests:stage", "bookings:write", "documents:write", "messages:write"],
  CUSTOMER_SERVICE: ["customers:write", "service:write", "messages:write"],
  FINANCE: ["finance:read", "invoices:write", "payments:write", "payments:allocate", "scope:all"],
  PROCUREMENT: ["procurement:write"],
  MARKETING: ["marketing:write"],
  MANAGEMENT: ["management:view", "reports:view"],
};

export function can(role: Role | undefined | null, perm: Permission, deptCode?: string | null): boolean {
  if (!role) return false;
  if (MATRIX[role]?.includes(perm)) return true;
  if (role === "EMPLOYEE" && deptCode) return DEPT_EXTRAS[deptCode]?.includes(perm) ?? false;
  return false;
}

export function permissionsFor(role: Role): Permission[] {
  return MATRIX[role];
}

export class ForbiddenError extends Error {
  constructor(public perm: string) {
    super(`FORBIDDEN:${perm}`);
  }
}
