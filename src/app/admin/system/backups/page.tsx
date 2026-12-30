import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/admin-auth";
import { canManageBackups } from "@/lib/backup/access";
import { loadBackupCatalog, loadBackupHistory } from "@/lib/backup/service";
import { BackupManagementClient } from "@/components/admin/BackupManagementClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function BackupManagementPage() {
  const me = await requireAuth();
  if (!canManageBackups(me)) redirect("/admin");
  const [catalog, history] = await Promise.all([loadBackupCatalog(), loadBackupHistory()]);
  return <BackupManagementClient initialCatalog={catalog} initialHistory={history} />;
}
