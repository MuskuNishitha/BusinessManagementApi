import Drawer from '../models/Drawer.js';
import Transaction from '../models/Transaction.js';

export async function listDrawers(businessId, role, id) {
  const match = { businessId, isDeleted: false };
  if (id) match._id = id;
  if (role === 'staff') {
    return Drawer.find(match).select('_id name type').sort({ name: 1 }).lean();
  }
  return Drawer.aggregate([
    { $match: match },
    {
      $lookup: {
        from: Transaction.collection.name,
        let: { drawer: '$_id' },
        pipeline: [
          { $match: { businessId, isDeleted: false } },
          {
            $match: {
              $expr: { $or: [
                { $eq: ['$drawerId', '$$drawer'] },
                { $and: [{ $eq: ['$type', 'transfer'] }, { $eq: ['$toDrawerId', '$$drawer'] }] },
              ] },
            },
          },
          {
            $group: {
              _id: null,
              movement: { $sum: {
                $cond: [
                  { $or: [{ $eq: ['$type', 'income'] }, { $eq: ['$toDrawerId', '$$drawer'] }] },
                  '$amount',
                  { $multiply: [-1, '$amount'] },
                ],
              } },
            },
          },
        ],
        as: 'ledger',
      },
    },
    { $set: { balance: { $add: ['$openingBalance', { $ifNull: [{ $first: '$ledger.movement' }, 0] }] } } },
    { $unset: 'ledger' },
    { $sort: { name: 1 } },
  ]);
}
