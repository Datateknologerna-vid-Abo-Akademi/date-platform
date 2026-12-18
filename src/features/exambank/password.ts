import { verifyPassword } from "better-auth/crypto";
import {
  isDjangoPbkdf2Sha256Hash,
  verifyDjangoPbkdf2Sha256,
} from "@/platform/auth/django-password";

/**
 * Verifies a submitted shared exam-bank password against the stored hash. The
 * legacy setting uses Django's PBKDF2 format; native Better Auth hashes are
 * accepted too so the setting can be rotated without a migration.
 */
export async function verifyExamBankPassword(
  passwordHash: string | null,
  password: string,
): Promise<boolean> {
  if (!passwordHash) return false;
  if (isDjangoPbkdf2Sha256Hash(passwordHash)) {
    return verifyDjangoPbkdf2Sha256(password, passwordHash);
  }
  return verifyPassword({ hash: passwordHash, password });
}
