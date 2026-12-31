import "server-only";

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { backupZipFileName, todayBackupDate } from "@/lib/backup/filename";
import { createZip } from "@/lib/backup/zip";
import { decryptBackupBytes, encryptBackupBytes, generateBackupPassword } from "@/lib/backup/crypto";
import {
  backupStoreWritable,
  findLogicalBackup,
  logicalBackupDir,
  readStoredFile,
  upsertLogicalBackup,
  writeStoredFile,
  type StoredLogicalBackup,
} from "@/lib/backup/store";

const jobs = new Map<string, Promise<StoredLogicalBackup>>();

export function dumpConnectionString(): string {
  const raw = (process.env.DIRECT_URL || process.env.DATABASE_URL || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    for (const key of ["pgbouncer", "connection_limit", "pool_timeout", "connect_timeout", "schema"]) {
      url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return raw;
  }
}

function canRunPgDump(command: string): boolean {
  try {
    const result = spawnSync(command, ["--version"], {
      timeout: 3000,
      stdio: "ignore",
      windowsHide: true,
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

export function pgDumpPath(): string | null {
  const candidates = [
    process.env.PG_DUMP_PATH,
    "C:\\Program Files\\PostgreSQL\\17\\bin\\pg_dump.exe",
    "C:\\Program Files\\PostgreSQL\\16\\bin\\pg_dump.exe",
    "/usr/bin/pg_dump",
    "/usr/local/bin/pg_dump",
    "pg_dump",
  ].filter((item): item is string => Boolean(item));
  for (const candidate of candidates) {
    if (candidate !== "pg_dump" && !existsSync(candidate)) continue;
    if (canRunPgDump(candidate)) return candidate;
  }
  return null;
}

export function logicalBackupAvailable(): boolean {
  return Boolean(pgDumpPath()) && backupStoreWritable() && Boolean(dumpConnectionString());
}

function runPgDump(outFile: string): Promise<void> {
  const dump = pgDumpPath();
  const url = dumpConnectionString();
  if (!dump) return Promise.reject(new Error("pg_dump אינו מותקן בשרת"));
  if (!url) return Promise.reject(new Error("חסרה מחרוזת חיבור למסד"));
  return new Promise((resolve, reject) => {
    const child = spawn(
      dump,
      ["--format=custom", "--no-owner", "--no-acl", "--file", outFile, url],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", () => reject(new Error("הפעלת pg_dump נכשלה")));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error("יצירת הגיבוי הלוגי נכשלה"));
    });
    void stderr;
  });
}

export function logicalBackupInfo(input: {
  backupDate: string;
  createdAt: string;
  dumpBytes: number;
}): Record<string, unknown> {
  return {
    product: "WEGO DELIVER",
    backupDate: input.backupDate,
    createdAt: input.createdAt,
    kind: "SYSTEM_LOGICAL",
    typeLabel: "גיבוי לוגי שנוצר על ידי המערכת",
    scope: [
      "customers",
      "orders",
      "payments",
      "ledgers",
      "balances",
      "commissions",
      "cash-flow",
      "shipments",
      "expenses",
      "system-settings",
      "schema-and-relations",
    ],
    includesStorageFiles: false,
    note: "גיבוי מסד הנתונים אינו כולל בהכרח את קובצי Supabase Storage.",
  };
}

export async function createLogicalBackupNow(): Promise<StoredLogicalBackup> {
  const createdAt = new Date().toISOString();
  const backupDate = todayBackupDate(new Date(createdAt));
  const id = `logical:${backupDate}:${createdAt.replace(/[:.]/g, "-")}`;
  const existing = [...jobs.keys()].find((key) => key.startsWith(`logical:${backupDate}:`));
  if (existing && jobs.has(existing)) return jobs.get(existing)!;

  const pending: StoredLogicalBackup = {
    id,
    kind: "SYSTEM_LOGICAL",
    createdAt,
    backupDate,
    fileName: backupZipFileName(backupDate),
    sizeBytes: 0,
    status: "PENDING",
    dumpFile: "",
    encryptedFile: "",
  };
  upsertLogicalBackup(pending);

  const job = (async () => {
    const dir = logicalBackupDir(id.replace(/[:]/g, "_"));
    const dumpFile = join(dir, "wego.dump");
    try {
      await runPgDump(dumpFile);
      const dump = readStoredFile(dumpFile);
      const info = Buffer.from(JSON.stringify(logicalBackupInfo({ backupDate, createdAt, dumpBytes: dump.length }), null, 2));
      const zip = createZip([
        { name: "backup-info.json", data: info },
        { name: "wego.dump", data: dump },
      ]);
      const password = generateBackupPassword();
      const encrypted = encryptBackupBytes(zip, password);
      const encryptedFile = join(dir, `${backupZipFileName(backupDate)}.enc`);
      writeStoredFile(encryptedFile, encrypted);
      writeStoredFile(join(dir, "password.once"), password);
      const done: StoredLogicalBackup = {
        ...pending,
        sizeBytes: zip.length,
        status: "COMPLETED",
        dumpFile,
        encryptedFile,
      };
      upsertLogicalBackup(done);
      return done;
    } catch (error) {
      const failed: StoredLogicalBackup = {
        ...pending,
        status: "FAILED",
        error: error instanceof Error ? error.message : "הגיבוי הלוגי נכשל",
      };
      upsertLogicalBackup(failed);
      throw error;
    } finally {
      jobs.delete(id);
    }
  })();

  jobs.set(id, job);
  void job.catch(() => undefined);
  return pending;
}

export function readLogicalZip(id: string): { zip: Buffer; password: string; row: StoredLogicalBackup } {
  const row = findLogicalBackup(id);
  if (!row || row.status !== "COMPLETED") throw new Error("הגיבוי הלוגי אינו זמין");
  const passwordPath = join(logicalBackupDir(id.replace(/[:]/g, "_")), "password.once");
  const password = readStoredFile(passwordPath).toString("utf8");
  const zip = decryptBackupBytes(readStoredFile(row.encryptedFile), password);
  return { zip, password, row };
}
