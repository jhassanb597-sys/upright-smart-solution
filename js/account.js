(function () {
  const FAVORITES_STORAGE_KEY = "karachi_estates_favorites_v1";
  const client = window.ussSupabaseClient;
  let currentUser = null;
  let currentUserIsAdmin = false;
  let adminRoleError = null;
  let authMode = "signin";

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
      setAuthMessage("Authentication is not configured. Add the Supabase publishable key in js/supabase-config.js.", true);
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
    const { data, error } = await client
      .schema("property_review_private")
      .rpc("is_property_admin");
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
      <thead><tr class="border-b text-xs uppercase text-slate-500"><th class="py-3 pr-4">Property</th><th class="py-3 pr-4">Area</th><th class="py-3 pr-4">Submitted</th><th class="py-3">Status</th></tr></thead>
      <tbody>${rows.map((row) => `
        <tr${row.status === "pending" ? ` data-edit-id="${row.id}"` : ""} class="border-b border-slate-100">
          <td class="py-3 pr-4 font-semibold">${escapeHtml(row.title)}</td>
          <td class="py-3 pr-4">${escapeHtml(row.area)}</td>
          <td class="py-3 pr-4">${new Date(row.created_at).toLocaleDateString()}</td>
          <td class="py-3 capitalize">${escapeHtml(row.status)}</td>
        </tr>`
      ).join("")}</tbody>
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
        .select("id,title,purpose,property_type,area,price,size,contact_number,status,created_at")
        .eq("submitted_by", currentUser.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      document.getElementById("dashboard-submission-count").textContent = String(submissions.length);
      document.getElementById("dashboard-submissions").innerHTML = renderSubmissionRows(submissions);
      document.querySelectorAll("#dashboard-submissions tr[data-edit-id]").forEach((tr) => {
        tr.addEventListener("click", () => {
          const id = tr.getAttribute("data-edit-id");
          const rowData = (submissions || []).find((row) => row.id === id);
          if (!rowData || rowData.status !== "pending") return;
          const form = document.getElementById("add-property-form");
          if (!form) return;
          form.setAttribute("data-edit-id", id);
          const inputs = form.querySelectorAll("input:not(#property-area)");
          const selects = form.querySelectorAll("select");
          if (inputs[0]) inputs[0].value = rowData.title || "";
          if (selects[0]) selects[0].value = rowData.purpose === "sell" ? "Sell" : "Rent Out";
          if (selects[1]) selects[1].value = rowData.property_type || "Bungalow / House";
          const areaInput = form.querySelector("#property-area");
          if (areaInput) areaInput.value = rowData.area || "";
          if (inputs[1]) inputs[1].value = rowData.price || "";
          if (inputs[2]) inputs[2].value = rowData.size || "";
          if (inputs[3]) inputs[3].value = rowData.contact_number || "";
          const submitButton = form.querySelector('button[type="submit"]');
          if (submitButton) submitButton.textContent = "Update Submission";
          if (typeof window.openModal === "function") window.openModal("add-property-modal");
        });
      });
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
    const details = [row.property_type, row.area, purpose, row.price, row.size, row.contact_number]
      .map(escapeHtml)
      .join(" · ");
    const statusClass = row.status === "approved"
      ? "bg-emerald-50 text-emerald-700"
      : row.status === "rejected"
      ? "bg-rose-50 text-rose-700"
      : "bg-amber-50 text-amber-700";
    tr.innerHTML = `
      <td class="py-4 pr-4">
        <p class="font-bold text-slate-900">${escapeHtml(row.title)}</p>
        <p class="mt-1 text-xs text-slate-500">${details}</p>
        <p class="mt-1 text-xs text-slate-400">Submitted ${new Date(row.created_at).toLocaleString()}</p>
        ${row.admin_note ? `<p class="mt-2 text-xs text-slate-600">Note: ${escapeHtml(row.admin_note)}</p>` : ""}
      </td>
      <td class="py-4 pr-4"><span class="rounded-full px-2.5 py-1 text-xs font-bold capitalize ${statusClass}">${escapeHtml(row.status)}</span></td>
      <td class="py-4">
        ${row.status === "pending" ? `<textarea data-admin-note="${escapeHtml(row.id)}" maxlength="500" rows="2" placeholder="Optional note for this review" class="mb-2 w-full rounded-lg border border-slate-300 p-2 text-xs"></textarea>
          <div class="flex gap-2">
            <button type="button" data-review-id="${escapeHtml(row.id)}" data-review-status="approved" class="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700">Approve</button>
            <button type="button" data-review-id="${escapeHtml(row.id)}" data-review-status="rejected" class="rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-700">Reject</button>
          </div>` : "Reviewed"}
      </td>`;
    return tr;
  }

  async function reviewSubmission(id, status, note) {
    // Reviews go through the admin_review_property_submission SECURITY DEFINER RPC.
    // The authenticated role has no UPDATE privilege on review columns by design,
    // so they must be set via this RPC. The function checks admin membership
    // and enforces valid status values (approved / rejected).
    const { error } = await client.rpc("admin_review_property_submission", {
      p_submission_id: id,
      p_status: status,
      p_admin_note: note || null
    });
    if (error) throw error;
    await loadAdminDashboard();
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
    try {
      const { data: submissions, error } = await client
        .from("property_submissions")
        .select("id,submitted_by,title,purpose,property_type,area,price,size,contact_number,status,admin_note,created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      document.getElementById("admin-total-count").textContent = String(submissions.length);
      document.getElementById("admin-pending-count").textContent = String(submissions.filter((row) => row.status === "pending").length);
      document.getElementById("admin-reviewed-count").textContent = String(submissions.filter((row) => row.status !== "pending").length);
      const rows = document.getElementById("admin-submissions");
      rows.innerHTML = "";
      if (!submissions.length) {
        rows.innerHTML = '<tr><td colspan="3" class="py-8 text-center text-sm text-slate-500">No property submissions yet.</td></tr>';
      } else {
        submissions.forEach((row) => rows.appendChild(createAdminSubmissionRow(row)));
      }
    } catch (error) {
      console.error("Unable to load admin dashboard", error);
      body.classList.add("hidden");
      setDashboardMessage(panel, error.message || "Unable to load admin data.", true);
    }
  }

  async function refreshDashboard() {
    if (document.querySelector("[data-user-dashboard]")) await loadUserDashboard();
    if (document.querySelector("[data-admin-dashboard]")) await loadAdminDashboard();
  }

  function updateAccountButtons() {
    const adminLink = document.getElementById("admin-dashboard-link");
    if (adminLink) adminLink.classList.toggle("hidden", !currentUserIsAdmin);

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
    currentUser = null;
    currentUserIsAdmin = false;
    adminRoleError = null;
    writeLocalFavorites([]);
    if (typeof window.updateFavoriteUI === "function") window.updateFavoriteUI();
    updateAccountButtons();
    await refreshDashboard();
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
        const button = event.target.closest("[data-review-id]");
        if (!button) return;
        button.disabled = true;
        try {
          const note = document.querySelector(`[data-admin-note="${button.dataset.reviewId}"]`)?.value.trim() || "";
          await reviewSubmission(button.dataset.reviewId, button.dataset.reviewStatus, note);
        } catch (error) {
          console.error("Unable to review property submission", error);
          window.showToast?.(error.message || "Unable to update submission.");
        } finally {
          button.disabled = false;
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
        adminRoleError = null;
        updateAccountButtons();
        window.setTimeout(async () => {
          if (currentUser) {
            try {
              await checkAdminRole();
              await syncFavoritesToAccount();
            } catch (error) {
              console.error("Unable to initialize account data", error);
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
    isSignedIn,
    signOut,
    syncFavorite,
    openSignIn,
    refreshDashboard
  };
})();
