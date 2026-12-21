import { render, screen } from '@testing-library/react';
import AuditLog from '../page';
import mongoose from 'mongoose';

jest.mock('@/lib/services/middleware', () => ({ checkAuth: async () => ({ uid: 'owner' }) }));
jest.mock('@/lib/db/db', () => async () => undefined);
jest.mock('@/lib/db/user', () => ({ getUser: async () => ({
  _id: 'tenant', apps: [{ _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', appName: 'Sample', store: 'GooglePlay' }]
}) }));
jest.mock('next/navigation', () => ({ notFound: () => { throw Error('404'); } }));
jest.mock('mongoose', () => ({
  Types: { ObjectId: class { constructor(public id: string) {} } },
  connection: { collection: jest.fn() },
}));

it('rejects another app before reading the audit collection', async () => {
  await expect(AuditLog({ searchParams: Promise.resolve({ app: 'bbbbbbbbbbbbbbbbbbbbbbbb' }) })).rejects.toThrow('404');
  expect(mongoose.connection.collection).not.toHaveBeenCalled();
});

it('limits review lookups to owned apps and renders only safe fields', async () => {
  const find = jest.fn().mockReturnValue({ sort: () => ({ limit: () => ({ toArray: async () => [
    { _id: '1', createdAt: new Date(), appId: 'aaaaaaaaaaaaaaaaaaaaaaaa', event: 'NOTIFICATION_ACCEPTED',
      meta: { httpStatus: 202, private: 'secret' }, message: 'secret' }
  ] }) }) });
  (mongoose.connection.collection as jest.Mock).mockReturnValue({ find });
  const review = 'cccccccccccccccccccccccc';
  render(await AuditLog({ searchParams: Promise.resolve({ review, kind: 'email' }) }));
  expect(find.mock.calls[0][0]).toMatchObject({ user: 'tenant', appId: { $in: [{ id: 'aaaaaaaaaaaaaaaaaaaaaaaa' }] },
    reviewId: { id: review } });
  expect(screen.getByText('Email accepted by service')).toBeTruthy();
  expect(screen.queryByText(/secret/)).toBeNull();
});
