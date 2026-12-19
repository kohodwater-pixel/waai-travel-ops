import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { pageCtx, type SP } from "@/lib/page";
import { listTasks } from "@/server/tasks";
import { ActionForm, Badge, Card, Field, Flash, Input, PageHeader, Select, Table, Td, Textarea, toneFor, SubmitButton, btnClass, cx } from "@/components/ui";
import { createTaskAction, reassignTaskAction, taskStatusAction } from "@/app/actions";

export default async function TasksPage({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await pageCtx("tasks:read", await searchParams);
  const { t, e, dateTime, allow, user, locale } = c;
  const scope = c.one("scope") ?? "mine";
  const st = c.one("status") ?? "OPEN";
  const statuses = st === "OPEN" ? ["TODO", "IN_PROGRESS", "BLOCKED"] : st === "ALL" ? [] : [st];
  const rows = await listTasks(user, { mine: scope === "mine", status: statuses, overdue: !!c.one("overdue") });
  const [users, depts] = await Promise.all([
    db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(eq(schema.users.active, true)).orderBy(asc(schema.users.name)),
    db.select().from(schema.departments).orderBy(asc(schema.departments.sortOrder)),
  ]);
  const back = `/tasks?scope=${scope}&status=${st}`;
  return (
    <>
      <PageHeader title={t("tasks")} />
      <Flash {...c.flash} />
      <div className="grid gap-6 xl:grid-cols-4">
        <Card pad={false} className="xl:col-span-3">
          <form className="flex flex-wrap gap-2 border-b border-ink-100 p-4">
            <Select name="scope" defaultValue={scope} options={[{ value: "mine", label: t("myTasks") }, { value: "team", label: locale === "ar" ? "مهام فريقي" : "Team tasks" }]} className="max-w-[12rem]" />
            <Select name="status" defaultValue={st} options={[{ value: "OPEN", label: locale === "ar" ? "المفتوحة" : "Open" }, ...["TODO", "IN_PROGRESS", "BLOCKED", "DONE"].map((s) => ({ value: s, label: e("taskStatus", s) })), { value: "ALL", label: t("all") }]} className="max-w-[12rem]" />
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="overdue" value="1" defaultChecked={!!c.one("overdue")} />{t("overdue")}</label>
            <button className={btnClass("secondary")}>{t("filter")}</button>
          </form>
          <Table head={[t("title"), t("customer"), t("department"), t("assignee"), t("dueAt"), t("priority"), t("status"), ""]} empty={t("empty")}>
            {rows.map(({ t: task, assigneeName, customerName, requestCode, deptNameAr, deptNameEn }) => {
              const late = task.dueAt && task.dueAt < new Date() && !["DONE", "CANCELLED"].includes(task.status);
              return (
                <tr key={task.id} className="align-top hover:bg-ink-50">
                  <Td className="max-w-sm"><div className="font-medium">{task.title}</div>{task.description && <div className="line-clamp-2 text-xs text-ink-500">{task.description}</div>}
                    {task.requestId && <Link href={`/requests/${task.requestId}`} className="text-xs text-sky-700 num">{requestCode}</Link>}</Td>
                  <Td className="text-xs">{task.customerId ? <Link href={`/customers/${task.customerId}`} className="hover:underline">{customerName}</Link> : "—"}</Td>
                  <Td className="text-xs">{locale === "ar" ? deptNameAr : deptNameEn}</Td>
                  <Td className="text-xs">
                    {allow("tasks:assign") ? (
                      <ActionForm action={reassignTaskAction} hidden={{ id: task.id, back }} label="✓" variant="ghost" size="sm">
                        <Select name="assigneeId" defaultValue={task.assigneeId ?? ""} placeholder="—" options={users.map((u) => ({ value: u.id, label: u.name }))} className="w-32 py-1 text-xs" />
                      </ActionForm>
                    ) : assigneeName ?? "—"}
                  </Td>
                  <Td className={cx("whitespace-nowrap text-xs", late && "font-semibold text-brand-600")}>{dateTime(task.dueAt)}</Td>
                  <Td><Badge tone={toneFor(task.priority)}>{e("priority", task.priority)}</Badge></Td>
                  <Td><Badge tone={toneFor(task.status)}>{e("taskStatus", task.status)}</Badge></Td>
                  <Td className="whitespace-nowrap">
                    {!task.assigneeId && <ActionForm action={taskStatusAction} hidden={{ id: task.id, status: "CLAIM", back }} label={t("claim")} variant="ghost" size="sm" />}
                    {task.status === "TODO" && <ActionForm action={taskStatusAction} hidden={{ id: task.id, status: "IN_PROGRESS", back }} label={t("start")} variant="ghost" size="sm" />}
                    {!["DONE", "CANCELLED"].includes(task.status) && <ActionForm action={taskStatusAction} hidden={{ id: task.id, status: "DONE", back }} label={t("complete")} variant="secondary" size="sm" />}
                    {["TODO", "IN_PROGRESS"].includes(task.status) && <ActionForm action={taskStatusAction} hidden={{ id: task.id, status: "BLOCKED", back }} label={t("block")} variant="ghost" size="sm" />}
                  </Td>
                </tr>
              );
            })}
          </Table>
        </Card>
        {allow("tasks:write") && (
          <Card title={t("newTask")}>
            <form action={createTaskAction} className="space-y-3">
              <input type="hidden" name="back" value={back} />
              <Field label={t("title")}><Input name="title" required /></Field>
              <Field label={t("description")}><Textarea name="description" /></Field>
              <Field label={t("department")}><Select name="departmentId" placeholder="—" options={depts.map((d) => ({ value: d.id, label: locale === "ar" ? d.nameAr : d.nameEn }))} /></Field>
              <Field label={t("assignee")}><Select name="assigneeId" placeholder="—" options={users.map((u) => ({ value: u.id, label: u.name }))} /></Field>
              <Field label={t("dueAt")}><Input name="dueAt" type="datetime-local" /></Field>
              <Field label={t("priority")}><Select name="priority" defaultValue="NORMAL" options={["LOW", "NORMAL", "HIGH", "URGENT"].map((p) => ({ value: p, label: e("priority", p) }))} /></Field>
              <SubmitButton className={btnClass("primary")}>{t("create")}</SubmitButton>
            </form>
          </Card>
        )}
      </div>
    </>
  );
}
