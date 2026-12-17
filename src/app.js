const path = require("node:path");
const express = require("express");
const cookieParser = require("cookie-parser");
const { createClient } = require("@supabase/supabase-js");
const { ValidationError, validatePropertyPayload } = require("./validation");

const ADMIN_COOKIE = "uss_admin_session";
const PUBLIC_PROPERTY_FIELDS =
  "id,title,purpose,property_type,area,price,size,contact_number,description,image_url,status,created_at,updated_at,approved_at";
const SUBMISSION_STATUSES = new Set(["pending", "approved", "rejected", "archived"]);

class ApiError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function bearerToken(request) {
  const authorization = request.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
  return match ? match[1] : null;
}

function createApp({
  env = process.env,
  supabaseFactory = createClient,
  frontendDir = path.resolve(__dirname, "..", "dist")
} = {}) {
  const app = express();
  const publicDir = require("node:fs").existsSync(frontendDir)
    ? frontendDir
    : path.resolve(__dirname, "..");
  const cookieOptions = {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/"
  };

  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));
  app.use(cookieParser());

  function makeClient(token) {
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
      throw new ApiError(503, "Supabase server configuration is incomplete.");
    }
    return supabaseFactory(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      },
      global: token ? { headers: { Authorization: `Bearer ${token}` } } : {}
    });
  }

  async function authenticate(token) {
    if (!token) throw new ApiError(401, "Sign in is required.");
    const client = makeClient(token);
    const { data, error } = await client.auth.getUser(token);
    if (error || !data?.user) throw new ApiError(401, "Your session is invalid or expired.");
    return { client, user: data.user };
  }

  async function verifyAdmin(token) {
    const session = await authenticate(token);
    const { data, error } = await session.client.rpc("is_site_admin");
    if (error) {
      console.error("Unable to verify administrator role", error);
      throw new ApiError(503, "Administrator access could not be verified.");
    }
    if (data !== true) throw new ApiError(403, "Administrator access required.");
    return session;
  }

  function requireAdminApi(request, response, next) {
    verifyAdmin(bearerToken(request))
      .then((session) => {
        request.adminSession = session;
        next();
      })
      .catch(next);
  }

  app.get("/healthz", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.get("/js/supabase-config.js", (_request, response) => {
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
      return response.status(503).type("text/plain").send("Supabase configuration is missing.");
    }
    response
      .type("application/javascript")
      .set("Cache-Control", "no-store")
      .send(
        `window.USS_SUPABASE_CONFIG = ${JSON.stringify({
          url: env.SUPABASE_URL,
          anonKey: env.SUPABASE_ANON_KEY
        })};`
      );
  });

  app.post("/api/auth/session", async (request, response, next) => {
    try {
      const session = await authenticate(bearerToken(request));
      const { data, error } = await session.client.rpc("is_site_admin");
      if (error) {
        console.error("Unable to verify administrator role", error);
        throw new ApiError(503, "Administrator access could not be verified.");
      }
      if (data !== true) {
        response.clearCookie(ADMIN_COOKIE, cookieOptions);
        return response.json({ isAdmin: false });
      }

      response.cookie(ADMIN_COOKIE, bearerToken(request), {
        ...cookieOptions,
        maxAge: 60 * 60 * 1000
      });
      return response.json({ isAdmin: true });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/auth/logout", (_request, response) => {
    response.clearCookie(ADMIN_COOKIE, cookieOptions);
    response.status(204).end();
  });

  app.get("/api/public/submissions", async (_request, response, next) => {
    try {
      const { data, error } = await makeClient()
        .from("property_submissions")
        .select(PUBLIC_PROPERTY_FIELDS)
        .eq("status", "approved")
        .order("approved_at", { ascending: false });
      if (error) throw error;
      response.json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/submissions", async (request, response, next) => {
    try {
      const session = await authenticate(bearerToken(request));
      const property = validatePropertyPayload(request.body);
      const { data, error } = await session.client
        .from("property_submissions")
        .insert({
          ...property,
          status: "pending",
          submitted_by: session.user.id
        })
        .select("*")
        .single();
      if (error) throw error;
      response.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.use("/api/admin", requireAdminApi);

  app.get("/api/admin/submissions", async (request, response, next) => {
    try {
      const status = request.query.status;
      if (status && status !== "all" && !SUBMISSION_STATUSES.has(status)) {
        throw new ValidationError("Unsupported submission status.");
      }
      let query = request.adminSession.client
        .from("property_submissions")
        .select("*")
        .order("created_at", { ascending: false });
      if (status && status !== "all") query = query.eq("status", status);
      const { data, error } = await query;
      if (error) throw error;
      response.json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/admin/submissions/:id", async (request, response, next) => {
    try {
      const { data, error } = await request.adminSession.client
        .from("property_submissions")
        .select("*")
        .eq("id", request.params.id)
        .single();
      if (error) throw error;
      response.json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/admin/submissions/:id/approve", async (request, response, next) => {
    try {
      const { data, error } = await request.adminSession.client.rpc(
        "admin_review_property_submission",
        {
          p_submission_id: request.params.id,
          p_status: "approved",
          p_rejection_reason: null
        }
      );
      if (error) throw error;
      response.json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/admin/submissions/:id/reject", async (request, response, next) => {
    try {
      const reason = request.body?.reason;
      if (reason !== undefined && reason !== null && typeof reason !== "string") {
        throw new ValidationError("Rejection reason must be text.");
      }
      if (reason && reason.length > 500) {
        throw new ValidationError("Rejection reason must be 500 characters or fewer.");
      }
      const { data, error } = await request.adminSession.client.rpc(
        "admin_review_property_submission",
        {
          p_submission_id: request.params.id,
          p_status: "rejected",
          p_rejection_reason: reason?.trim() || null
        }
      );
      if (error) throw error;
      response.json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/admin/submissions/:id", async (request, response, next) => {
    try {
      const fields = validatePropertyPayload(request.body, { partial: true });
      const { data, error } = await request.adminSession.client.rpc(
        "admin_update_property_submission",
        {
          p_submission_id: request.params.id,
          p_fields: fields
        }
      );
      if (error) throw error;
      response.json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/admin/submissions/:id", async (request, response, next) => {
    try {
      const { error } = await request.adminSession.client.rpc(
        "admin_delete_property_submission",
        { p_submission_id: request.params.id }
      );
      if (error) throw error;
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/admin/posts", async (request, response, next) => {
    try {
      const property = validatePropertyPayload(request.body);
      const { data, error } = await request.adminSession.client.rpc(
        "admin_create_property_post",
        { p_fields: property }
      );
      if (error) throw error;
      response.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/admin/posts/:id/archive", async (request, response, next) => {
    try {
      const { data, error } = await request.adminSession.client.rpc(
        "admin_archive_property_post",
        { p_submission_id: request.params.id }
      );
      if (error) throw error;
      response.json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/admin/audit", async (request, response, next) => {
    try {
      let query = request.adminSession.client
        .from("submission_audit_log")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);
      if (request.query.submission_id) {
        query = query.eq("submission_id", request.query.submission_id);
      }
      const { data, error } = await query;
      if (error) throw error;
      response.json({ data });
    } catch (error) {
      next(error);
    }
  });

  app.get("/admin-dashboard.html", async (request, response) => {
    try {
      await verifyAdmin(request.cookies[ADMIN_COOKIE]);
      response.sendFile(path.join(publicDir, "admin-dashboard.html"));
    } catch {
      response.redirect(302, "/index.html?admin=sign-in");
    }
  });

  app.use(express.static(publicDir, { index: "index.html", dotfiles: "ignore" }));
  app.use((_request, response) => {
    response.status(404).json({ error: "Not found." });
  });

  app.use((error, _request, response, _next) => {
    if (error instanceof ValidationError || error instanceof ApiError) {
      return response.status(error.statusCode).json({ error: error.message });
    }
    if (error?.type === "entity.parse.failed") {
      return response.status(400).json({ error: "Request body must contain valid JSON." });
    }
    if (error?.type === "entity.too.large") {
      return response.status(413).json({ error: "Request body is too large." });
    }
    if (error?.code === "P0002") return response.status(404).json({ error: "Record not found." });
    if (error?.code === "40001") return response.status(409).json({ error: error.message });
    if (error?.code === "22023") return response.status(400).json({ error: error.message });
    if (error?.code === "42501") return response.status(403).json({ error: "Administrator access required." });
    console.error("Request failed", error);
    return response.status(500).json({ error: "The request could not be completed." });
  });

  return app;
}

module.exports = { createApp };
