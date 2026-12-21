const { invokeClassification } = require('../provider');
const { classificationConfig } = require('../config');
const item = { id: '507f1f77bcf86cd799439011', sentiment: 'NEGATIVE', category: 'BUG', priority: 'HIGH', summary: 'Login freezes.' };

it('exercises real LangChain/OpenAI SDK serialization and parsing using a fake HTTP response', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({
    id: 'resp_test', object: 'response', created_at: 1, model: 'gpt-6-luna', status: 'completed',
    output: [{ type: 'message', id: 'msg_test', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify({ results: [item] }), annotations: [] }] }],
    usage: { input_tokens: 120, output_tokens: 40, total_tokens: 160, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } },
  }), { status: 200, headers: { 'content-type': 'application/json' } }));
  const config = classificationConfig('firebase-owner');
  const result = await invokeClassification([{ role: 'user', content: 'Synthetic review' }], config);
  expect(result.parsed).toEqual({ results: [item] });
  expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 40 });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(String(url)).toBe('https://api.openai.com/v1/responses');
  const body = JSON.parse(init.body);
  expect(body).toEqual(expect.objectContaining({ model: 'gpt-6-luna', max_output_tokens: 4096, store: false, reasoning: { effort: 'none' } }));
  expect(body.text.format).toEqual(expect.objectContaining({ type: 'json_schema', strict: true }));
  expect(body.tools || []).toEqual([]);
});

it('does not hide additional SDK retries behind one budgeted provider attempt', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(new Response('{"error":{"message":"rate limit","type":"rate_limit_error"}}', {
    status: 429, headers: { 'content-type': 'application/json' },
  }));
  await expect(invokeClassification([{ role: 'user', content: 'Synthetic review' }], classificationConfig('firebase-owner'))).rejects.toMatchObject({ status: 429 });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

export {};
