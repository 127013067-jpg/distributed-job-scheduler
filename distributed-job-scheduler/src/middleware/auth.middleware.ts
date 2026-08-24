import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { sendError } from '../utils/response.js';
import { AuthUserPayload } from '../types/index.js';

interface JwtDecodedToken {
  userId: string;
  email: string;
  iat?: number;
  exp?: number;
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return sendError(res, 'Authentication token missing or malformed', 401, 'UNAUTHORIZED');
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as JwtDecodedToken;

    if (!decoded || !decoded.userId) {
      return sendError(res, 'Invalid token payload', 401, 'UNAUTHORIZED');
    }

    // Fetch user and active memberships from DB to ensure validity and fresh permissions
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      include: {
        memberships: {
          select: {
            organizationId: true,
            role: true,
          },
        },
      },
    });

    if (!user) {
      return sendError(res, 'User associated with token no longer exists', 401, 'USER_NOT_FOUND');
    }

    const authPayload: AuthUserPayload = {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      memberships: user.memberships.map((m) => ({
        organizationId: m.organizationId,
        role: m.role,
      })),
    };

    req.user = authPayload;
    next();
  } catch (err: any) {
    if (err.name === 'TokenExpiredError') {
      return sendError(res, 'Authentication token has expired', 401, 'TOKEN_EXPIRED');
    }
    if (err.name === 'JsonWebTokenError') {
      return sendError(res, 'Invalid authentication token', 401, 'INVALID_TOKEN');
    }
    return sendError(res, 'Authentication failed', 401, 'UNAUTHORIZED');
  }
}
