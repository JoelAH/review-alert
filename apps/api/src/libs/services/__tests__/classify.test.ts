const mockCreate = jest.fn();
jest.mock('openai', () => ({ __esModule: true, default: jest.fn(() => ({
  chat: { completions: { create: mockCreate } },
})) }));

const { classifyReviews } = require('../classify');

const review = { id: '507f1f77bcf86cd799439011', text: 'The app freezes after login.' };
const classification = {
  id: review.id, sentiment: 'NEGATIVE', category: 'BUG', priority: 'HIGH',
  summary: 'The app freezes after login.',
};

describe('existing review classifier contract', () => {
  beforeEach(() => mockCreate.mockReset());

  it('does not call the provider for an empty batch', async () => {
    await expect(classifyReviews([])).resolves.toEqual([]);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('sends review identities/text and maps the JSON results without losing the summary', async () => {
    mockCreate.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ results: [classification] }) } }] });
    await expect(classifyReviews([review])).resolves.toEqual([classification]);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    const request = mockCreate.mock.calls[0][0];
    expect(request.response_format).toEqual({ type: 'json_object' });
    expect(request.messages[0]).toEqual(expect.objectContaining({ role: 'system' }));
    expect(JSON.parse(request.messages[1].content)).toEqual([review]);
    // This characterizes the existing configuration, not live model availability.
    expect(request.model).toBe('o4-mini-2025-04-16');
  });

  it.each(['POSITIVE', 'NEUTRAL', 'NEGATIVE'])('preserves the %s sentiment', async sentiment => {
    mockCreate.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ results: [{ ...classification, sentiment }] }) } }] });
    expect((await classifyReviews([review]))[0].sentiment).toBe(sentiment);
  });

  it.each(['BUG', 'FEATURE_REQUEST', 'UI', 'PERFORMANCE', 'PRICING', 'ONBOARDING', 'OTHER'])('preserves the %s category', async category => {
    mockCreate.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ results: [{ ...classification, category }] }) } }] });
    expect((await classifyReviews([review]))[0].category).toBe(category);
  });

  it.each([undefined, ''])('rejects empty provider content (%s)', async content => {
    mockCreate.mockResolvedValue({ choices: [{ message: { content } }] });
    await expect(classifyReviews([review])).rejects.toThrow('empty response');
  });

  it('rejects malformed JSON', async () => {
    mockCreate.mockResolvedValue({ choices: [{ message: { content: '{bad json' } }] });
    await expect(classifyReviews([review])).rejects.toThrow(SyntaxError);
  });

  it('rejects a response without a results array', async () => {
    mockCreate.mockResolvedValue({ choices: [{ message: { content: '{"results":{}}' } }] });
    await expect(classifyReviews([review])).rejects.toThrow('missing results array');
  });

  it('propagates provider failure so the caller can preserve the collected reviews', async () => {
    mockCreate.mockRejectedValue(new Error('provider unavailable'));
    await expect(classifyReviews([review])).rejects.toThrow('provider unavailable');
  });

  // Known safety gaps become required assertions when Feature 03 adds validation.
  it.todo('rejects unknown enum values and malformed result fields');
  it.todo('rejects foreign, repeated, and missing review IDs before persistence');
});

export {};
