import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const MAGIC = Buffer.from("WEGOENC1");

export function generateBackupPassword(): string {
  return randomBytes(18).toString("base64url");
}

export function encryptBackupBytes(plain: Buffer, password: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(password, salt, 32);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, salt, iv, tag, encrypted]);
}

export function decryptBackupBytes(payload: Buffer, password: string): Buffer {
  if (payload.subarray(0, 8).compare(MAGIC) !== 0) {
    throw new Error("קובץ הגיבוי אינו מוצפן בפורמט המערכת");
  }
  const salt = payload.subarray(8, 24);
  const iv = payload.subarray(24, 36);
  const tag = payload.subarray(36, 52);
  const encrypted = payload.subarray(52);
  const key = scryptSync(password, salt, 32);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

export function isEncryptedBackup(payload: Buffer): boolean {
  return payload.subarray(0, 8).compare(MAGIC) === 0;
}
