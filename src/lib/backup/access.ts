import "server-only";

import bcrypt from "bcryptjs";
import { isAdminUser, type AppUser } from "@/lib/admin-auth";
import { BACKUP_MANAGEMENT_ENABLED } from "@/lib/backup/feature";
import { prisma } from "@/lib/prisma";

export function canManageBackups(user: Pick<AppUser, "role" | "email">): boolean {
  if (!BACKUP_MANAGEMENT_ENABLED) return false;
  if (!isAdminUser(user)) return false;
  const superEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  if (!superEmail) return true;
  return (user.email ?? "").trim().toLowerCase() === superEmail;
}

export async function verifyBackupReauth(userId: string, password: string): Promise<boolean> {
  const trimmed = password.trim();
  if (!trimmed) return false;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true, isActive: true },
  });
  if (!user?.isActive) return false;
  return bcrypt.compare(trimmed, user.passwordHash);
}

export function authorizedBackupEmails(currentEmail?: string | null): string[] {
  const listed = (process.env.BACKUP_EMAIL_ALLOWLIST ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const extras = [process.env.SUPER_ADMIN_EMAIL, currentEmail]
    .map((item) => item?.trim().toLowerCase())
    .filter((item): item is string => Boolean(item));
  return [...new Set([...listed, ...extras])];
}

export function isAuthorizedBackupRecipient(email: string, currentEmail?: string | null): boolean {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return false;
  const allowed = authorizedBackupEmails(currentEmail);
  if (allowed.length === 0) return false;
  return allowed.includes(normalized);
}

export async function isAuthorizedBackupRecipientAsync(
  email: string,
  currentEmail?: string | null,
): Promise<boolean> {
  if (isAuthorizedBackupRecipient(email, currentEmail)) return true;
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return false;
  const admins = await prisma.user.findMany({
    where: { role: "ADMIN", isActive: true, email: { not: null } },
    select: { email: true },
  });
  return admins.some((row) => (row.email ?? "").trim().toLowerCase() === normalized);
}
