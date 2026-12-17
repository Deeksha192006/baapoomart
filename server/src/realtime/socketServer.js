import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { Vendor } from '../models/Vendor.js';

let ioInstance = null;

function buildAllowedSocketOrigins() {
  const raw = env.CORS_ORIGIN || '';
  const origins = raw
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (env.NODE_ENV !== 'production') {
    origins.push('http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3000');
  }
  return [...new Set(origins)];
}

/**
 * Attaches an authenticated Socket.IO server to the main HTTP server.
 * Users can only subscribe to their authorized user, vendor, or admin rooms.
 */
export function attachSocketServer(httpServer) {
  if (ioInstance) return ioInstance;

  const allowedOrigins = buildAllowedSocketOrigins();

  ioInstance = new Server(httpServer, {
    path: '/socket.io',
    cors: {
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        const clean = String(origin).replace(/\/$/, '');
        if (
          allowedOrigins.includes(clean) ||
          (env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean))
        ) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed for Socket.IO'));
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  ioInstance.use(async (socket, next) => {
    try {
      const authHeader = socket.handshake.headers?.authorization || '';
      const rawToken =
        socket.handshake.auth?.token ||
        (authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null);

      if (!rawToken) {
        return next(new Error('Authentication required'));
      }

      const decoded = jwt.verify(rawToken, env.JWT_ACCESS_SECRET);
      const decodedUserId = decoded.id || decoded.userId;
      const decodedTokenVersion = decoded.tokenVersion ?? decoded.tv;
      const user = await User.findById(decodedUserId)
        .select('_id role status tokenVersion')
        .lean();

      if (!user || user.status !== 'ACTIVE') {
        return next(new Error('Invalid or inactive account'));
      }

      if (decodedTokenVersion !== undefined && Number(decodedTokenVersion) !== Number(user.tokenVersion || 0)) {
        return next(new Error('Session invalidated'));
      }

      let vendorId = null;
      if (user.role === 'VENDOR') {
        const vendor = await Vendor.findOne({ userId: user._id }).select('_id').lean();
        if (vendor) vendorId = vendor._id.toString();
      }

      socket.data.user = {
        userId: user._id.toString(),
        role: user.role,
        vendorId,
      };
      return next();
    } catch {
      return next(new Error('Unauthorized socket connection'));
    }
  });

  ioInstance.on('connection', (socket) => {
    const { userId, role, vendorId } = socket.data.user || {};
    if (userId) {
      socket.join(`user:${userId}`);
    }
    if (vendorId) {
      socket.join(`vendor:${vendorId}`);
    }
    if (role === 'SUPER_ADMIN') {
      socket.join('role:SUPER_ADMIN');
      socket.join('role:ADMIN');
    } else if (role === 'ADMIN') {
      socket.join('role:ADMIN');
    }

    socket.emit('realtime:connected', {
      userId,
      role,
      vendorId,
      connectedAt: new Date().toISOString(),
    });
  });

  return ioInstance;
}

export function emitToUser(userId, event, payload) {
  if (!ioInstance || !userId) return;
  ioInstance.to(`user:${userId.toString()}`).emit(event, payload);
}

export function emitToVendor(vendorId, event, payload) {
  if (!ioInstance || !vendorId) return;
  ioInstance.to(`vendor:${vendorId.toString()}`).emit(event, payload);
}

export function emitToAdmins(event, payload) {
  if (!ioInstance) return;
  ioInstance.to('role:ADMIN').emit(event, payload);
}

export function getSocketStats() {
  if (!ioInstance) {
    return { initialized: false, connectedSockets: 0, roomCount: 0 };
  }
  return {
    initialized: true,
    connectedSockets: ioInstance.engine?.clientsCount ?? 0,
    roomCount: ioInstance.sockets?.adapter?.rooms?.size ?? 0,
  };
}

export async function closeSocketServer() {
  if (!ioInstance) return;
  const target = ioInstance;
  ioInstance = null;
  await new Promise((resolve) => target.close(resolve));
}
