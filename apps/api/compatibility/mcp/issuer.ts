/** Feasibility fixture: not a deployable issuer or account-linking endpoint. */
import { betterAuth, type BetterAuthPlugin } from 'better-auth';
import { createAuthEndpoint, APIError } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { jwt } from 'better-auth/plugins/jwt';
import { oauthProvider } from '@better-auth/oauth-provider';
import { mongodbAdapter } from '@better-auth/mongo-adapter';
import { MongoClient } from 'mongodb';
import { z } from 'zod';
import { FIXTURE_ISSUER } from './sdk';

export function createFixtureIssuer(verifyFirebaseSession: (sessionCookie: string) => Promise<string>) {
  const database: Record<string, Record<string, unknown>[]> = { user: [], session: [], account: [], verification: [], jwks: [] };
  const firebaseBridge = {
    id: 'fixture-firebase-identity-bridge',
    endpoints: {
      firebaseSession: createAuthEndpoint('/fixture-firebase-session', {
        method: 'POST', body: z.object({ sessionCookie: z.string().min(1).max(12000) }).strict(),
      }, async ctx => {
        let uid: string;
        try { uid = await verifyFirebaseSession(ctx.body.sessionCookie); } catch { throw new APIError('UNAUTHORIZED'); }
        if (!uid || uid.length > 128) throw new APIError('UNAUTHORIZED');
        // Bind to verified UID, never client-supplied UID or email. A unique Mongo
        // index and race handling must be proven before this can become a real bridge.
        let user = await ctx.context.adapter.findOne<{ id: string; firebaseUid: string }>({ model: 'user', where: [{ field: 'firebaseUid', value: uid }] });
        if (!user) {
          const created = await ctx.context.internalAdapter.createUser({
            name: 'Fixture account', email: `${Buffer.from(uid).toString('base64url')}@identity.invalid`,
            emailVerified: false, firebaseUid: uid,
          }, { method: 'custom' });
          user = { id: created.id, firebaseUid: uid };
        }
        const fullUser = await ctx.context.internalAdapter.findUserById(user.id);
        if (!fullUser) throw new APIError('UNAUTHORIZED');
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user: fullUser });
        return ctx.json({ ok: true });
      }),
    },
  } satisfies BetterAuthPlugin;
  const auth = betterAuth({
    baseURL: FIXTURE_ISSUER, basePath: '/api/auth',
    secret: 'synthetic-fixture-only-secret-never-use-in-production-123456789',
    database: memoryAdapter(database),
    telemetry: { enabled: false }, logger: { disabled: true },
    trustedOrigins: ['https://mcp.example.invalid'],
    disabledPaths: ['/token'],
    user: { additionalFields: { firebaseUid: { type: 'string', required: true, unique: true, input: false } } },
    session: { cookieCache: { enabled: false } },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      oauthProvider({
        loginPage: '/sign-in', consentPage: '/consent',
        scopes: ['feedback:read', 'offline_access'],
        allowDynamicClientRegistration: false,
        allowUnauthenticatedClientRegistration: false,
      }),
      firebaseBridge,
    ],
  });
  return { auth, database };
}

export function createMongoCompatibilityCandidate() {
  // Never connect. Intentionally probe the documented setting: driver 7.10.1
  // ignores timeoutMS. The readiness result blocks this candidate; see the guide.
  const client = new MongoClient('mongodb://127.0.0.1:1/mcp_fixture', {
    timeoutMS: 5_000, serverSelectionTimeoutMS: 3_000, connectTimeoutMS: 3_000,
    maxPoolSize: 2,
  });
  return {
    client, adapter: mongodbAdapter(client.db(), { client, transaction: true }),
    transactionDeadlineRecognized: client.options.timeoutMS === 5_000,
  };
}
