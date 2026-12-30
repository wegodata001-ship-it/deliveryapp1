import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backupStoreRoot } from "@/lib/backup/store";

type TokenRow = {
  backupId: string;
  userId: string;
  expiresAt: number;
  used: boolean;
};

function secret(): string {
  return process.env.SESSION_SECRET || "wego-backup-download";
}

function tokenPath(): string {
  return join(backupStoreRoot(), "download-tokens.json");
}

function readTokens(): Record<string, TokenRow> {
  const path = tokenPath();
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, TokenRow>;
  } catch {
    return {};
  }
}

function writeTokens(rows: Record<string, TokenRow>): void {
  writeFileSync(tokenPath(), JSON.stringify(rows), "utf8");
}

export function issueBackupDownloadToken(backupId: string, userId: string): string {
  const nonce = randomBytes(16).toString("hex");
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const payload = `${backupId}.${userId}.${expiresAt}.${nonce}`;
  const sig = createHmac("sha256", secret()).update(payload).digest("hex");
  const token = `${payload}.${sig}`;
  const rows = readTokens();
  rows[token] = { backupId, userId, expiresAt, used: false };
  writeTokens(rows);
  return token;
}

export function consumeBackupDownloadToken(token: string, userId: string): string {
  const rows = readTokens();
  const row = rows[token];
  if (!row || row.used || row.userId !== userId || row.expiresAt < Date.now()) {
    throw new Error("קישור ההורדה אינו תקף");
  }
  const parts = token.split(".");
  const sig = parts.pop() ?? "";
  const payload = parts.join(".");
  const expected = createHmac("sha256", secret()).update(payload).digest("hex");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error("קישור ההורדה אינו תקף");
  }
  row.used = true;
  rows[token] = row;
  writeTokens(rows);
  return row.backupId;
}
