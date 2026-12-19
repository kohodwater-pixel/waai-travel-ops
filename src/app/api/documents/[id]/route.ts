import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { documentForActor, readDocumentFile } from "@/server/operations";
import { audit } from "@/lib/audit";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  const { id } = await params;
  try {
    const doc = await documentForActor(user, id);
    const bytes = await readDocumentFile(doc);
    await audit({ userId: user.id, action: "DOWNLOAD", entityType: "document", entityId: doc.id, customerId: doc.customerId, summary: doc.fileName });
    return new NextResponse(new Uint8Array(bytes), { headers: {
      "Content-Type": doc.mimeType ?? "application/octet-stream",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
