jest.mock('@libs/utilities/db', () => ({ connectDB: jest.fn() }));
jest.mock('../process', () => ({ processApps: jest.fn() }));
jest.mock('@libs/ai/usage', () => ({ pruneUsage: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@libs/ai/run-history', () => ({ pruneAIRuns: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@libs/documents/cleanup', () => ({ cleanupDocumentUploads: jest.fn().mockResolvedValue({ cleaned: 0 }) }));
jest.mock('@libs/documents/ingestion', () => ({ processDocumentExtractions: jest.fn().mockResolvedValue({ chunked: 0 }) }));
jest.mock('@libs/documents/embeddings', () => ({ processDocumentEmbeddings: jest.fn().mockResolvedValue(undefined) }));
const { processDocumentEmbeddings } = require('@libs/documents/embeddings');
const { processDocumentExtractions } = require('@libs/documents/ingestion');
const { cleanupDocumentUploads } = require('@libs/documents/cleanup');
const { pruneAIRuns } = require('@libs/ai/run-history');
const { connectDB } = require('@libs/utilities/db');
const { processApps } = require('../process');
const { main } = require('../handler');

describe('scheduled Lambda invocation', () => {
  beforeEach(() => {
    connectDB.mockReset().mockResolvedValue({});
    processApps.mockReset().mockResolvedValue(undefined);
    pruneAIRuns.mockReset().mockResolvedValue(undefined);
    cleanupDocumentUploads.mockReset().mockResolvedValue({ cleaned: 0 });
    processDocumentExtractions.mockReset().mockResolvedValue({ chunked: 0 });
    processDocumentEmbeddings.mockReset().mockResolvedValue(undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('uses the second argument as context and waits for the DB before processing', async () => {
    const context = { callbackWaitsForEmptyEventLoop: true };
    const event = Object.freeze({ source: 'aws.events' });
    await main(event, context);
    expect(context.callbackWaitsForEmptyEventLoop).toBe(false);
    expect(connectDB).toHaveBeenCalledWith();
    expect(processApps).toHaveBeenCalledTimes(1);
    expect(pruneAIRuns).toHaveBeenCalledTimes(1);
    expect(cleanupDocumentUploads).toHaveBeenCalledWith(expect.any(Number));
    expect(connectDB.mock.invocationCallOrder[0]).toBeLessThan(processApps.mock.invocationCallOrder[0]);
  });

  it('propagates DB errors to AWS without starting processing or logging secrets', async () => {
    const error = new Error('mongodb://secret-host/credentials');
    connectDB.mockRejectedValue(error);
    await expect(main({}, {})).rejects.toBe(error);
    expect(processApps).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('Scheduled review processing failed');
  });

  it('propagates processing failures for AWS failure reporting/retries', async () => {
    processApps.mockRejectedValue(new Error('collector unavailable'));
    await expect(main({}, {})).rejects.toThrow('collector unavailable');
  });

  it('does not block collection if optional expired-usage cleanup fails', async () => {
    const { pruneUsage } = require('@libs/ai/usage');
    pruneUsage.mockRejectedValueOnce(new Error('cleanup unavailable'));
    await expect(main({}, {})).resolves.toBeUndefined();
    expect(processApps).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith('Usage cleanup failed');
  });

  it('does not block collection if expired run history cannot be cleaned up', async () => {
    pruneAIRuns.mockRejectedValueOnce(new Error('mongodb://private-host'));
    await expect(main({}, {})).resolves.toBeUndefined();
    expect(processApps).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith('AI run history cleanup failed');
  });
  it('does not block review collection on a document cleanup failure or leak storage errors', async () => {
    cleanupDocumentUploads.mockRejectedValueOnce(new Error('private S3 credentials'));
    await expect(main({}, {})).resolves.toBeUndefined();
    expect(processApps).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('Document cleanup failed');
    expect(JSON.stringify((console.error as jest.Mock).mock.calls)).not.toContain('credentials');
  });
  it('preserves review processing if document extraction fails', async () => {
    processDocumentExtractions.mockRejectedValueOnce(new Error('private parser details'));
    await main({}, {});
    expect(processApps).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('Document extraction failed');
  });
  it('skips optional extraction when invocation time is nearly exhausted', async () => {
    await main({}, { getRemainingTimeInMillis: () => 50000 });
    expect(processDocumentExtractions).not.toHaveBeenCalled();
    expect(processApps).toHaveBeenCalled();
    expect(processDocumentEmbeddings).not.toHaveBeenCalled();
  });
  it('keeps review collection running if document embedding fails', async () => {
    processDocumentEmbeddings.mockRejectedValueOnce(new Error('private provider data'));
    await main({}, {});
    expect(processApps).toHaveBeenCalled(); expect(console.error).toHaveBeenCalledWith('Document embedding batch failed');
  });
});

export {};
