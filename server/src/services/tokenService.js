import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { generateAccessToken, generateRefreshToken, verifyRefreshToken } from '../utils/jwt.js';
import { User } from '../models/User.js';
import { UserSession } from '../models/UserSession.js';
import { USER_STATUS } from '../constants/roles.js';
import { logAdminAction } from './auditLogService.js';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Pre-hashes token with SHA-256 to eliminate bcrypt 72-byte truncation
 * ensuring the full cryptographic length of JWTs is verified.
 */
function hashTokenForStorage(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export const tokenService = {
  async generateTokens(user, meta = {}) {
    const tokenVersion = Number(user.tokenVersion || 0);
    const sessionId = meta.sessionId || crypto.randomUUID();

    const accessPayload = {
      id: user._id,
      role: user.role,
      tokenVersion,
    };

    const accessToken = generateAccessToken(accessPayload);
    const refreshToken = generateRefreshToken({
      ...accessPayload,
      sid: sessionId,
      jti: crypto.randomUUID(),
    });

    const tokenDigest = hashTokenForStorage(refreshToken);
    const refreshTokenHash = await bcrypt.hash(tokenDigest, 10);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await UserSession.findOneAndUpdate(
      { sessionId },
      {
        $set: {
          userId: user._id,
          sessionId,
          refreshTokenHash,
          lastRotatedTokenHash: meta.lastRotatedTokenHash || null,
          userAgent: String(meta.userAgent || '').slice(0, 250),
          ipAddress: String(meta.ipAddress || '').slice(0, 80),
          lastUsedAt: new Date(),
          expiresAt,
          revokedAt: null,
        },
      },
      { upsert: true, new: true }
    );

    return { accessToken, refreshToken, sessionId };
  },

  async verifyAndRotateRefreshToken(token) {
    const decoded = verifyRefreshToken(token);
    const user = await User.findById(decoded.id).select('+refreshTokenHash +lastRotatedTokenHash');

    if (!user) {
      throw new Error('User not found');
    }

    if (user.status === USER_STATUS.SUSPENDED || user.status === USER_STATUS.DELETED) {
      throw new Error('Account is suspended or closed');
    }

    if (decoded.tokenVersion !== undefined && Number(decoded.tokenVersion) !== Number(user.tokenVersion || 0)) {
      throw new Error('Session invalidated due to security update');
    }

    const tokenDigest = hashTokenForStorage(token);

    // Preferred multi-session isolated path (per-session sid)
    if (decoded.sid) {
      const sessionDoc = await UserSession.findOne({ sessionId: decoded.sid, userId: user._id });
      if (!sessionDoc || sessionDoc.revokedAt || sessionDoc.expiresAt < new Date()) {
        throw new Error('Refresh session revoked or expired');
      }

      const isMatch = await bcrypt.compare(tokenDigest, sessionDoc.refreshTokenHash);
      if (isMatch) {
        return {
          user,
          sessionId: sessionDoc.sessionId,
          lastRotatedTokenHash: sessionDoc.refreshTokenHash,
        };
      }

      if (sessionDoc.lastRotatedTokenHash) {
        const isReused = await bcrypt.compare(tokenDigest, sessionDoc.lastRotatedTokenHash);
        if (isReused) {
          // Revoke ONLY the compromised session, leaving other concurrent user devices safe
          sessionDoc.revokedAt = new Date();
          await sessionDoc.save();

          await logAdminAction({
            userId: user._id,
            action: 'REFRESH_TOKEN_REUSE_DETECTED',
            entity: 'User',
            entityId: String(user._id),
            oldValue: null,
            newValue: {
              sessionId: sessionDoc.sessionId,
              reason: 'Reused refresh token submitted, session revoked',
            },
          });

          throw new Error('Refresh token reuse detected. Session terminated for security.');
        }
      }

      throw new Error('Refresh token revoked or invalid');
    }

    // Legacy fallback path for pre-upgrade refresh tokens without `sid`
    if (user.refreshTokenHash) {
      const isMatch = await bcrypt.compare(tokenDigest, user.refreshTokenHash);
      if (isMatch) {
        const prevHash = user.refreshTokenHash;
        user.refreshTokenHash = null;
        await user.save();
        return { user, sessionId: null, lastRotatedTokenHash: prevHash };
      }
    }

    throw new Error('Refresh token revoked or invalid');
  },

  async revokeRefreshToken(userId, rawRefreshToken = null) {
    if (rawRefreshToken) {
      try {
        const decoded = verifyRefreshToken(rawRefreshToken);
        if (decoded?.sid) {
          await UserSession.updateOne(
            { sessionId: decoded.sid, userId },
            { $set: { revokedAt: new Date() } }
          );
          return;
        }
      } catch {
        // Fallback below if token cannot be decoded cleanly
      }
    }

    await Promise.all([
      UserSession.updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      ),
      User.findByIdAndUpdate(userId, {
        $set: { refreshTokenHash: null, lastRotatedTokenHash: null },
        $inc: { tokenVersion: 1 },
      }),
    ]);
  },

  async revokeAllSessions(userId) {
    await Promise.all([
      UserSession.updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      ),
      User.findByIdAndUpdate(userId, {
        $set: { refreshTokenHash: null, lastRotatedTokenHash: null },
        $inc: { tokenVersion: 1 },
      }),
    ]);
  },
};

export default tokenService;
