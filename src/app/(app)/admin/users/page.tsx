import { pageCtx, type SP } from "@/lib/page";
import { listDepartments, listUsers } from "@/server/admin";
import { ROLES, permissionsFor } from "@/lib/rbac";
import { Badge, Card, Collapse, Field, Flash, Input, PageHeader, Select, Table, Td, SubmitButton, btnClass } from "@/components/ui";
import { saveUserAction } from "@/app/actions";

export default async function UsersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("users:manage", await searchParams);
  const { t, e, dateTime, locale } = c;
  const [users, depts] = await Promise.all([listUsers(), listDepartments()]);
  const deptOpts = depts.map((d) => ({ value: d.id, label: locale === "ar" ? d.nameAr : d.nameEn }));
  const roleOpts = ROLES.map((r) => ({ value: r, label: e("role", r) }));
  const form = (u?: (typeof users)[number]["u"]) => (
    <form action={saveUserAction} className="grid gap-3 sm:grid-cols-3">
      {u && <input type="hidden" name="id" value={u.id} />}<input type="hidden" name="back" value="/admin/users" />
      <Field label={t("name")}><Input name="name" required defaultValue={u?.name} /></Field>
      <Field label={t("email")}><Input name="email" type="email" required defaultValue={u?.email} dir="ltr" /></Field>
      <Field label={t("phone")}><Input name="phone" defaultValue={u?.phone ?? ""} dir="ltr" /></Field>
      <Field label={t("role")}><Select name="role" defaultValue={u?.role ?? "EMPLOYEE"} options={roleOpts} /></Field>
      <Field label={t("department")}><Select name="departmentId" defaultValue={u?.departmentId ?? ""} placeholder="—" options={deptOpts} /></Field>
      <Field label={t("language")}><Select name="locale" defaultValue={u?.locale ?? "ar"} options={[{ value: "ar", label: "العربية" }, { value: "en", label: "English" }]} /></Field>
      <Field label={t("password")} hint={u ? (locale === "ar" ? "اتركه فارغاً لعدم التغيير" : "Leave empty to keep") : "8+"}><Input name="password" type="password" minLength={8} required={!u} dir="ltr" autoComplete="new-password" /></Field>
      <Field label={t("active")}><Select name="active" defaultValue={u?.active === false ? "0" : "1"} options={[{ value: "1", label: t("yes") }, { value: "0", label: t("no") }]} /></Field>
      <div className="flex items-end"><SubmitButton className={btnClass("primary")}>{t("save")}</SubmitButton></div>
    </form>
  );
  return (
    <>
      <PageHeader title={t("users")} />
      <Flash {...c.flash} />
      <div className="space-y-6">
        <Collapse label={t("newUser")}>{form()}</Collapse>
        <Card pad={false}>
          <Table head={[t("name"), t("email"), t("role"), t("department"), t("status"), locale === "ar" ? "آخر دخول" : "Last login", ""]}>
            {users.map(({ u, deptAr, deptEn }) => (
              <tr key={u.id} className="align-top">
                <Td className="font-medium">{u.name}</Td><Td><span dir="ltr" className="text-xs">{u.email}</span></Td>
                <Td><Badge tone="blue">{e("role", u.role)}</Badge></Td><Td>{locale === "ar" ? deptAr : deptEn}</Td>
                <Td>{u.active ? <Badge tone="green">{t("active")}</Badge> : <Badge tone="red">—</Badge>}</Td>
                <Td className="text-xs">{dateTime(u.lastLoginAt)}</Td>
                <Td><details><summary className="text-sm text-sky-700">{t("edit")}</summary><div className="mt-3 w-[min(48rem,80vw)]">{form(u)}</div></details></Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Collapse label={locale === "ar" ? "مصفوفة الصلاحيات" : "Permission matrix"}>
          <div className="overflow-x-auto">
            <table className="text-xs">
              <thead><tr><th className="p-1 text-start" />{ROLES.map((r) => <th key={r} className="p-1">{e("role", r)}</th>)}</tr></thead>
              <tbody>{permissionsFor("SUPER_ADMIN").map((p) => <tr key={p} className="border-t border-ink-100"><td className="p-1 font-mono">{p}</td>{ROLES.map((r) => <td key={r} className="p-1 text-center">{permissionsFor(r).includes(p) ? "●" : ""}</td>)}</tr>)}</tbody>
            </table>
            <p className="mt-2 text-xs text-ink-500">{locale === "ar" ? "دور «موظف» يكتسب صلاحيات إضافية حسب إدارته (مثلاً موظف التسويق يكتب المنشورات)." : "The Employee role gains extra rights from its department (e.g. marketing staff can write posts)."}</p>
          </div>
        </Collapse>
      </div>
    </>
  );
}
