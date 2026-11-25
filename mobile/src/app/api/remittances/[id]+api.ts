import mongoose from 'mongoose';
import { connectToDatabase } from '../../../server/config/db';
import { Transaction } from '../../../server/models/Transaction';
import { Product } from '../../../server/models/Product';
import { authenticate, requireOwner } from '../../../server/middleware/auth';
import { jsonOk, jsonError } from '../../../server/middleware/response';

/**
 * Robust helper to extract dynamic dispatch ID from Expo Router context or URL pathname
 */
function extractUuid(req: Request, context?: any): string | null {
  if (context?.params?.id) return String(context.params.id);
  if (context?.params?.uuid) return String(context.params.uuid);
  if (context?.id) return String(context.id);
  if (context?.uuid) return String(context.uuid);
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname.replace(/\/+$/, '');
    const segments = pathname.split('/');
    const last = segments[segments.length - 1];
    if (last && last !== 'remittances' && last !== 'index') {
      return decodeURIComponent(last);
    }
  } catch {}
  return null;
}

/**
 * PATCH /api/remittances/:id
 * Settles a dispatch remittance in cloud MongoDB:
 * - Records returned cases and actual cash
 * - If unsold bottles returned, increments central Product stock
 * - Marks status as SETTLED / SHORTAGE / OVERAGE
 * Owner only.
 */
export async function PATCH(
  req: Request,
  context?: { params?: { id?: string } }
): Promise<Response> {
  const auth = await authenticate(req);
  if (auth.errorResponse) return auth.errorResponse;

  const ownerCheck = requireOwner(auth.user!);
  if (ownerCheck) return ownerCheck;

  try {
    const uuid = extractUuid(req, context);
    if (!uuid) {
      return jsonError('Missing dispatch uuid in request path.', 400);
    }

    let body: any = null;
    try {
      body = await req.json();
    } catch {
      return jsonError('Invalid request body. Expected JSON.', 400);
    }

    if (!body || typeof body !== 'object') {
      return jsonError('Request body must be an object.', 400);
    }

    const returned_cases = Math.max(0, parseInt(body.returned_cases, 10) || 0);
    const returned_loose_bottles = Math.max(0, parseInt(body.returned_loose_bottles, 10) || 0);
    const actual_cash = Math.max(0, parseFloat(body.actual_cash) || 0);
    const notes = typeof body.notes === 'string' && body.notes.trim().length > 0 ? body.notes.trim() : null;

    await connectToDatabase();

    // Find transaction by uuid, or fallback to _id if ObjectId
    let tx = await Transaction.findOne({ uuid });
    if (!tx && mongoose.Types.ObjectId.isValid(uuid)) {
      tx = await Transaction.findById(uuid);
    }

    if (!tx) {
      return jsonError(`Dispatch transaction not found for id: ${uuid}`, 404);
    }

    const product = await Product.findById(tx.product_id);
    if (!product) {
      return jsonError('Associated product not found in catalog.', 404);
    }

    const unitsPerCase = product.units_per_case || 24;
    const dispatchedCases = tx.cases || 0;
    const dispatchedLoose = tx.loose_bottles || 0;
    const dispatchedBottles = dispatchedCases * unitsPerCase + dispatchedLoose;
    const returnedBottles = returned_cases * unitsPerCase + returned_loose_bottles;

    if (returnedBottles > dispatchedBottles) {
      return jsonError(
        `Returned bottles (${returnedBottles}) cannot exceed dispatched bottles (${dispatchedBottles}).`,
        400
      );
    }

    const soldBottles = Math.max(0, dispatchedBottles - returnedBottles);
    const soldCases = unitsPerCase > 0 ? Math.floor(soldBottles / unitsPerCase) : 0;
    const soldLoose = unitsPerCase > 0 ? soldBottles % unitsPerCase : 0;

    const pricePerCase = (tx.expected_amount && dispatchedCases > 0)
      ? tx.expected_amount / dispatchedCases
      : (product.price_per_case || 0);
    const pricePerBottle = product.price_per_bottle || (pricePerCase > 0 && unitsPerCase > 0 ? pricePerCase / unitsPerCase : 0);

    const expectedSold = Math.round((soldCases * pricePerCase + soldLoose * pricePerBottle) * 100) / 100;
    const variance = Math.round((actual_cash - expectedSold) * 100) / 100;
    const status = Math.abs(variance) < 0.01 ? 'SETTLED' : variance < 0 ? 'SHORTAGE' : 'OVERAGE';

    tx.returned_cases = returned_cases;
    tx.returned_loose_bottles = returned_loose_bottles;
    tx.actual_cash = actual_cash;
    tx.cash_variance = variance;
    tx.remittance_status = status;
    tx.remitted_at = new Date();
    if (mongoose.Types.ObjectId.isValid(auth.user!.id)) {
      tx.remitted_by = auth.user!.id as any;
    }
    tx.remittance_notes = notes;
    await tx.save();

    // If unsold bottles were returned, restore them to central product stock
    if (returnedBottles > 0) {
      await Product.findByIdAndUpdate(tx.product_id, {
        $inc: { total_stock_bottles: returnedBottles },
        $set: { updated_at: new Date() },
      });
    }

    return jsonOk({
      message: 'Remittance settled successfully.',
      transaction: tx,
    });
  } catch (error) {
    return jsonError(
      'Failed to settle remittance.',
      500,
      error instanceof Error ? error.message : String(error)
    );
  }
}
