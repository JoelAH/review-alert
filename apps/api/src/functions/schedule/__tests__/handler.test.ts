jest.mock('@libs/utilities/db', () => ({ connectDB: jest.fn() }));
jest.mock('../process', () => ({ processApps: jest.fn() }));
jest.mock('@libs/ai/usage', () => ({ pruneUsage: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@libs/ai/run-history', () => ({ pruneAIRuns: jest.fn().mockResolvedValue(undefined) }));
const { pruneAIRuns } = require('@libs/ai/run-history');
const { connectDB } = require('@libs/utilities/db');
const { processApps } = require('../process');
const { main } = require('../handler');

describe('scheduled Lambda invocation', () => {
  beforeEach(() => {
    connectDB.mockReset().mockResolvedValue({});
    processApps.mockReset().mockResolvedValue(undefined);
    pruneAIRuns.mockReset().mockResolvedValue(undefined);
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
});

export {};
