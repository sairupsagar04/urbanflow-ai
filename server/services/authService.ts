import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';

export type Role = 'operator' | 'engineer' | 'admin';
export interface AuthUser {
  id: number;
  email: string;
  displayName: string;
  role: Role;
}

/**
 * Access token: short-lived JWT (15 min), held in browser memory only.
 * Refresh token: opaque, httpOnly cookie, rotated on every use, stored
 * hashed in Postgres. Reuse of an already-rotated token = theft signal
 * -> whole family revoked (handled in repositories/auth routes).
 * Role is NOT trusted from the JWT for authorization decisions that
 * matter: requireAuth reloads the user row on every request, so a
 * demoted/deactivated user loses access immediately.
 */
export class AuthService {
  private key: Uint8Array;
  constructor(
    secret: string,
    private accessTtlSec: number,
    readonly refreshTtlDays: number,
  ) {
    this.key = new TextEncoder().encode(secret);
  }

  hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, 12);
  }
  verifyPassword(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  async signAccessToken(user: AuthUser): Promise<string> {
    return new SignJWT({ email: user.email, role: user.role, name: user.displayName })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(user.id))
      .setIssuedAt()
      .setExpirationTime(`${this.accessTtlSec}s`)
      .sign(this.key);
  }

  async verifyAccessToken(token: string): Promise<{ userId: number }> {
    const { payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'] });
    const userId = Number(payload.sub);
    if (!Number.isInteger(userId)) throw new Error('bad subject');
    return { userId };
  }

  newRefreshToken(): { token: string; tokenHash: string; familyId: string; expiresAt: Date } {
    const token = randomBytes(48).toString('base64url');
    return {
      token,
      tokenHash: AuthService.hashToken(token),
      familyId: randomUUID(),
      expiresAt: new Date(Date.now() + this.refreshTtlDays * 86_400_000),
    };
  }

  static hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}

export const REFRESH_COOKIE = 'urbanflow_refresh';
