import { UserModel } from '../user';
// Exercise real Mongoose save middleware, with only the network write mocked.
it('preserves timestamp save hooks on the patched Mongoose runtime', async () => {
 const doc = new UserModel({ uid: 'synthetic-hook-user', email: 'hook@example.invalid', updatedAt: new Date(0), apps: [] });
 const insert = jest.spyOn(UserModel.collection, 'insertOne').mockResolvedValue({ acknowledged: true, insertedId: doc._id } as any);
 try { await doc.save(); expect(insert).toHaveBeenCalledTimes(1); expect(doc.updatedAt.getTime()).toBeGreaterThan(0); }
 finally { insert.mockRestore(); }
});
