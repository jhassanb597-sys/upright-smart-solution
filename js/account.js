(function () {
  const FAVORITES_STORAGE_KEY = "karachi_estates_favorites_v1";
  const client = window.ussSupabaseClient;
  let currentUser = null;
  let currentUserIsAdmin = false;
  let serverAdminSession = false;
  let adminRoleError = null;
  let authMode = "signin";
  let adminStatusFilter = "pending";

  function isDashboardPage() {
    return Boolean(document.querySelector("[data-user-dashboard], [data-admin-dashboard]"));
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  async function getAccessToken() {
    if (!client) throw new Error("Authentication is not configured.");
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (!data.session?.access_token) throw new Error("Please sign in again.");
    return data.session.access_token;
  }

  async function requestAdminApi(url, options = {}) {
    const token = await getAccessToken();
    const headers = {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {})
    };
    const response = await fetch(url, {
      ...options,
      headers: { ...headers, ...options.headers }
    });
    const result = response.status === 204 ? null : await response.json();
    if (!response.ok) {
      throw new Error(result?.error || "The admin request could not be completed.");
    }
    return result?.data;
  }

  async function syncAdminSessionCookie(session) {
    if (!session?.access_token) {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Unable to clear the admin browser session.");
      serverAdminSession = false;
      updateAccountButtons();
      return false;
    }
    const response = await fetch("/api/auth/session", {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}` }
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to verify your account.");
    serverAdminSession = result.isAdmin === true;
    updateAccountButtons();
    return result.isAdmin === true;
  }

  function setAuthMessage(message, isError) {
    const messageElement = document.getElementById("auth-form-message");
    if (!messageElement) return;
    messageElement.textContent = message;
    messageElement.className = isError
      ? "text-sm text-rose-700"
      : "text-sm text-emerald-700";
  }

  function ensureAuthModal() {
    let modal = document.getElementById("auth-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "auth-modal";
      modal.className = "hidden fixed inset-0 z-50 modal-backdrop bg-slate-900/60 flex items-center justify-center p-4";
      modal.innerHTML = `
        <div class="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 relative">
          <button type="button" onclick="closeModal('auth-modal')" aria-label="Close modal" class="absolute top-4 right-4 w-8 h-8 rounded-full hover:bg-slate-100 text-slate-500">&times;</button>
          <div class="flex items-center gap-2 mb-2">
            <img src="assets/upright-smart-solution-logo.png" alt="Upright Smart Solution" class="h-9 w-auto object-contain" />
            <span class="font-extrabold text-slate-900">Upright Smart Solution</span>
          </div>
          <h3 class="text-xl font-extrabold text-slate-900">Your account</h3>
          <p class="text-xs text-slate-500 mt-1">Sign in or create an account to save properties and manage submissions.</p>
          <form id="auth-modal-form" class="mt-5 space-y-4"></form>
        </div>`;
      document.body.appendChild(modal);
    }

    const form = document.getElementById("auth-modal-form");
    if (!form) return null;
    form.innerHTML = `
      <div data-signup-fields>
        <label for="auth-full-name" class="block text-xs font-bold text-slate-700 mb-1">Full name</label>
        <input id="auth-full-name" type="text" autocomplete="name" maxlength="120" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-rose-600" />
      </div>
      <div data-signup-fields>
        <label for="auth-phone" class="block text-xs font-bold text-slate-700 mb-1">Mobile number</label>
        <input id="auth-phone" type="tel" autocomplete="tel" maxlength="32" placeholder="+92 300 1234567" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-rose-600" />
      </div>
      <div>
        <label for="auth-email" class="block text-xs font-bold text-slate-700 mb-1">Email address</label>
        <input id="auth-email" type="email" required autocomplete="email" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-rose-600" />
      </div>
      <div>
        <label for="auth-password" class="block text-xs font-bold text-slate-700 mb-1">Password</label>
        <input id="auth-password" type="password" required minlength="8" autocomplete="current-password" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-rose-600" />
      </div>
      <p id="auth-form-message" role="status" aria-live="polite" class="text-sm"></p>
      <button type="submit" class="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm py-3 rounded-xl transition-colors">Sign in</button>
      <p class="text-center text-sm text-slate-600">
        <span id="auth-mode-prompt">Need an account?</span>
        <button id="auth-mode-toggle" type="button" class="font-bold text-rose-600 hover:text-rose-700">Create one</button>
      </p>`;
    form.addEventListener("submit", handleAuthSubmit);
    document.getElementById("auth-mode-toggle").addEventListener("click", toggleAuthMode);
    updateAuthMode();
    return form;
  }

  function updateAuthMode() {
    const form = document.getElementById("auth-modal-form");
    if (!form) return;
    const signingUp = authMode === "signup";
    form.querySelectorAll("[data-signup-fields]").forEach((field) => {
      field.classList.toggle("hidden", !signingUp);
      const input = field.querySelector("input");
      input.required = signingUp;
    });
    document.getElementById("auth-password").autocomplete = signingUp
      ? "new-password"
      : "current-password";
    form.querySelector('button[type="submit"]').textContent = signingUp
      ? "Create account"
      : "Sign in";
    document.getElementById("auth-mode-prompt").textContent = signingUp
      ? "Already registered?"
      : "Need an account?";
    document.getElementById("auth-mode-toggle").textContent = signingUp
      ? "Sign in"
      : "Create one";
    setAuthMessage("", false);
  }

  function toggleAuthMode() {
    authMode = authMode === "signup" ? "signin" : "signup";
    updateAuthMode();
  }

  function readLocalFavorites() {
    try {
      const value = JSON.parse(localStorage.getItem(FAVORITES_STORAGE_KEY) || "[]");
      return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
    } catch (error) {
      console.warn("Unable to read locally saved properties", error);
      return [];
    }
  }

  function writeLocalFavorites(ids) {
    try {
      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(ids));
    } catch (error) {
      console.warn("Unable to store locally saved properties", error);
    }
  }

  async function syncFavoritesToAccount() {
    if (!client || !currentUser) return;
    const { data: existing, error: readError } = await client
      .from("favorite_properties")
      .select("property_id")
      .eq("user_id", currentUser.id);
    if (readError) throw readError;

    const remoteIds = (existing || []).map((row) => row.property_id);
    const localIds = readLocalFavorites();
    const missingIds = localIds.filter((id) => !remoteIds.includes(id));
    if (missingIds.length) {
      const { error: saveError } = await client
        .from("favorite_properties")
        .upsert(
          missingIds.map((propertyId) => ({
            user_id: currentUser.id,
            property_id: propertyId
          })),
          { onConflict: "user_id,property_id", ignoreDuplicates: true }
        );
      if (saveError) throw saveError;
    }

    const { data: favorites, error } = await client
      .from("favorite_properties")
      .select("property_id")
      .eq("user_id", currentUser.id);
    if (error) throw error;
    writeLocalFavorites((favorites || []).map((row) => row.property_id));
    if (typeof window.updateFavoriteUI === "function") window.updateFavoriteUI();
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    if (!client) {
      setAuthMessage("Authentication is not configured on the server.", true);
      return;
    }

    const form = event.currentTarget;
    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    setAuthMessage("", false);
    try {
      const email = document.getElementById("auth-email").value.trim();
      const password = document.getElementById("auth-password").value;
      let result;
      if (authMode === "signup") {
        result = await client.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: document.getElementById("auth-full-name").value.trim(),
              phone: document.getElementById("auth-phone").value.trim()
            }
          }
        });
      } else {
        result = await client.auth.signInWithPassword({ email, password });
      }

      if (result.error) throw result.error;
      if (authMode === "signup" && !result.data.session) {
        setAuthMessage("Check your email to confirm your account, then sign in.", false);
        return;
      }

      currentUser = result.data.user;
      await checkAdminRole();
      await syncAdminSessionCookie(result.data.session);
      await syncFavoritesToAccount();
      if (typeof window.closeModal === "function") window.closeModal("auth-modal");
      if (isDashboardPage()) {
        await refreshDashboard();
      } else {
        window.location.href = "user-dashboard.html";
      }
    } catch (error) {
      console.error("Authentication failed", error);
      setAuthMessage(error.message || "Unable to authenticate. Please try again.", true);
    } finally {
      submitButton.disabled = false;
    }
  }

  function isSignedIn() {
    return Boolean(currentUser);
  }

  async function syncFavorite(propertyId, added) {
    if (!client || !currentUser) return;
    const query = client.from("favorite_properties");
    const result = added
      ? await query.upsert(
          { user_id: currentUser.id, property_id: propertyId },
          { onConflict: "user_id,property_id", ignoreDuplicates: true }
        )
      : await query
          .delete()
          .eq("user_id", currentUser.id)
          .eq("property_id", propertyId);
    if (result.error) throw result.error;
  }

  async function checkAdminRole() {
    currentUserIsAdmin = false;
    adminRoleError = null;
    if (!client || !currentUser) return;
    const { data, error } = await client.rpc("is_site_admin");
    if (error) {
      adminRoleError = error.message;
      throw error;
    }
    currentUserIsAdmin = Boolean(data);
    updateAccountButtons();
  }

  function setDashboardMessage(container, message, isError) {
    container.innerHTML = `<div class="rounded-xl border ${isError ? "border-rose-200 bg-rose-50 text-rose-800" : "border-slate-200 bg-white text-slate-600"} p-5">${escapeHtml(message)}</div>`;
  }

  function openSignIn() {
    authMode = "signin";
    ensureAuthModal();
    updateAuthMode();
    if (typeof window.openModal === "function") window.openModal("auth-modal");
  }

  function renderSubmissionRows(rows) {
    if (!rows.length) {
      return '<p class="text-sm text-slate-500">You have not submitted any properties yet.</p>';
    }
    return `<div class="overflow-x-auto"><table class="w-full text-left text-sm">
      <thead><tr class="border-b text-xs uppercase text-slate-500"><th class="py-3 pr-4">Property</th><th class="py-3 pr-4">Area</th><th class="py-3 pr-4">Submitted</th><th class="py-3">Review status</th></tr></thead>
      <tbody>${rows.map((row) => {
        const statusLabel = row.status === "approved"
          ? "Approved — live on site"
          : row.status === "rejected"
          ? "Rejected"
          : "Pending review";
        return `<tr class="border-b border-slate-100"><td class="py-3 pr-4 font-semibold">${escapeHtml(row.title)}</td><td class="py-3 pr-4">${escapeHtml(row.area)}</td><td class="py-3 pr-4">${new Date(row.created_at).toLocaleDateString()}</td><td class="py-3">${escapeHtml(statusLabel)}</td></tr>`;
      }).join("")}</tbody>
    </table></div>`;
  }

  async function loadUserDashboard() {
    const panel = document.getElementById("user-dashboard-state");
    const body = document.getElementById("user-dashboard-body");
    if (!currentUser) {
      body.classList.add("hidden");
      setDashboardMessage(panel, "Sign in to see your saved properties and listing submissions.", false);
      const button = document.createElement("button");
      button.className = "mt-4 rounded-xl bg-rose-600 px-5 py-3 text-sm font-bold text-white hover:bg-rose-700";
      button.textContent = "Sign in / Create account";
      button.addEventListener("click", openSignIn);
      panel.appendChild(button);
      return;
    }

    panel.innerHTML = "";
    body.classList.remove("hidden");
    const name = currentUser.user_metadata?.full_name || currentUser.email || "Member";
    document.getElementById("dashboard-user-name").textContent = name;
    document.getElementById("dashboard-user-email").textContent = currentUser.email || "";

    try {
      await syncFavoritesToAccount();
      const favorites = readLocalFavorites();
      const properties = window.USS_PROPERTIES || [];
      const saved = properties.filter((property) => favorites.includes(property.id));
      const savedContainer = document.getElementById("dashboard-favorites");
      savedContainer.innerHTML = saved.length
        ? saved.map((property) => `<a href="property-details.html?id=${encodeURIComponent(property.id)}" class="block rounded-xl border border-slate-200 p-4 hover:border-rose-300"><span class="font-bold text-slate-900">${escapeHtml(property.title)}</span><span class="mt-1 block text-sm text-slate-500">${escapeHtml(property.subLocation)}</span><span class="mt-2 block text-sm font-bold text-rose-600">${escapeHtml(property.priceFormatted)}</span></a>`).join("")
        : '<p class="text-sm text-slate-500">No saved listings yet. Use the heart on a property to add it here.</p>';
      document.getElementById("dashboard-favorite-count").textContent = String(saved.length);

      const { data: submissions, error } = await client
        .from("property_submissions")
        .select("id,title,area,status,created_at")
        .eq("submitted_by", currentUser.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      document.getElementById("dashboard-submission-count").textContent = String(submissions.length);
      document.getElementById("dashboard-submissions").innerHTML = renderSubmissionRows(submissions);
    } catch (error) {
      console.error("Unable to load user dashboard", error);
      body.classList.add("hidden");
      setDashboardMessage(panel, error.message || "Unable to load dashboard data.", true);
    }
  }

  function createAdminSubmissionRow(row) {
    const tr = document.createElement("tr");
    tr.className = "border-b border-slate-100 align-top";
    const purpose = row.purpose === "rent_out" ? "Rent" : "Sale";
    const numericPrice = Number(row.price);
    const price = Number.isFinite(numericPrice)
      ? `PKR ${numericPrice.toLocaleString("en-PK")}`
      : row.price;
    const details = [row.property_type, row.area, purpose, price, row.size, row.contact_number]
      .map(escapeHtml)
      .join(" · ");
    const statusClass = row.status === "approved"
      ? "bg-emerald-50 text-emerald-700"
      : row.status === "rejected"
      ? "bg-rose-50 text-rose-700"
      : row.status === "archived"
      ? "bg-slate-100 text-slate-700"
      : "bg-amber-50 text-amber-700";
    const statusLabel = row.status === "approved"
      ? "Approved · live on site"
      : row.status === "rejected"
      ? "Rejected"
      : row.status === "archived"
      ? "Archived · not public"
      : "Pending review";
    const actions = row.status === "approved"
      ? [["edit", "Edit"], ["archive", "Unpublish / archive"], ["delete", "Delete"]]
      : row.status === "pending"
      ? [["approve", "Approve"], ["reject", "Reject"], ["edit", "Edit"], ["delete", "Delete"]]
      : [["approve", "Publish"], ["edit", "Edit"], ["delete", "Delete"]];
    const detailRows = [
      ["Description", row.description || "Not provided"],
      ["Image URL", row.image_url || "Not provided"],
      ["Submitted by", row.submitted_by || "Admin post"],
      ["Created", row.created_at ? new Date(row.created_at).toLocaleString() : "Unknown"],
      ["Updated", row.updated_at ? new Date(row.updated_at).toLocaleString() : "Unknown"],
      ["Approved", row.approved_at ? new Date(row.approved_at).toLocaleString() : "Not approved"],
      ["Rejection reason", row.rejection_reason || "None"]
    ].map(([label, value]) =>
      `<div><dt class="font-semibold">${escapeHtml(label)}</dt><dd class="break-words">${escapeHtml(value)}</dd></div>`
    ).join("");

    tr.innerHTML = `
      <td class="py-4 pr-4">
        <p class="font-bold text-slate-900">${escapeHtml(row.title)}</p>
        <p class="mt-1 text-xs text-slate-500">${details}</p>
        ${row.admin_note ? `<p class="mt-2 text-xs text-slate-600">Review note: ${escapeHtml(row.admin_note)}</p>` : ""}
        <details class="mt-2 text-xs text-slate-600">
          <summary class="cursor-pointer font-semibold text-rose-600">Complete submission details</summary>
          <dl class="mt-2 grid gap-2 sm:grid-cols-2">${detailRows}</dl>
        </details>
      </td>
      <td class="py-4 pr-4"><span class="rounded-full px-2.5 py-1 text-xs font-bold ${statusClass}">${escapeHtml(statusLabel)}</span></td>
      <td class="py-4"><div class="flex flex-wrap gap-2">
        ${actions.map(([action, label]) => `
          <button type="button" data-admin-action="${action}" data-submission-id="${escapeHtml(row.id)}" class="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:border-rose-500 hover:text-rose-600">${escapeHtml(label)}</button>
        `).join("")}
      </div></td>`;
    return tr;
  }

  function setAdminFormMessage(message, isError = false) {
    const element = document.getElementById("admin-property-form-message");
    if (!element) return;
    element.textContent = message;
    element.className = isError ? "text-sm text-rose-700" : "text-sm text-emerald-700";
  }

  function renderAdminAuditRows(rows) {
    const container = document.getElementById("admin-audit-log");
    if (!rows.length) {
      container.textContent = "No admin activity has been recorded yet.";
      return;
    }
    container.innerHTML = rows.map((row) => `
      <p class="rounded-lg border border-slate-100 p-3">
        <span class="font-semibold capitalize">${escapeHtml(row.action)}</span>
        <span> · ${new Date(row.created_at).toLocaleString()}</span>
        <span> · Submission ${escapeHtml(row.submission_id)}</span>
        ${row.reason ? `<span> · ${escapeHtml(row.reason)}</span>` : ""}
      </p>
    `).join("");
  }

  async function loadAdminDashboard() {
    const panel = document.getElementById("admin-dashboard-state");
    const body = document.getElementById("admin-dashboard-body");
    if (!currentUser) {
      body.classList.add("hidden");
      setDashboardMessage(panel, "Sign in with an admin account to review submitted properties.", false);
      const button = document.createElement("button");
      button.className = "mt-4 rounded-xl bg-rose-600 px-5 py-3 text-sm font-bold text-white hover:bg-rose-700";
      button.textContent = "Admin sign in";
      button.addEventListener("click", openSignIn);
      panel.appendChild(button);
      return;
    }
    if (!currentUserIsAdmin) {
      body.classList.add("hidden");
      setDashboardMessage(
        panel,
        adminRoleError
          ? `Unable to verify admin access: ${adminRoleError}`
          : "Access denied. This account does not have the admin role.",
        true
      );
      return;
    }

    panel.innerHTML = "";
    body.classList.remove("hidden");
    const rows = document.getElementById("admin-submissions");
    rows.innerHTML = '<tr><td colspan="3" class="py-8 text-center text-sm text-slate-500">Loading submissions…</td></tr>';
    try {
      const submissions = await requestAdminApi("/api/admin/submissions?status=all");
      document.getElementById("admin-total-count").textContent = String(submissions.length);
      document.getElementById("admin-pending-count").textContent = String(submissions.filter((row) => row.status === "pending").length);
      document.getElementById("admin-reviewed-count").textContent = String(submissions.filter((row) => row.status !== "pending").length);
      const visibleSubmissions = adminStatusFilter === "all"
        ? submissions
        : submissions.filter((row) => row.status === adminStatusFilter);
      rows.innerHTML = "";
      if (!visibleSubmissions.length) {
        rows.innerHTML = `<tr><td colspan="3" class="py-8 text-center text-sm text-slate-500">No ${escapeHtml(adminStatusFilter === "all" ? "" : `${adminStatusFilter} `)}submissions found.</td></tr>`;
      } else {
        visibleSubmissions.forEach((row) => rows.appendChild(createAdminSubmissionRow(row)));
      }
      const audit = await requestAdminApi("/api/admin/audit");
      renderAdminAuditRows(audit);
    } catch (error) {
      console.error("Unable to load admin dashboard", error);
      setDashboardMessage(panel, error.message || "Unable to load admin data.", true);
      rows.innerHTML = '<tr><td colspan="3" class="py-8 text-center text-sm text-rose-700">Unable to load submissions.</td></tr>';
    }
  }

  async function refreshDashboard() {
    if (document.querySelector("[data-user-dashboard]")) await loadUserDashboard();
    if (document.querySelector("[data-admin-dashboard]")) await loadAdminDashboard();
  }

  function updateAccountButtons() {
    document.querySelectorAll("[data-admin-dashboard-link]").forEach((link) => {
      link.classList.toggle("hidden", !(currentUserIsAdmin && serverAdminSession));
    });

    document.querySelectorAll("button").forEach((button) => {
      if (button.getAttribute("onclick") !== "openModal('auth-modal')") return;
      const label = button.querySelector("span");
      if (label) label.textContent = currentUser ? "My Dashboard" : "Login / Sign Up";
      button.onclick = () => {
        if (currentUser) {
          window.location.href = "user-dashboard.html";
        } else if (typeof window.openModal === "function") {
          authMode = "signin";
          ensureAuthModal();
          updateAuthMode();
          window.openModal("auth-modal");
        }
      };
    });
  }

  async function signOut() {
    if (!client) return;
    const { error } = await client.auth.signOut();
    if (error) {
      console.error("Sign out failed", error);
      window.showToast?.(error.message || "Unable to sign out.");
      return;
    }
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Unable to clear the server session.");
    } catch (error) {
      console.error("Unable to clear server authentication cookie", error);
    }
    currentUser = null;
    currentUserIsAdmin = false;
    serverAdminSession = false;
    adminRoleError = null;
    writeLocalFavorites([]);
    if (typeof window.updateFavoriteUI === "function") window.updateFavoriteUI();
    updateAccountButtons();
    await refreshDashboard();
  }

  function openAdminPropertyForm(row = null) {
    const form = document.getElementById("admin-property-form");
    form.reset();
    form.dataset.submissionId = row?.id || "";
    document.getElementById("admin-property-form-title").textContent = row
      ? "Edit property submission"
      : "Create and publish a post";
    form.querySelector('button[type="submit"]').textContent = row
      ? "Save changes"
      : "Publish post";
    if (row) {
      for (const field of form.elements) {
        if (field.name && Object.hasOwn(row, field.name)) {
          field.value = row[field.name] ?? "";
        }
      }
    }
    setAdminFormMessage("");
    form.classList.remove("hidden");
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function handleAdminAction(action, id) {
    if (action === "edit") {
      const row = await requestAdminApi(`/api/admin/submissions/${encodeURIComponent(id)}`);
      openAdminPropertyForm(row);
      return;
    }
    if (action === "delete" && !window.confirm("Permanently delete this submission? This action cannot be undone.")) {
      return;
    }
    if (action === "archive" && !window.confirm("Unpublish and archive this post?")) {
      return;
    }

    let path = `/api/admin/submissions/${encodeURIComponent(id)}`;
    let method = "POST";
    let body;
    if (action === "reject") {
      const reason = window.prompt("Optional rejection reason:", "");
      if (reason === null) return;
      path += "/reject";
      body = { reason };
    } else if (action === "approve") {
      path += "/approve";
    } else if (action === "archive") {
      path = `/api/admin/posts/${encodeURIComponent(id)}/archive`;
    } else if (action === "delete") {
      method = "DELETE";
    } else {
      throw new Error("Unsupported admin action.");
    }

    await requestAdminApi(path, {
      method,
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    window.showToast?.(
      action === "approve"
        ? "Property approved and published."
        : action === "reject"
        ? "Property rejected."
        : action === "archive"
        ? "Post unpublished and archived."
        : "Submission deleted."
    );
    await loadAdminDashboard();
  }

  document.addEventListener("DOMContentLoaded", async () => {
    ensureAuthModal();
    updateAccountButtons();

    document.querySelectorAll("[data-sign-out]").forEach((button) => {
      button.addEventListener("click", signOut);
    });
    const adminTable = document.getElementById("admin-submissions");
    if (adminTable) {
      adminTable.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-admin-action]");
        if (!button) return;
        button.disabled = true;
        try {
          await handleAdminAction(
            button.dataset.adminAction,
            button.dataset.submissionId
          );
        } catch (error) {
          console.error("Unable to process admin property action", error);
          window.showToast?.(error.message || "Unable to complete admin action.");
        } finally {
          if (button.isConnected) button.disabled = false;
        }
      });
    }

    document.querySelectorAll("[data-admin-status]").forEach((button) => {
      button.addEventListener("click", async () => {
        adminStatusFilter = button.dataset.adminStatus;
        await loadAdminDashboard();
      });
    });

    const adminPropertyForm = document.getElementById("admin-property-form");
    if (adminPropertyForm) {
      document.getElementById("admin-new-post").addEventListener("click", () => {
        openAdminPropertyForm();
      });
      document.getElementById("admin-cancel-edit").addEventListener("click", () => {
        adminPropertyForm.classList.add("hidden");
        adminPropertyForm.reset();
      });
      adminPropertyForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const submitButton = adminPropertyForm.querySelector('button[type="submit"]');
        submitButton.disabled = true;
        setAdminFormMessage("Saving…");
        const fields = Object.fromEntries(new FormData(adminPropertyForm).entries());
        fields.price = Number(fields.price);
        const id = adminPropertyForm.dataset.submissionId;
        try {
          await requestAdminApi(
            id
              ? `/api/admin/submissions/${encodeURIComponent(id)}`
              : "/api/admin/posts",
            {
              method: id ? "PATCH" : "POST",
              body: JSON.stringify(fields)
            }
          );
          window.showToast?.(id ? "Property updated." : "Post published.");
          adminPropertyForm.reset();
          adminPropertyForm.dataset.submissionId = "";
          adminPropertyForm.classList.add("hidden");
          await loadAdminDashboard();
        } catch (error) {
          console.error("Unable to save admin property", error);
          setAdminFormMessage(error.message || "Unable to save this property.", true);
        } finally {
          submitButton.disabled = false;
        }
      });
    }

    if (client) {
      const { data, error } = await client.auth.getSession();
      if (error) {
        console.error("Unable to read auth session", error);
      } else {
        currentUser = data.session?.user || null;
        if (currentUser) {
          try {
            await checkAdminRole();
            await syncAdminSessionCookie(data.session);
            await syncFavoritesToAccount();
          } catch (syncError) {
            console.error("Unable to initialize account data", syncError);
            window.showToast?.("Could not load your account data. Please refresh and try again.");
          }
        }
      }
      client.auth.onAuthStateChange((_event, session) => {
        currentUser = session?.user || null;
        currentUserIsAdmin = false;
        serverAdminSession = false;
        adminRoleError = null;
        updateAccountButtons();
        window.setTimeout(async () => {
          if (currentUser) {
            try {
              await checkAdminRole();
              await syncAdminSessionCookie(session);
              await syncFavoritesToAccount();
            } catch (error) {
              console.error("Unable to initialize account data", error);
            }
          } else {
            try {
              await syncAdminSessionCookie(null);
            } catch (error) {
              console.error("Unable to clear the admin browser session", error);
            }
          }
          await refreshDashboard();
        }, 0);
      });
    }

    updateAccountButtons();
    await refreshDashboard();
  });

  window.USSAccount = {
    getCurrentUser: () => currentUser,
    getAccessToken,
    isSignedIn,
    signOut,
    syncFavorite
  };
})();
