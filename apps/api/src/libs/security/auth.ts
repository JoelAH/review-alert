import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export class RequestError extends Error {
  constructor(message: string, public readonly statusCode: number) { super(message); }
}

export async function authenticateSession(headers: Record<string, string | undefined> = {}) {
  const authorization = Object.entries(headers).find(([key]) => key.toLowerCase() === 'authorization')?.[1];
  if (!authorization?.startsWith('Bearer ') || authorization.length > 12000) throw new RequestError('Unauthorized', 401);
  let app;
  try {
    app = getApps().find(candidate => candidate.name === 'appreviewquest-api') || initializeApp({
      credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY || '')),
    }, 'appreviewquest-api');
  } catch {
    throw new RequestError('Authentication unavailable', 503);
  }
  try {
    const claims = await getAuth(app).verifySessionCookie(authorization.slice(7), true);
    return claims.uid;
  } catch {
    throw new RequestError('Unauthorized', 401);
  }
}
