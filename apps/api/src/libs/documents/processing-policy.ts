// Generation checks prevent an old queue snapshot from claiming work after an
// owner recovery request. Legacy documents have no generation field yet.
export const processingVersionFilter = (doc: { processingVersion?: number | null }) => ({
  processingVersion: doc.processingVersion == null ? { $exists: false } : doc.processingVersion,
});

// Publication is separate from current background progress. Legacy completed
// rows stay readable; explicitly published rows survive a same-source reindex.
export const publishedEmbeddingFilter = (profileId: string) => ({ $or: [
  { activeEmbeddingProfileId: profileId },
  { activeEmbeddingProfileId: { $exists: false }, embeddingStatus: 'embedded' as const, embeddingProfileId: profileId },
] });
export function hasPublishedEmbedding(doc: any, profileId: string) {
  return doc.activeEmbeddingProfileId === profileId || (doc.activeEmbeddingProfileId == null &&
    doc.embeddingStatus === 'embedded' && doc.embeddingProfileId === profileId);
}
