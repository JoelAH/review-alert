import "server-only";
import SubscriptionModel, {
  type SubscriptionDocument,
} from "@/lib/models/server/subscription";

export const getSubscriptionByUid = async (uid: string) => {
  return await SubscriptionModel.findOne({ uid });
};

export const upsertSubscription = async (
  uid: string,
  data: Partial<SubscriptionDocument>
) => {
  return await SubscriptionModel.findOneAndUpdate(
    { uid },
    { $set: { ...data, updatedAt: new Date() } },
    { upsert: true, new: true }
  );
};
