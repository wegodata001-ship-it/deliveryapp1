import "server-only";

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type StoredLogicalBackup = {
  id: string;
  kind: "SYSTEM_LOGICAL";
  createdAt: string;
  backupDate: string;
  fileName: string;
  sizeBytes: number;
  status: "COMPLETED" | "FAILED" | "PENDING";
  dumpFile: string;
  encryptedFile: string;
  error?: string;
};

function localRoot(): string {
  return join(process.cwd(), "backups", "managed");
}

function tempRoot(): string {
  return join(tmpdir(), "wego-managed-backups");
}

function preferredRoot(): string {
  const override = process.env.BACKUP_STORE_DIR?.trim();
  if (override) return override;
  if (process.env.VERCEL) return tempRoot();
  return localRoot();
}

function tryMkdir(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

export function backupStoreWritable(): boolean {
  return tryMkdir(preferredRoot()) || tryMkdir(tempRoot());
}

export function backupStoreRoot(): string {
  const preferred = preferredRoot();
  if (tryMkdir(preferred)) return preferred;
  const fallback = tempRoot();
  if (tryMkdir(fallback)) return fallback;
  throw new Error("אין תיקייה זמינה לשמירת גיבוי לוגי בשרת זה");
}

function catalogCandidates(): string[] {
  return [...new Set([join(preferredRoot(), "catalog.json"), join(tempRoot(), "catalog.json"), join(localRoot(), "catalog.json")])];
}

function readCatalogFile(path: string): StoredLogicalBackup[] {
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as StoredLogicalBackup[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function readLogicalCatalog(): StoredLogicalBackup[] {
  try {
    for (const path of catalogCandidates()) {
      const rows = readCatalogFile(path);
      if (rows.length > 0) return rows;
    }
    return [];
  } catch {
    return [];
  }
}

export function writeLogicalCatalog(rows: StoredLogicalBackup[]): void {
  writeFileSync(join(backupStoreRoot(), "catalog.json"), JSON.stringify(rows, null, 2), "utf8");
}

export function upsertLogicalBackup(row: StoredLogicalBackup): void {
  const rows = readLogicalCatalog().filter((item) => item.id !== row.id);
  rows.unshift(row);
  writeLogicalCatalog(rows);
}

export function findLogicalBackup(id: string): StoredLogicalBackup | null {
  return readLogicalCatalog().find((row) => row.id === id) ?? null;
}

export function logicalBackupDir(id: string): string {
  const dir = join(backupStoreRoot(), id);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function readStoredFile(path: string): Buffer {
  return readFileSync(path);
}

export function writeStoredFile(path: string, data: Buffer | string): void {
  writeFileSync(path, data);
}

export function listStoredBackupIds(): string[] {
  try {
    const root = backupStoreRoot();
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}
