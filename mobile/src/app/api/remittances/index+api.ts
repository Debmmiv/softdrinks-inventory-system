import { connectToDatabase } from '../../../server/config/db';
import { Transaction } from '../../../server/models/Transaction';
import { authenticate, requireOwner } from '../../../server/middleware/auth';
import { jsonOk, jsonError } from '../../../server/middleware/response';

/**
 * GET /api/remittances
 * Returns all pending dispatches awaiting cash remittance.
 * Owner only.
 */
export async function GET(req: Request): Promise<Response> {
  const auth = await authenticate(req);
  if (auth.errorResponse) return auth.errorResponse;

  const ownerCheck = requireOwner(auth.user!);
  if (ownerCheck) return ownerCheck;

  try {
    await connectToDatabase();

    const rawDispatches = await Transaction.find({
      release_sub_type: 'DELIVERY_DISPATCH',
      remittance_status: 'PENDING',
    })
      .sort({ created_at: -1 })
      .lean();

    const dispatches = rawDispatches.map((d: any) => ({
      ...d,
      uuid: d.uuid || String(d._id),
      product_id: String(d.product_id),
      user_id: String(d.user_id),
    }));

    return jsonOk({ dispatches });
  } catch (error) {
    return jsonError(
      'Failed to fetch remittances.',
      500,
      error instanceof Error ? error.message : String(error)
    );
  }
}
