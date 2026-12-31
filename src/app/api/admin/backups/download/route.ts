import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/admin-auth";
import { canManageBackups } from "@/lib/backup/access";
import { BACKUP_MANAGEMENT_ENABLED } from "@/lib/backup/feature";
import { consumeBackupDownloadToken } from "@/lib/backup/download-token";
import { buildBackupZip, recordBackupHistory } from "@/lib/backup/service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!BACKUP_MANAGEMENT_ENABLED) {
    return NextResponse.json({ error: "מסך הגיבויים כבוי" }, { status: 404 });
  }
  const me = await getCurrentUser();
  if (!me || !canManageBackups(me)) {
    return NextResponse.json({ error: "אין הרשאה" }, { status: 403 });
  }
  const token = new URL(request.url).searchParams.get("token") ?? "";
  try {
    const backupId = consumeBackupDownloadToken(token, me.id);
    const built = await buildBackupZip(backupId);
    await recordBackupHistory({
      userId: me.id,
      backupId,
      backupLabel: built.fileName,
      action: "DOWNLOAD",
      status: "DOWNLOADED",
    });
    return new NextResponse(new Uint8Array(built.zip), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${built.fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "ההורדה נכשלה" },
      { status: 400 },
    );
  }
}
