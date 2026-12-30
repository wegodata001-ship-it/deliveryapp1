export type BackupKind = "SUPABASE_ORIGINAL" | "SYSTEM_LOGICAL";

export type BackupStatus = "COMPLETED" | "FAILED" | "PENDING" | "REMOVED" | "ARCHIVED" | "CANCELLED" | "UNAVAILABLE";

export type BackupCatalogItem = {
  id: string;
  kind: BackupKind;
  backupDate: string;
  backupTime: string;
  insertedAt: string;
  typeLabel: string;
  sizeBytes: number | null;
  status: BackupStatus;
  downloadable: boolean;
  downloadBlockedReason: string | null;
  includesStorageFiles: false;
};

export type BackupCatalog = {
  source: "supabase" | "local-only";
  projectRef: string | null;
  postgresVersion: string | null;
  backupEngine: string;
  retentionLabel: string;
  pitrEnabled: boolean | null;
  lastBackupAt: string | null;
  availableCount: number;
  statusLabel: string;
  originalDownloadAvailable: boolean;
  managementApiConfigured: boolean;
  storageBackup: {
    configured: boolean;
    includedInDatabaseBackup: false;
    note: string;
  };
  logicalBackupAvailable: boolean;
  items: BackupCatalogItem[];
  notices: string[];
};

export type BackupHistoryRow = {
  id: string;
  at: string;
  adminName: string;
  backupId: string;
  backupLabel: string;
  action: "DOWNLOAD" | "EMAIL";
  email: string | null;
  status: string;
};

export type BackupEmailDraft = {
  backupId: string;
  backupDate: string;
  fileName: string;
  sizeBytes: number | null;
};
