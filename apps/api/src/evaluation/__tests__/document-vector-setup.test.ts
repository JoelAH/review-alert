import mongoose from 'mongoose';
import { main } from '../document-vector-setup-cli';
let original: NodeJS.ProcessEnv;
beforeEach(() => {
  original = { ...process.env }; delete process.env.AI_SEARCH_DIAGNOSTIC_ENABLED;
  jest.spyOn(mongoose, 'createConnection'); jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { process.env = original; });
it('prints only the index definition offline, without connecting to MongoDB', async () => {
  const result = await main(['--definition']); expect(result).toHaveProperty('fields');
  expect(mongoose.createConnection).not.toHaveBeenCalled(); expect(global.fetch).not.toHaveBeenCalled();
});
it('requires explicit diagnostic enablement and database for read-only inspection', async () => {
  await expect(main(['--check'])).rejects.toThrow('DIAGNOSTIC_DISABLED');
  await expect(main(['--create'])).rejects.toThrow('INVALID_ARGUMENTS');
  expect(mongoose.createConnection).not.toHaveBeenCalled();
});
