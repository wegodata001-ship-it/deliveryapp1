import "server-only";

import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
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

const ROOT = join(process.cwd(), "backups", "managed");

export function backupStoreRoot(): string {
  mkdirSync(ROOT, { recursive: true });
  return ROOT;
}

function catalogPath(): string {
  return join(backupStoreRoot(), "catalog.json");
}

export function readLogicalCatalog(): StoredLogicalBackup[] {
  const path = catalogPath();
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as StoredLogicalBackup[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLogicalCatalog(rows: StoredLogicalBackup[]): void {
  writeFileSync(catalogPath(), JSON.stringify(rows, null, 2), "utf8");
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
  const root = backupStoreRoot();
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}
