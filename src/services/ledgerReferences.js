import Category from '../models/Category.js';
import Drawer from '../models/Drawer.js';
import ApiError from '../utils/ApiError.js';

const reference = (id, retained) => ({
  _id: id,
  ...(String(retained) !== String(id).toLowerCase() && { isDeleted: false }),
});

export async function validateLedgerReferences({
  businessId,
  drawerId,
  toDrawerId,
  categoryId,
  type,
  existing,
  session,
}) {
  const drawers = [reference(drawerId, existing?.drawerId)];
  if (type === 'transfer')
    drawers.push(reference(toDrawerId, existing?.toDrawerId));
  const count = await Drawer.countDocuments({
    businessId,
    $or: drawers,
  }).session(session ?? null);
  if (count !== drawers.length)
    throw new ApiError(422, 'Select drawers from this business.');
  if (
    type !== 'transfer' &&
    !(await Category.exists({
      ...reference(categoryId, existing?.categoryId),
      businessId,
      type,
    }).session(session ?? null))
  ) {
    throw new ApiError(
      422,
      'Select a category matching the entry type in this business.',
    );
  }
}
