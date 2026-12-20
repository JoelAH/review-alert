import mongoose from 'mongoose';
export async function revokeDocumentAssistantRuns(tenantId: unknown, documentId: string) {
  await mongoose.connection.db?.collection('assistant_runs').updateMany({ tenantId, $or: [
    { 'result.evidence.reference.documentId': documentId }, { evidenceDocumentIds: documentId },
  ] },
    { $set: { status: 'revoked' }, $unset: { result: '', 'request.question': '' } }, { maxTimeMS: 1000 });
}
