import { Types } from 'mongoose';
import { ReviewModel } from '../models/review';
import { AssistantRequest } from './contract';
import { authorizeAssistant } from './access';

export async function reviewStatistics(actorUid: string, request: AssistantRequest, now = new Date()) {
  const tenantId = await authorizeAssistant(actorUid, request.appIds), filters = request.filters;
  const dateTo = filters?.dateTo ? new Date(filters.dateTo) : now;
  const dateFrom = filters?.dateFrom ? new Date(filters.dateFrom) : new Date(+dateTo - 30 * 86400000);
  if (+dateTo < +dateFrom || +dateTo - +dateFrom > 366 * 86400000) throw new Error('STATISTICS_WINDOW_TOO_LARGE');
  const match = { user: tenantId, appId: { $in: request.appIds.map(id => new Types.ObjectId(id)) },
    date: { $gte: dateFrom, $lte: dateTo },
    ...(filters?.rating !== undefined ? { rating: filters.rating } : {}),
    ...(filters?.category ? { quest: filters.category } : {}), ...(filters?.appVersion ? { appVersion: filters.appVersion } : {}) };
  const rows = await ReviewModel.aggregate([
    { $match: match }, { $facet: {
      total: [{ $count: 'count' }],
      ratings: [{ $group: { _id: '$rating', count: { $sum: 1 } } }, { $sort: { _id: 1 } }],
      categories: [{ $group: { _id: { $ifNull: ['$quest', 'UNCLASSIFIED'] }, count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 20 }],
      days: [{ $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$date', timezone: 'UTC' } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }],
    } },
  ]).option({ maxTimeMS: 3000 });
  await authorizeAssistant(actorUid, request.appIds);
  const result = rows[0] || {};
  return { corpus: 'Currently stored reviews matching the selected filters; collection may be incomplete.',
    dateFrom: dateFrom.toISOString(), dateTo: dateTo.toISOString(), timezone: 'UTC', filters: request.filters || {},
    total: result.total?.[0]?.count || 0, ratings: result.ratings || [], categories: result.categories || [], days: result.days || [] };
}
