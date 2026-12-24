/**
 * Shows what an index does, using MongoDB's query planner (.explain("executionStats")).
 *
 *   npm run explain -w order-service      (needs Mongo: docker compose up -d mongo)
 *
 * It fills a throwaway database with 50,000 orders from 500 customers, then runs the
 * "my orders, newest first" query (GET /api/orders for a customer) twice:
 * without the { userId: 1, createdAt: -1 } index and with it.
 */
import mongoose from 'mongoose';

const URL = process.env.MONGO_URL ?? 'mongodb://127.0.0.1:27018/?directConnection=true';
const ORDERS = 50_000;
const USERS = 500;

/** Pulls the interesting numbers out of the explain output. */
function summary(explain: any) {
  const stats = explain.executionStats;
  const stages: string[] = [];
  for (let s = explain.queryPlanner.winningPlan.queryPlan ?? explain.queryPlanner.winningPlan; s; s = s.inputStage) stages.push(s.stage);
  return {
    plan: stages.join(' <- '),
    docsReturned: stats.nReturned,
    docsExamined: stats.totalDocsExamined,
    keysExamined: stats.totalKeysExamined,
    timeMs: stats.executionTimeMillis,
  };
}

async function main() {
  await mongoose.connect(URL, { dbName: 'shopstream_explain_demo' });
  const orders = mongoose.connection.db!.collection('orders');
  await orders.drop().catch(() => undefined);

  console.log(`Inserting ${ORDERS} orders...`);
  const start = Date.UTC(2026, 0, 1);
  const docs = Array.from({ length: ORDERS }, (_, i) => ({
    userId: `user-${i % USERS}`,
    status: 'CONFIRMED',
    totalCents: 1000 + (i % 50) * 100,
    items: [{ productId: `p-${i % 40}`, name: 'Item', categoryName: 'Home', unitPriceCents: 1000, quantity: 1 }],
    createdAt: new Date(start + i * 60_000),
  }));
  for (let i = 0; i < docs.length; i += 5000) await orders.insertMany(docs.slice(i, i + 5000));

  const query = () => orders.find({ userId: 'user-42' }).sort({ createdAt: -1 }).limit(20);

  const before = summary(await query().explain('executionStats'));
  await orders.createIndex({ userId: 1, createdAt: -1 });
  const after = summary(await query().explain('executionStats'));

  console.log('\nQuery: db.orders.find({ userId: "user-42" }).sort({ createdAt: -1 }).limit(20)\n');
  console.table({ 'without index': before, 'with { userId: 1, createdAt: -1 }': after });

  await mongoose.connection.db!.dropDatabase();
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
