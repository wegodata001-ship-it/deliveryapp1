import "server-only";

import { splitBackupTimestamp } from "@/lib/backup/filename";
import type { BackupCatalogItem, BackupStatus } from "@/lib/backup/types";

type ManagementBackup = {
  id: number;
  is_physical_backup: boolean;
  status: string;
  inserted_at: string;
};

type DownloadableBackup = {
  id: number;
  attributes?: {
    is_physical_backup?: boolean;
    inserted_at?: string;
    status?: string;
  };
};

export type SupabaseBackupSnapshot = {
  configured: boolean;
  projectRef: string | null;
  pitrEnabled: boolean | null;
  walgEnabled: boolean | null;
  backups: BackupCatalogItem[];
  error: string | null;
};

export function supabaseProjectRef(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  try {
    const host = new URL(url).hostname;
    const ref = host.split(".")[0]?.trim();
    return ref || null;
  } catch {
    return null;
  }
}

function accessToken(): string | null {
  const token = process.env.SUPABASE_ACCESS_TOKEN?.trim();
  return token || null;
}

function statusOf(value: string): BackupStatus {
  const upper = value.trim().toUpperCase();
  if (
    upper === "COMPLETED" ||
    upper === "FAILED" ||
    upper === "PENDING" ||
    upper === "REMOVED" ||
    upper === "ARCHIVED" ||
    upper === "CANCELLED"
  ) {
    return upper;
  }
  return "UNAVAILABLE";
}

async function managementGet(path: string): Promise<unknown> {
  const token = accessToken();
  if (!token) throw new Error("חסר SUPABASE_ACCESS_TOKEN");
  const res = await fetch(`https://api.supabase.com${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    throw new Error(`Supabase Management API החזיר ${res.status}`);
  }
  return res.json();
}

export async function loadSupabaseBackupSnapshot(): Promise<SupabaseBackupSnapshot> {
  const projectRef = supabaseProjectRef();
  if (!projectRef || !accessToken()) {
    return {
      configured: false,
      projectRef,
      pitrEnabled: null,
      walgEnabled: null,
      backups: [],
      error: !projectRef
        ? "לא זוהה פרויקט Supabase בשרת."
        : "חסר SUPABASE_ACCESS_TOKEN בצד השרת. לא ניתן לקרוא את רשימת הגיבויים המקוריים.",
    };
  }

  try {
    const listed = (await managementGet(`/v1/projects/${projectRef}/database/backups`)) as {
      pitr_enabled?: boolean;
      walg_enabled?: boolean;
      backups?: ManagementBackup[];
    };
    let downloadableIds = new Set<number>();
    try {
      const downloadable = (await managementGet(`/v2/projects/${projectRef}/backups/downloadable-backups`)) as {
        data?: DownloadableBackup[];
      };
      downloadableIds = new Set((downloadable.data ?? []).map((row) => Number(row.id)));
    } catch {
      downloadableIds = new Set();
    }

    const backups = (listed.backups ?? []).map((row) => {
      const stamp = splitBackupTimestamp(row.inserted_at);
      const downloadable = downloadableIds.has(Number(row.id)) && statusOf(row.status) === "COMPLETED";
      return {
        id: `supabase:${row.id}`,
        kind: "SUPABASE_ORIGINAL" as const,
        backupDate: stamp.backupDate,
        backupTime: stamp.backupTime,
        insertedAt: row.inserted_at,
        typeLabel: row.is_physical_backup ? "גיבוי פיזי מקורי של Supabase" : "גיבוי לוגי מקורי של Supabase",
        sizeBytes: null,
        status: statusOf(row.status),
        downloadable,
        downloadBlockedReason: downloadable
          ? null
          : "הגיבוי המקורי של Supabase אינו זמין להורדה. אפשר ליצור גיבוי לוגי של המערכת להיום בלבד.",
        includesStorageFiles: false as const,
      };
    });

    return {
      configured: true,
      projectRef,
      pitrEnabled: listed.pitr_enabled ?? null,
      walgEnabled: listed.walg_enabled ?? null,
      backups,
      error: null,
    };
  } catch (error) {
    return {
      configured: true,
      projectRef,
      pitrEnabled: null,
      walgEnabled: null,
      backups: [],
      error: error instanceof Error ? error.message : "קריאת גיבויי Supabase נכשלה",
    };
  }
}

export async function downloadSupabaseBackupFile(backupNumericId: number): Promise<Buffer> {
  const projectRef = supabaseProjectRef();
  const token = accessToken();
  if (!projectRef || !token) throw new Error("הורדת גיבוי מקורי אינה מוגדרת");
  const res = await fetch(`https://api.supabase.com/v2/projects/${projectRef}/backups/download`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ data: { type: "project_backup_file_url", id: backupNumericId } }),
  });
  if (!res.ok) throw new Error("הגיבוי המקורי אינו זמין להורדה");
  const json = (await res.json()) as { data?: { attributes?: { file_url?: string } } };
  const fileUrl = json.data?.attributes?.file_url;
  if (!fileUrl) throw new Error("לא התקבל קישור הורדה לגיבוי המקורי");
  const fileRes = await fetch(fileUrl);
  if (!fileRes.ok) throw new Error("הורדת קובץ הגיבוי המקורי נכשלה");
  return Buffer.from(await fileRes.arrayBuffer());
}
