import { Types } from 'mongoose';
import { UserModel } from '../models/user';
import { RequestError } from '../security/auth';

export async function authorizeAssistant(actorUid: string, appIds: string[]) {
  if (process.env.AI_ASSISTANT_ENABLED !== 'true' || !actorUid ||
      !(process.env.AI_OWNER_UIDS || '').split(',').map(value => value.trim()).includes(actorUid)) throw new RequestError('Assistant is disabled', 503);
  if (!appIds.length || appIds.length > 5 || appIds.some(id => !/^[a-f0-9]{24}$/.test(id))) throw new RequestError('Invalid application scope', 400);
  const user = await UserModel.findOne({ uid: actorUid }).select({ _id: 1, 'apps._id': 1 }).maxTimeMS(1000).lean();
  if (!user || appIds.some(id => !user.apps?.some(app => String(app._id) === id))) throw new RequestError('App access denied', 403);
  return new Types.ObjectId(String(user._id));
}
