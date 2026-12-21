import type { mongo } from 'mongoose';
import { documentDemoBudget, DemoApproval } from '../document-demo-budget';
import { DOCUMENT_DEMO } from '../document-staging';

const time = new Date('2026-11-12T12:00:00Z');
const approval: DemoApproval = { runId: '12345678-1234-4234-8234-123456789012', tenantId: 'a'.repeat(24),
  appId: 'b'.repeat(24), actorHash: 'c'.repeat(64), expiresAt: new Date(time.getTime() + 600000) };
// Atomic in-memory test double. These tests do not prove live MongoDB behavior.
function ledger() {
  let row: any;
  const get = (path: string) => path.split('.').reduce((value, key) => value?.[key], row);
  const same = (a: any, b: any) => a instanceof Date && b instanceof Date ? +a === +b : a === b;
  const matches = (filter: any) => row && Object.entries(filter).every(([key, expected]: [string, any]) => {
    const actual = get(key);
    if (expected && !(expected instanceof Date) && typeof expected === 'object') return Object.entries(expected).every(([op, value]: [string, any]) => {
      if (op === '$exists') return (actual !== undefined) === value;
      if (op === '$eq') return same(actual, value);
      if (op === '$gt') return actual > value;
      if (op === '$lt') return actual < value;
      if (op === '$lte') return actual <= value;
      throw new Error(`Unsupported operator ${op}`);
    });
    return same(actual, expected);
  });
  const apply = (update: any) => {
    for (const [path, value] of Object.entries(update.$set || {})) {
      const keys = path.split('.'); const last = keys.pop()!;
      const parent = keys.reduce((object, key) => object[key] ||= {}, row); parent[last] = value;
    }
    for (const [key, value] of Object.entries(update.$inc || {})) row[key] += value;
  };
  const collection = {
    updateOne: jest.fn(async (filter, update, options?) => {
      if (!row && options?.upsert) { row = { ...update.$setOnInsert, attempts: {} }; return { matchedCount: 0 }; }
      if (!matches(filter)) return { matchedCount: 0 };
      apply(update); return { matchedCount: 1 };
    }),
    findOne: jest.fn(async filter => matches(filter) ? { _id: row._id } : null),
    findOneAndUpdate: jest.fn(async (filter, update) => { if (!matches(filter)) return null; apply(update); return { ...row }; }),
  };
  const db = { databaseName: 'appalert_test', collection: jest.fn(() => collection) } as unknown as mongo.Db;
  return { db, collection, row: () => row, budget: () => documentDemoBudget(db, approval, () => time) };
}

