import { z } from 'zod';
import { objectId, pagination } from '@shopstream/common';
import { ORDER_STATUSES } from './stateMachine';

export const cartItemParams = z.object({ productId: objectId });
export const cartItemBody = z.object({ quantity: z.number().int().min(0).max(99) }); // 0 removes the item

export const idParams = z.object({ id: objectId });
export const listOrdersQuery = z.object({ status: z.enum(ORDER_STATUSES).optional(), ...pagination });
export const adminStatusBody = z.object({ status: z.enum(['SHIPPED', 'DELIVERED']) });
export const idempotencyKey = z.string().trim().min(8).max(100).regex(/^[\w-]+$/);
