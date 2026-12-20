import 'server-only';
import { createHash } from 'crypto';
import { Types } from 'mongoose';
import SubscriptionModel, { SubscriptionDocument } from '@/lib/models/server/subscription';
import { eventDecision, SubscriptionEvent } from './subscription-event';

// _id has an unconditional MongoDB unique index. A deterministic ID prevents
// concurrent first deliveries from creating duplicate subscription rows per UID.
export async function applySubscriptionEvent(event: SubscriptionEvent): Promise<'applied' | 'ignored' | 'conflict'> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await SubscriptionModel.findOne({ uid: event.uid }).lean() as SubscriptionDocument | null;
    const decision = eventDecision(current, event);
    if (decision !== 'apply') return decision === 'ignore' ? 'ignored' : 'conflict';
    if (!current) {
      try {
        const _id = new Types.ObjectId(createHash('sha256').update(`billing:${event.uid}`).digest('hex').slice(0, 24));
        await SubscriptionModel.create({ _id, uid: event.uid, ...event.patch });
        return 'applied';
      } catch (error) {
        if ((error as { code?: number }).code === 11000) continue;
        throw error;
      }
    }
    const filter = { _id: current._id, uid: event.uid,
      lemonSqueezySubscriptionId: current.lemonSqueezySubscriptionId ?? { $exists: false },
      providerUpdatedAt: current.providerUpdatedAt ?? { $exists: false },
      providerStateRank: current.providerStateRank ?? { $exists: false },
      status: current.status ?? { $exists: false },
    };
    const { renewsAt, expiresAt, cancelledAt, ...fields } = event.patch;
    const optional = { renewsAt, expiresAt, cancelledAt };
    const set: Record<string, unknown> = { ...fields, updatedAt: new Date() }, unset: Record<string, 1> = {};
    for (const [key, value] of Object.entries(optional)) { if (value === undefined) unset[key] = 1; else set[key] = value; }
    const updated = await SubscriptionModel.findOneAndUpdate(filter, { $set: set, $unset: unset }, { new: true, runValidators: true });
    if (updated) return 'applied';
    // Another delivery won the compare-and-set. Re-read its watermark before retrying.
  }
  throw new Error('BILLING_UPDATE_RETRY');
}
