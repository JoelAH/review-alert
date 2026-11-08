/** @jest-environment node */
jest.mock('mongoose', () => ({ __esModule: true, default: { connect: jest.fn(), connection: { readyState: 0 } } }));
import mongoose from 'mongoose';
import dbConnect from '../db';

describe('web database connection lifecycle', () => {
  it('waits for concurrent callers, clears failed connections, and reuses a successful connection', async () => {
    const connect = mongoose.connect as jest.Mock;
    let reject: (error: Error) => void;
    connect.mockImplementationOnce(() => new Promise((_done, fail) => { reject = fail; }));
    let finished = false;
    const first = dbConnect();
    const second = dbConnect().then(value => { finished = true; return value; });
    const failures = Promise.allSettled([first, second]);
    await Promise.resolve();
    expect(finished).toBe(false);
    expect(connect).toHaveBeenCalledTimes(1);
    reject!(new Error('temporary failure'));
    const results = await failures;
    expect(results.map(result => result.status)).toEqual(['rejected', 'rejected']);
    connect.mockImplementation(async () => {
      Object.assign(mongoose.connection, { readyState: 1 });
      return mongoose;
    });
    await dbConnect();
    await dbConnect();
    expect(connect).toHaveBeenCalledTimes(2);
    Object.assign(mongoose.connection, { readyState: 0 });
    await dbConnect();
    expect(connect).toHaveBeenCalledTimes(3);
  });
});
