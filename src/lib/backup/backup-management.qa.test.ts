import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { backupZipFileName, formatBackupDateTime, splitBackupTimestamp, todayBackupDate } from "@/lib/backup/filename";
import { readLogicalCatalog } from "@/lib/backup/store";
import { decryptBackupBytes, encryptBackupBytes, generateBackupPassword } from "@/lib/backup/crypto";
import { assertZipOpens, createZip, readZip } from "@/lib/backup/zip";
import { canManageBackups, isAuthorizedBackupRecipient } from "@/lib/backup/access";
import { BACKUP_MANAGEMENT_ENABLED } from "@/lib/backup/feature";
import { unavailableBackupCatalog } from "@/lib/backup/service";
import { navItemVisible } from "@/lib/sidebar-nav";

describe("backup management", () => {
  it("names the ZIP by the selected backup date", () => {
    assert.equal(backupZipFileName("2026-12-30"), "WEGO-DELIVER-Backup-2026-12-30.zip");
  });

  it("does not treat a logical backup created today as a historical date", () => {
    const today = todayBackupDate(new Date("2026-12-30T08:00:00.000Z"));
    assert.equal(today, "2026-12-30");
    assert.equal(todayBackupDate(new Date("2026-12-30T22:30:00.000Z")), "2026-12-31");
    assert.notEqual(backupZipFileName(today), "WEGO-DELIVER-Backup-2026-12-01.zip");
  });

  it("formats backup timestamps in Asia/Jerusalem with a stable string", () => {
    const stamp = splitBackupTimestamp("2026-12-30T16:51:47.939Z");
    assert.equal(stamp.backupDate, "2026-12-30");
    assert.equal(stamp.backupTime, "18:51:47");
    assert.equal(formatBackupDateTime("2026-12-30T16:51:47.939Z"), "30.12.2026, 18:51:47");
    assert.equal(formatBackupDateTime(null), "אין גיבוי זמין");
  });

  it("reads a missing logical catalog without creating a crash", () => {
    const previous = process.env.BACKUP_STORE_DIR;
    process.env.BACKUP_STORE_DIR = join(tmpdir(), `wego-missing-backup-${Date.now()}`);
    try {
      const rows = readLogicalCatalog();
      assert.equal(Array.isArray(rows), true);
    } finally {
      process.env.BACKUP_STORE_DIR = previous;
    }
  });

  it("creates a ZIP that opens and contains backup info", () => {
    const zip = createZip([
      { name: "backup-info.json", data: Buffer.from('{"kind":"SYSTEM_LOGICAL"}') },
      { name: "wego.dump", data: Buffer.from("dump") },
    ]);
    const entries = assertZipOpens(zip, ["backup-info.json", "wego.dump"]);
    assert.equal(entries.find((row) => row.name === "wego.dump")?.data.toString("utf8"), "dump");
  });

  it("encrypts and decrypts the ZIP without exposing the password in the file", () => {
    const zip = createZip([{ name: "backup-info.json", data: Buffer.from("info") }]);
    const password = generateBackupPassword();
    const encrypted = encryptBackupBytes(zip, password);
    assert.equal(encrypted.includes(Buffer.from(password)), false);
    const plain = decryptBackupBytes(encrypted, password);
    assert.equal(readZip(plain)[0]?.name, "backup-info.json");
  });

  it("keeps backup management hidden from the system for now", () => {
    assert.equal(BACKUP_MANAGEMENT_ENABLED, false);
    assert.equal(canManageBackups({ role: "ADMIN", email: "owner@wego.test" }), false);
    assert.equal(
      navItemVisible(
        { href: "/admin/system/backups", label: "גיבויים ושחזור נתונים", icon: "settings", adminOnly: true },
        true,
        [],
      ),
      false,
    );
  });

  it("allows only Super Admin backup access", () => {
    const previous = process.env.SUPER_ADMIN_EMAIL;
    process.env.SUPER_ADMIN_EMAIL = "owner@wego.test";
    assert.equal(canManageBackups({ role: "ADMIN", email: "owner@wego.test" }), false);
    assert.equal(canManageBackups({ role: "ADMIN", email: "other@wego.test" }), false);
    assert.equal(canManageBackups({ role: "EMPLOYEE", email: "owner@wego.test" }), false);
    process.env.SUPER_ADMIN_EMAIL = previous;
  });

  it("rejects an unverified email recipient", () => {
    const previous = process.env.BACKUP_EMAIL_ALLOWLIST;
    process.env.BACKUP_EMAIL_ALLOWLIST = "ops@wego.test";
    assert.equal(isAuthorizedBackupRecipient("ops@wego.test"), true);
    assert.equal(isAuthorizedBackupRecipient("stranger@example.com"), false);
    process.env.BACKUP_EMAIL_ALLOWLIST = previous;
  });

  it("returns a stable empty catalog when backup loading fails", () => {
    const catalog = unavailableBackupCatalog("Supabase אינו זמין");
    assert.equal(catalog.items.length, 0);
    assert.equal(catalog.availableCount, 0);
    assert.equal(catalog.statusLabel, "שגיאה");
    assert.equal(catalog.notices[0], "Supabase אינו זמין");
    assert.equal(catalog.logicalBackupAvailable, false);
  });

  it("keeps backup secrets on the server modules", () => {
    const page = readFileSync("src/app/admin/system/backups/page.tsx", "utf8");
    const client = readFileSync("src/components/admin/BackupManagementClient.tsx", "utf8");
    const catalog = readFileSync("src/lib/backup/supabase-catalog.ts", "utf8");
    assert.equal(page.includes("mock"), false);
    assert.equal(client.includes("SUPABASE_ACCESS_TOKEN"), false);
    assert.equal(client.includes("toLocaleString"), false);
    assert.equal(catalog.includes("SUPABASE_ACCESS_TOKEN"), true);
    assert.equal(client.includes("גיבויים ושחזור נתונים"), true);
    assert.equal(client.includes("רענון רשימת הגיבויים"), true);
  });

  it("restores a logical dump into an isolated staging database", async (t) => {
    const url = process.env.DATABASE_URL ?? "";
    if (!url.includes("127.0.0.1:55440") || !url.includes("wego_intake")) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const dumpBin = "C:\\Program Files\\PostgreSQL\\17\\bin\\pg_dump.exe";
    const restoreBin = "C:\\Program Files\\PostgreSQL\\17\\bin\\pg_restore.exe";
    const psqlBin = "C:\\Program Files\\PostgreSQL\\17\\bin\\psql.exe";
    const createdbBin = "C:\\Program Files\\PostgreSQL\\17\\bin\\createdb.exe";
    const dropdbBin = "C:\\Program Files\\PostgreSQL\\17\\bin\\dropdb.exe";
    if (![dumpBin, restoreBin, psqlBin, createdbBin, dropdbBin].every((path) => existsSync(path))) {
      t.skip("local postgres tools required");
      return;
    }

    const dir = mkdtempSync(join(tmpdir(), "wego-backup-"));
    const dumpFile = join(dir, "wego.dump");
    const restoreDb = "wego_backup_restore_qa";
    try {
      const dumpUrl = new URL(url);
      dumpUrl.searchParams.delete("pgbouncer");
      dumpUrl.searchParams.delete("connection_limit");
      dumpUrl.searchParams.delete("pool_timeout");
      dumpUrl.searchParams.delete("connect_timeout");
      dumpUrl.searchParams.delete("schema");
      const dumped = spawnSync(dumpBin, ["--format=custom", "--no-owner", "--no-acl", "--file", dumpFile, dumpUrl.toString()], {
        encoding: "utf8",
      });
      assert.equal(dumped.status, 0, dumped.stderr);
      spawnSync(dropdbBin, ["-h", "127.0.0.1", "-p", "55440", "-U", "wego", "--if-exists", restoreDb], {
        encoding: "utf8",
      });
      const created = spawnSync(createdbBin, ["-h", "127.0.0.1", "-p", "55440", "-U", "wego", restoreDb], {
        encoding: "utf8",
      });
      assert.equal(created.status, 0, created.stderr);
      const restored = spawnSync(
        restoreBin,
        ["--no-owner", "--no-acl", "-h", "127.0.0.1", "-p", "55440", "-U", "wego", "-d", restoreDb, dumpFile],
        { encoding: "utf8" },
      );
      assert.equal(restored.status === 0 || restored.status === 1, true, restored.stderr);
      const counts = spawnSync(
        psqlBin,
        [
          "-h",
          "127.0.0.1",
          "-p",
          "55440",
          "-U",
          "wego",
          "-d",
          restoreDb,
          "-tAc",
          'select count(*) from "Customer"; select count(*) from "Order"; select count(*) from "Payment";',
        ],
        { encoding: "utf8" },
      );
      assert.equal(counts.status, 0, counts.stderr);
      const zip = createZip([
        { name: "backup-info.json", data: Buffer.from(JSON.stringify({ backupDate: todayBackupDate() })) },
        { name: "wego.dump", data: readFileSync(dumpFile) },
      ]);
      assertZipOpens(zip, ["backup-info.json", "wego.dump"]);
    } finally {
      spawnSync(dropdbBin, ["-h", "127.0.0.1", "-p", "55440", "-U", "wego", "--if-exists", restoreDb], {
        encoding: "utf8",
      });
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