it('pins the test database and validates internal scope before any writes', () => {
  const state = ledger();
  expect(() => documentDemoBudget({ ...state.db, databaseName: 'appalert' } as mongo.Db, approval)).toThrow('DEMO_ISOLATED_DATABASE_REQUIRED');
  expect(() => documentDemoBudget(state.db, { ...approval, tenantId: '$bad' })).toThrow();
  expect(state.collection.updateOne).not.toHaveBeenCalled();
});
it('persists only metadata and reopening never resets counters', async () => {
  const state = ledger(); const budget = state.budget(); await budget.open();
  const provider = jest.fn(async () => [1, 2]);
  expect(await budget.execute('document', DOCUMENT_DEMO.text, provider)).toEqual([1, 2]);
  await state.budget().open();
  expect(state.row()).toMatchObject({ calls: 1, attempts: { document: { state: 'succeeded' } } });
  expect(JSON.stringify(state.row())).not.toContain('login');
  expect(JSON.stringify(state.row())).not.toContain('[1,2]');
});
it('admits exactly two ordered stages and consumes tokens before invoking providers', async () => {
  const state = ledger(); const budget = state.budget(); await budget.open();
  const provider = jest.fn(async () => { expect(state.row().calls).toBeGreaterThan(0); return 'ok'; });
  await expect(budget.execute('query', DOCUMENT_DEMO.query, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  await budget.execute('document', DOCUMENT_DEMO.text, provider);
  await budget.execute('query', DOCUMENT_DEMO.query, provider);
  await expect(budget.execute('query', DOCUMENT_DEMO.query, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  expect(provider).toHaveBeenCalledTimes(2); expect(state.row().calls).toBe(2);
  expect(state.row().tokens).toBeLessThanOrEqual(256);
});
it('admits only one concurrent caller for the same stage', async () => {
  const state = ledger(); await state.budget().open(); const provider = jest.fn(async () => 'ok');
  const results = await Promise.allSettled([state.budget().execute('document', DOCUMENT_DEMO.text, provider),
    state.budget().execute('document', DOCUMENT_DEMO.text, provider)]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(provider).toHaveBeenCalledTimes(1); expect(state.row().calls).toBe(1);
});
it('refuses changed scope, changed expiry and expired approval without renewing the run', async () => {
  const state = ledger(); await state.budget().open();
  for (const change of [{ appId: 'd'.repeat(24) }, { tenantId: 'e'.repeat(24) }, { actorHash: 'f'.repeat(64) },
    { expiresAt: new Date(+approval.expiresAt + 1000) }]) {
    await expect(documentDemoBudget(state.db, { ...approval, ...change }, () => time).open()).rejects.toThrow('DEMO_APPROVAL_MISMATCH');
  }
  const provider = jest.fn();
  await expect(documentDemoBudget(state.db, approval, () => approval.expiresAt).execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_APPROVAL_EXPIRED');
  expect(provider).not.toHaveBeenCalled();
});
it('rejects other input, unsupported stages, and uncreated runs before provider calls', async () => {
  const state = ledger(); const budget = state.budget(); const provider = jest.fn();
  await expect(budget.execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  await budget.open();
  await expect(budget.execute('document', 'different document', provider)).rejects.toThrow('DEMO_FIXED_INPUT_REQUIRED');
  await expect(budget.execute('judge' as any, DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_INVALID_STAGE');
  expect(provider).not.toHaveBeenCalled();
});
it('enforces both call and cumulative token ceilings atomically', async () => {
  for (const counters of [{ calls: 2 }, { tokens: 250 }]) {
    const state = ledger(); const budget = state.budget(); await budget.open(); Object.assign(state.row(), counters);
    const provider = jest.fn(); await expect(budget.execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
    expect(provider).not.toHaveBeenCalled();
  }
});
it('blocks both stages after a provider error, with no refund or raw error leakage', async () => {
  const state = ledger(); const budget = state.budget(); await budget.open();
  const provider = jest.fn(async () => { throw new Error('secret-provider-error'); });
  await expect(budget.execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_PROVIDER_UNCERTAIN_NO_RETRY');
  await state.budget().open();
  await expect(state.budget().execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  await expect(state.budget().execute('query', DOCUMENT_DEMO.query, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  expect(provider).toHaveBeenCalledTimes(1); expect(state.row()).toMatchObject({ calls: 1, blocked: true });
  expect(state.row().tokens).toBeGreaterThan(0); expect(JSON.stringify(state.row())).not.toContain('secret');
});
it('does not invoke the provider after an uncertain admission, even if MongoDB stored it', async () => {
  const state = ledger(); const budget = state.budget(); await budget.open();
  const original = state.collection.findOneAndUpdate.getMockImplementation()!;
  state.collection.findOneAndUpdate.mockImplementationOnce(async (...args) => { await original(...args); throw new Error('lost response'); });
  const provider = jest.fn();
  await expect(budget.execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_ADMISSION_UNCERTAIN');
  await expect(state.budget().execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  expect(provider).not.toHaveBeenCalled(); expect(state.row().calls).toBe(1);
});
it('does not replay a provider call or enable the next stage after failed completion persistence', async () => {
  const state = ledger(); const budget = state.budget(); await budget.open();
  state.collection.updateOne.mockRejectedValueOnce(new Error('DB unavailable'));
  const provider = jest.fn(async () => 'ok');
  await expect(budget.execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_COMPLETION_UNCERTAIN_NO_RETRY');
  await state.budget().open();
  await expect(state.budget().execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  await expect(state.budget().execute('query', DOCUMENT_DEMO.query, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  expect(provider).toHaveBeenCalledTimes(1);
});
it('allows a query after trusted cached-document completion without charging a document call', async () => {
  const state = ledger(); const budget = state.budget(); await budget.open();
  await budget.confirmDocumentReady(); await budget.confirmDocumentReady();
  const provider = jest.fn(async () => 'ok');
  await budget.execute('query', DOCUMENT_DEMO.query, provider);
  expect(state.row().calls).toBe(1); expect(state.row().attempts.document.tokenBound).toBe(0);
  await expect(budget.execute('document', DOCUMENT_DEMO.text, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  expect(provider).toHaveBeenCalledTimes(1);
});
it('cached completion cannot overwrite a crashed calling stage or unblock a failed run', async () => {
  const state = ledger(); const budget = state.budget(); await budget.open();
  state.row().attempts.document = { state: 'calling' };
  await budget.confirmDocumentReady();
  expect(state.row().attempts.document.state).toBe('calling');
  const provider = jest.fn();
  await expect(budget.execute('query', DOCUMENT_DEMO.query, provider)).rejects.toThrow('DEMO_ATTEMPT_DENIED');
  delete state.row().attempts.document; state.row().blocked = true;
  await budget.confirmDocumentReady(); expect(state.row().attempts.document).toBeUndefined();
  expect(provider).not.toHaveBeenCalled();
});
it('binds the document ID immutably when the runtime supplies it', async () => {
  const state = ledger(), doc = '11111111-1111-4111-8111-111111111111';
  await documentDemoBudget(state.db, { ...approval, documentId: doc }, () => time).open();
  await expect(documentDemoBudget(state.db, { ...approval, documentId: '22222222-2222-4222-8222-222222222222' }, () => time).open()).rejects.toThrow('DEMO_APPROVAL_MISMATCH');
});
