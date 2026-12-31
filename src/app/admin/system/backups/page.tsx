import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/admin-auth";
import { canManageBackups } from "@/lib/backup/access";
import { BACKUP_MANAGEMENT_ENABLED } from "@/lib/backup/feature";
import { loadBackupCatalog, loadBackupHistory, unavailableBackupCatalog } from "@/lib/backup/service";
import { BackupManagementClient } from "@/components/admin/BackupManagementClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function BackupManagementPage() {
  const me = await requireAuth();
  if (!BACKUP_MANAGEMENT_ENABLED || !canManageBackups(me)) redirect("/admin");

  try {
    const [catalog, history] = await Promise.all([loadBackupCatalog(), loadBackupHistory()]);
    return <BackupManagementClient initialCatalog={catalog} initialHistory={history} />;
  } catch (error) {
    const message = error instanceof Error ? error.message : "טעינת מסך הגיבויים נכשלה";
    return (
      <BackupManagementClient
        initialCatalog={unavailableBackupCatalog(message)}
        initialHistory={[]}
      />
    );
  }
}
