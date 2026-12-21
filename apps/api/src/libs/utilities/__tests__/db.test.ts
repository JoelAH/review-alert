jest.mock('mongoose', () => ({ __esModule: true, default: {
  connect: jest.fn(), connection: { readyState: 0 },
} }));

describe('Lambda database connection lifecycle', () => {
  let mongoose: any;
  let connectDB: any;

  beforeEach(() => {
    jest.resetModules();
    mongoose = require('mongoose').default;
    connectDB = require('../db').connectDB;
  });

  it('waits for the same in-flight connection for concurrent callers', async () => {
    let resolve: (value: any) => void;
    mongoose.connect.mockImplementation(() => {
      mongoose.connection.readyState = 2;
      return new Promise(done => { resolve = done; });
    });
    let completed = 0;
    const first = connectDB().then(() => completed++);
    const second = connectDB().then(() => completed++);
    await Promise.resolve();
    expect(completed).toBe(0);
    expect(mongoose.connect).toHaveBeenCalledTimes(1);
    mongoose.connection.readyState = 1;
    resolve!(mongoose);
    await Promise.all([first, second]);
    expect(completed).toBe(2);
    await connectDB();
    expect(mongoose.connect).toHaveBeenCalledTimes(1);
  });

  it('retries after a failed connection instead of caching a rejected promise', async () => {
    mongoose.connect.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(mongoose);
    await expect(connectDB()).rejects.toThrow('unavailable');
    await expect(connectDB()).resolves.toBe(mongoose);
    expect(mongoose.connect).toHaveBeenCalledTimes(2);
  });

  it('reconnects after an established connection is disconnected', async () => {
    mongoose.connect.mockImplementation(async () => { mongoose.connection.readyState = 1; return mongoose; });
    await connectDB();
    mongoose.connection.readyState = 0;
    await connectDB();
    expect(mongoose.connect).toHaveBeenCalledTimes(2);
  });

  it('rejects missing configuration before attempting a connection', async () => {
    await expect(connectDB('')).rejects.toThrow('DB_URI');
    expect(mongoose.connect).not.toHaveBeenCalled();
  });
});

export {};
