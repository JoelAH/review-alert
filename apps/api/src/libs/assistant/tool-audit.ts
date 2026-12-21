import mongoose from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
export async function auditFeedbackTool(executionId: string, actorUid: string, tenantId: unknown, name: string, ordinal: number) {
  if (!mongoose.connection.db) throw new Error('TOOL_AUDIT_UNAVAILABLE');
  await mongoose.connection.db.collection<any>('ai_tool_events').insertOne({ _id: randomUUID(), executionId,
    actorHash: createHash('sha256').update(actorUid).digest('hex'), tenantId, name, ordinal, at: new Date(),
    expiresAt: new Date(Date.now() + 90 * 86400000) });
}
