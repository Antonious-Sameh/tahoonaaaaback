/**
 * In-memory stand-in for MongoDB used ONLY by tests/integration — never by
 * application code. Why it exists: the real aggregation pipelines in
 * personService / personBalance / reports must be exercised end-to-end
 * (not mocked call-by-call like the older unit tests), and the test
 * environment this was written in could not run a real `mongod`.
 *
 * Fidelity notes:
 *  - Aggregation pipelines are executed by `mingo` (a JS implementation of
 *    MongoDB's aggregation framework) — the app's real $lookup/$group/
 *    $facet/$cond pipelines run unchanged.
 *  - Writes go through the REAL Mongoose schema (defaults, enums, min/max,
 *    setters such as round2) via `new Model(doc).validateSync()`.
 *  - Unique indexes declared on the schema are enforced, including the
 *    "sparse index still indexes an explicit null" behaviour of MongoDB.
 *  - `withTransaction` snapshots every collection and restores it if the
 *    callback throws, so atomicity (all-or-nothing) is actually tested.
 * What it does NOT cover: real concurrency/locking and the real driver.
 * Run the same flows against a real replica set with
 * the "سلفة العميل" section added to E2E_CHECKLIST.md before deploying.
 */
import mongoose from 'mongoose';
import { Aggregator, Query } from 'mingo'; // the root entry registers every operator

export const store = {}; // collectionName -> array of plain docs

const isOid = (x) => x && typeof x === 'object' && (x._bsontype === 'ObjectId' || x instanceof mongoose.Types.ObjectId);

/** ObjectIds -> hex strings (deep), so mingo's equality works; Dates kept. */
export function norm(x) {
  if (isOid(x)) return x.toString();
  if (x instanceof Date) return x;
  if (Array.isArray(x)) return x.map(norm);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, norm(v)]));
  return x;
}
const clone = (x) => structuredClone(x);

// Virtual monotonic clock so documents created in sequence have strictly increasing createdAt
// (real Mongoose timestamps can tie within a millisecond; tests need a deterministic order).
let clockMs = Date.now() - 1_000_000;
const tick = () => new Date((clockMs += 1));

function thenable(compute) {
  const mods = {};
  const q = {
    session: () => q,
    select: () => q,
    lean: () => q,
    collation: () => q,
    sort: (s) => { mods.sort = s; return q; },
    skip: (n) => { mods.skip = n; return q; },
    limit: (n) => { mods.limit = n; return q; },
    then: (res, rej) => Promise.resolve().then(() => {
      let r = compute();
      if (Array.isArray(r)) {
        if (mods.sort) {
          const [[k, dir]] = Object.entries(mods.sort);
          r = [...r].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir < 0 ? -1 : 1));
        }
        if (mods.skip) r = r.slice(mods.skip);
        if (mods.limit) r = r.slice(0, mods.limit);
      }
      return r;
    }).then(res, rej),
  };
  return q;
}

export function makeModel(Real) {
  const name = Real.collection.name;
  store[name] = store[name] || [];
  const rows = () => store[name];
  const uniques = Real.schema.indexes().filter(([, o]) => o && o.unique).map(([k]) => Object.keys(k));

  const runAgg = (pipeline) => {
    const resolver = (n) => clone(store[n] || []);
    return new Aggregator(norm(pipeline), { collectionResolver: resolver }).run(clone(rows()));
  };

  const Fake = {
    collection: { name },
    modelName: Real.modelName,
    aggregate: (pipeline) => thenable(() => runAgg(pipeline)),
    findById: (id) => thenable(() => { const d = rows().find((r) => r._id === String(id)); return d ? clone(d) : null; }),
    findOne: (filter) => thenable(() => { const d = rows().find((r) => new Query(norm(filter)).test(r)); return d ? clone(d) : null; }),
    find: (filter = {}) => thenable(() => rows().filter((r) => new Query(norm(filter)).test(r)).map(clone)),
    exists: (filter) => thenable(() => { const d = rows().find((r) => new Query(norm(filter)).test(r)); return d ? { _id: d._id } : null; }),
    countDocuments: (filter = {}) => thenable(() => rows().filter((r) => new Query(norm(filter)).test(r)).length),
    async create(docs) {
      const out = [];
      for (const input of Array.isArray(docs) ? docs : [docs]) {
        const m = new Real(input);
        const err = m.validateSync();
        if (err) throw err;
        const obj = norm(m.toObject({ depopulate: true, flattenMaps: true }));
        delete obj.__v;
        if (Real.schema.options.timestamps) { obj.createdAt = tick(); obj.updatedAt = obj.createdAt; }
        for (const keys of uniques) {
          // MongoDB: a sparse unique index skips only ABSENT fields — an explicit null is indexed.
          if (keys.every((k) => obj[k] === undefined)) continue;
          if (rows().some((r) => keys.every((k) => JSON.stringify(r[k]) === JSON.stringify(obj[k])))) {
            const e = new Error(`E11000 duplicate key error (${keys.join(',')})`);
            e.code = 11000;
            throw e;
          }
        }
        rows().push(obj);
        const doc = clone(obj);
        Object.defineProperty(doc, 'toObject', { value: () => clone(obj), enumerable: false });
        out.push(doc);
      }
      return out;
    },
    async updateOne(filter, update) {
      const d = rows().find((r) => new Query(norm(filter)).test(r));
      if (d && Array.isArray(update)) {
        // aggregation-pipeline update (used for exact decimal stock changes)
        const [out] = new Aggregator(norm(update)).run([clone(d)]);
        Object.assign(d, out);
      } else if (d && update?.$set) Object.assign(d, norm(update.$set));
      return { matchedCount: d ? 1 : 0, modifiedCount: d ? 1 : 0 };
    },
    findOneAndUpdate(filter, update, opts = {}) {
      return thenable(() => {
        const d = rows().find((r) => new Query(norm(filter)).test(r));
        if (!d) return null;
        const before = clone(d);
        const [out] = new Aggregator(norm(update)).run([clone(d)]);
        Object.assign(d, out);
        return clone(opts.new ? d : before);
      });
    },
    async deleteOne(filter) {
      const i = rows().findIndex((r) => new Query(norm(filter)).test(r));
      if (i >= 0) rows().splice(i, 1);
      return { deletedCount: i >= 0 ? 1 : 0 };
    },
    async deleteMany(filter) {
      const q = new Query(norm(filter));
      const before = rows().length;
      store[name] = rows().filter((r) => !q.test(r));
      return { deletedCount: before - store[name].length };
    },
  };
  return Fake;
}

/** Raw insert (no validation) — for seeding "pre-existing production data", incl. legacy shapes. */
export function seed(Fake, doc) {
  const d = norm({ _id: new mongoose.Types.ObjectId(), ...doc });
  if (d.createdAt === undefined) d.createdAt = tick();
  store[Fake.collection.name].push(d);
  return d;
}

export function resetStore() {
  for (const k of Object.keys(store)) store[k] = [];
}

export const logs = { activity: [], audit: [] };

/** All-or-nothing: restore every collection if `fn` throws (what a real txn abort does). */
export async function withTransaction(fn) {
  const snap = clone(store);
  const actSnap = logs.activity.length;
  const audSnap = logs.audit.length;
  try {
    return await fn({ fake: 'session' });
  } catch (e) {
    for (const k of Object.keys(store)) store[k] = snap[k] || [];
    logs.activity.length = actSnap;
    logs.audit.length = audSnap;
    throw e;
  }
}
