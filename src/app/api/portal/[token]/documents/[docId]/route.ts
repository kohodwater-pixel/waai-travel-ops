import { NextResponse } from "next/server";
import { portalDocument } from "@/server/admin";
import { readDocumentFile } from "@/server/operations";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string; docId: string }> }) {
  const { token, docId } = await params;
  const doc = await portalDocument(token, docId).catch(() => null);
  if (!doc) return new NextResponse("Not found", { status: 404 });
  const bytes = await readDocumentFile(doc);
  return new NextResponse(new Uint8Array(bytes), { headers: {
    "Content-Type": doc.mimeType ?? "application/octet-stream",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
