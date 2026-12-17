const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");
const { createApp } = require("../src/app");

const userId = "11111111-1111-4111-8111-111111111111";

function createTestApp({ isAdmin = false, rpcError = null } = {}) {
  const state = { inserted: null, rpcCalls: [], approvedFilter: null };
  class Query {
    constructor(table) {
      this.table = table;
      this.filters = {};
    }

    select() { return this; }
    order() { return this; }
    eq(field, value) {
      this.filters[field] = value;
      if (field === "status") state.approvedFilter = value;
      return this;
    }
    insert(value) {
      state.inserted = value;
      return this;
    }
    single() {
      return Promise.resolve({ data: state.inserted, error: null });
    }
    then(resolve, reject) {
      const data = this.table === "property_submissions"
        ? [
            { id: "approved-id", status: "approved" },
            { id: "pending-id", status: "pending" },
            { id: "rejected-id", status: "rejected" }
          ]
          .filter((row) => !this.filters.status || row.status === this.filters.status)
        : [];
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    }
  }

  const app = createApp({
    env: { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "test-key" },
    frontendDir: process.cwd(),
    supabaseFactory: (_url, _key, options = {}) => {
      const token = options.global?.headers?.Authorization?.replace(/^Bearer /, "");
      return {
        auth: {
          getUser: async (providedToken) => providedToken
            ? { data: { user: { id: userId } }, error: null }
            : { data: { user: null }, error: new Error("Missing token") }
        },
        rpc: async (name, args) => {
          state.rpcCalls.push({ name, args });
          if (name === "is_site_admin") {
            return { data: token === "admin-token" && isAdmin, error: null };
          }
          if (rpcError) return { data: null, error: rpcError };
          return { data: { id: "existing-id", status: "approved" }, error: null };
        },
        from: (table) => new Query(table)
      };
    }
  });
  return { app, state };
}

const validProperty = {
  title: "Family home",
  purpose: "sell",
  property_type: "Bungalow / House",
  area: "Custom Karachi location",
  price: 25000000,
  size: "200 sq yd",
  contact_number: "+923001234567"
};

test("admin page redirects without an administrator session", async () => {
  const { app } = createTestApp();
  const response = await request(app).get("/admin-dashboard.html");
  assert.equal(response.status, 302);
  assert.match(response.headers.location, /admin=sign-in/);
});

test("administrator cookie grants access only after server-side role verification", async () => {
  const { app } = createTestApp({ isAdmin: true });
  const session = await request(app)
    .post("/api/auth/session")
    .set("Authorization", "Bearer admin-token");
  assert.equal(session.status, 200);
  assert.equal(session.body.isAdmin, true);
  const page = await request(app)
    .get("/admin-dashboard.html")
    .set("Cookie", session.headers["set-cookie"]);
  assert.equal(page.status, 200);
  assert.match(page.text, /Property review dashboard/);
});

test("admin APIs reject unauthenticated and normal authenticated users", async () => {
  const { app } = createTestApp();
  assert.equal((await request(app).get("/api/admin/submissions")).status, 401);
  assert.equal(
    (await request(app).get("/api/admin/submissions").set("Authorization", "Bearer user-token")).status,
    403
  );
});

test("authenticated submissions are assigned pending status and their user ID", async () => {
  const { app, state } = createTestApp();
  const response = await request(app)
    .post("/api/submissions")
    .set("Authorization", "Bearer user-token")
    .send(validProperty);
  assert.equal(response.status, 201);
  assert.equal(state.inserted.status, "pending");
  assert.equal(state.inserted.submitted_by, userId);
  assert.equal(state.inserted.area, validProperty.area);
});

test("invalid submission input is rejected before insert", async () => {
  const { app, state } = createTestApp();
  const response = await request(app)
    .post("/api/submissions")
    .set("Authorization", "Bearer user-token")
    .send({ ...validProperty, price: "90lac" });
  assert.equal(response.status, 400);
  assert.equal(state.inserted, null);
});

test("public submissions query is restricted to approved rows", async () => {
  const { app, state } = createTestApp();
  const response = await request(app).get("/api/public/submissions");
  assert.equal(response.status, 200);
  assert.equal(state.approvedFilter, "approved");
  assert.deepEqual(response.body.data, [{ id: "approved-id", status: "approved" }]);
});

test("approval updates through the existing review RPC and surfaces duplicate actions", async () => {
  const { app, state } = createTestApp({
    isAdmin: true,
    rpcError: { code: "40001", message: "Submission has already been approved" }
  });
  const response = await request(app)
    .post("/api/admin/submissions/existing-id/approve")
    .set("Authorization", "Bearer admin-token");
  assert.equal(response.status, 409);
  assert.equal(state.rpcCalls.filter(({ name }) => name === "admin_review_property_submission").length, 1);
  assert.equal(state.rpcCalls.at(-1).args.p_status, "approved");
  assert.equal(state.inserted, null);
});

test("database migration limits public reads and owner inserts with RLS", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "..", "supabase", "migrations", "20261217_secure_property_review.sql"),
    "utf8"
  );
  assert.match(migration, /alter table public\.property_submissions enable row level security/i);
  assert.match(migration, /status = 'approved'/i);
  assert.match(migration, /submitted_by = \(select auth\.uid\(\)\)/i);
  assert.match(migration, /status = 'pending'/i);
  assert.match(migration, /revoke all on function public\.admin_review_property_submission/i);
});
