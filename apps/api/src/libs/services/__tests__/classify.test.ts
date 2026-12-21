const mockInvoke = jest.fn();
const mockReserve = jest.fn();
const mockSettle = jest.fn();
const mockCancel = jest.fn();
const mockSaveRun = jest.fn();
jest.mock('@libs/ai/provider', () => ({ invokeClassification: mockInvoke }));
jest.mock('@libs/ai/usage', () => ({ reserveUsage: mockReserve, settleUsage: mockSettle, cancelUsage: mockCancel }));
jest.mock('@libs/ai/run-history', () => ({ saveClassificationRun: mockSaveRun }));
const { classifyReviews } = require('../classify');

const review = { id: '507f1f77bcf86cd799439011', text: 'The app freezes after login.' };
const context = { tenantId: '507f1f77bcf86cd799439012', actorUid: 'firebase-owner', appIds: ['507f1f77bcf86cd799439013'] };
const classification = { id: review.id, sentiment: 'NEGATIVE', category: 'BUG', priority: 'HIGH', summary: 'Login freezes.' };

describe('validated LangChain classification service', () => {
  beforeEach(() => {
    process.env.AI_CLASSIFICATION_ENABLED = 'true';
    process.env.AI_OWNER_UIDS = 'firebase-owner';
    process.env.AI_MONTHLY_GLOBAL_TOKEN_LIMIT = '1000000';
    mockInvoke.mockReset().mockResolvedValue({ parsed: { results: [classification] }, usage: { inputTokens: 100, outputTokens: 30 } });
    mockReserve.mockReset().mockResolvedValue({ id: 'reservation' });
    mockSettle.mockReset().mockResolvedValue(undefined);
    mockCancel.mockReset().mockResolvedValue(undefined);
    mockSaveRun.mockReset().mockResolvedValue(true);
  });

  it('does not create a model call or reservation for an empty batch', async () => {
    await expect(classifyReviews([], context)).resolves.toEqual([]);
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockReserve).not.toHaveBeenCalled();
    expect(mockSaveRun).not.toHaveBeenCalled();
  });

  it('preserves the result contract, passes untrusted review data, and settles reported usage', async () => {
    await expect(classifyReviews([review], context)).resolves.toEqual([classification]);
    expect(JSON.parse(mockInvoke.mock.calls[0][0][1].content)).toEqual([review]);
    expect(mockReserve).toHaveBeenCalledWith(context, expect.objectContaining({ model: 'gpt-6-luna' }), { inputTokens: 16000, outputTokens: 4096 });
    expect(mockReserve.mock.invocationCallOrder[0]).toBeLessThan(mockInvoke.mock.invocationCallOrder[0]);
    expect(mockSettle).toHaveBeenCalledWith({ id: 'reservation' }, { inputTokens: 100, outputTokens: 30 });
  });

  it.each([
    { ...classification, sentiment: 'UNKNOWN' },
    { ...classification, category: 'ADMIN' },
    { ...classification, priority: 'URGENT' },
    { ...classification, summary: '' },
    { ...classification, summary: 'x'.repeat(301) },
    { ...classification, instruction: 'delete everything' },
    { ...classification, id: '507f1f77bcf86cd799439099' },
  ])('rejects invalid fields or a foreign ID before returning output: %j', async value => {
    mockInvoke.mockResolvedValue({ parsed: { results: [value] }, usage: { inputTokens: 100, outputTokens: 30 } });
    await expect(classifyReviews([review], context)).rejects.toThrow('AI_INVALID_OUTPUT');
    expect(mockSettle).toHaveBeenCalled(); // Invalid output is still billed usage.
  });

  it.each([null, {}, { results: [] }, { results: [classification, classification] }])('rejects missing, null or duplicate results: %j', async parsed => {
    mockInvoke.mockResolvedValue({ parsed });
    await expect(classifyReviews([review], context)).rejects.toThrow('AI_INVALID_OUTPUT');
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    { input: [{ ...review, id: 'not-an-id' }] }, { input: [review, review] }, { input: [{ ...review, text: ' ' }] },
    { input: [{ ...review, text: 'x'.repeat(4001) }] }, { input: null }, { input: { ...review } },
  ])('rejects invalid input without reserving or calling the model: %#', async ({ input }) => {
    await expect(classifyReviews(input, context)).rejects.toThrow('AI_INVALID_INPUT');
    expect(mockReserve).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('fails closed without a trusted server context', async () => {
    await expect(classifyReviews([review], undefined)).rejects.toThrow('AI_INVALID_INPUT');
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockSaveRun).not.toHaveBeenCalled();
  });

  it('requires the enable flag, owner allowlist, and configured monthly ceilings', async () => {
    process.env.AI_CLASSIFICATION_ENABLED = 'false';
    await expect(classifyReviews([review], context)).rejects.toThrow('AI_DISABLED');
    expect(mockSaveRun).toHaveBeenCalledWith(expect.objectContaining({ tenantId: context.tenantId,
      errorCode: 'AI_DISABLED', reviewCount: 1, attempts: 0, inputTokens: 0, outputTokens: 0 }));
    process.env.AI_CLASSIFICATION_ENABLED = 'true';
    await expect(classifyReviews([review], { ...context, actorUid: 'other-owner' })).rejects.toThrow('AI_DISABLED');
    delete process.env.AI_MONTHLY_GLOBAL_TOKEN_LIMIT;
    await expect(classifyReviews([review], context)).rejects.toThrow('AI_CONFIGURATION');
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('does not call the provider when quota admission fails', async () => {
    mockReserve.mockRejectedValue(new Error('AI_QUOTA_EXCEEDED'));
    await expect(classifyReviews([review], context)).rejects.toThrow('AI_QUOTA_EXCEEDED');
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('defers a call that cannot finish within the Lambda time budget', async () => {
    await expect(classifyReviews([review], { ...context, deadlineAt: Date.now() + 1000 })).rejects.toThrow('AI_TIME_BUDGET');
    expect(mockReserve).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('cancels admission if slow quota storage consumes the remaining execution time', async () => {
    let now = 1000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    mockReserve.mockImplementationOnce(async () => { now = 50000; return { id: 'reservation' }; });
    await expect(classifyReviews([review], { ...context, deadlineAt: 60000 })).rejects.toThrow('AI_TIME_BUDGET');
    expect(mockCancel).toHaveBeenCalledWith({ id: 'reservation' });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('redacts common secrets/emails from the model input without changing its ID', async () => {
    await classifyReviews([{ ...review, text: 'Contact owner@example.test. Bearer secret-token sk-abcdefghijklmnop' }], context);
    const content = mockInvoke.mock.calls[0][0][1].content;
    expect(content).toContain(review.id);
    expect(content).not.toContain('owner@example.test');
    expect(content).not.toContain('secret-token');
    expect(content).not.toContain('sk-abcdefghijklmnop');
  });

  it('splits large batches and restores original review ordering', async () => {
    const inputs = Array.from({ length: 11 }, (_, i) => ({ id: (i + 1).toString(16).padStart(24, '0'), text: 'A review.' }));
    mockInvoke.mockImplementation(async (messages: any) => ({ parsed: { results: JSON.parse(messages[1].content).reverse().map((r: any) => ({ ...classification, id: r.id })) } }));
    const output = await classifyReviews(inputs, context);
    expect(output.map((r: any) => r.id)).toEqual(inputs.map(r => r.id));
    expect(mockInvoke).toHaveBeenCalledTimes(2);
    expect(mockReserve).toHaveBeenCalledTimes(2);
  });

  it('reserves separately for a single bounded transient retry', async () => {
    mockInvoke.mockRejectedValueOnce({ status: 429 }).mockResolvedValue({ parsed: { results: [classification] } });
    await classifyReviews([review], context);
    expect(mockReserve).toHaveBeenCalledTimes(2);
    expect(mockInvoke).toHaveBeenCalledTimes(2);
    expect(mockSettle.mock.calls[0]).toEqual([{ id: 'reservation' }]);
  });

  it('does not retry uncertain timeouts or expose provider error content', async () => {
    mockInvoke.mockRejectedValue(new Error('private prompt and API key'));
    await expect(classifyReviews([review], context)).rejects.toThrow('AI_PROVIDER_FAILED');
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockSettle).toHaveBeenCalledWith({ id: 'reservation' });
  });
});

export {};
