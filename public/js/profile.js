(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const pageMessage = $("#pageMessage");
  let currentUser = null;

  async function api(url, options = {}) {
    const response = await fetch(url, { credentials: "same-origin", ...options });
    const type = response.headers.get("content-type") || "";
    const data = type.includes("application/json") ? await response.json() : {};
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }

  function message(text, isError = false) {
    pageMessage.textContent = text;
    pageMessage.classList.toggle("error", isError);
  }

  function avatar(target, path, name) {
    const element = $(target);
    if (!element) return;
    element.replaceChildren();
    if (path) {
      const img = document.createElement("img");
      img.src = path;
      img.alt = `${name || "Member"} profile photo`;
      element.append(img);
    } else {
      element.textContent = (name || "VC").trim().slice(0, 2).toUpperCase();
    }
  }

  async function loadProfile() {
    const data = await api("/api/profile");
    currentUser = data.user;
    const user = data.user;
    $("#profileDisplayName").textContent = user.name || "VillageConnect member";
    $("#profileUsername").textContent = user.username ? `@${user.username}` : "";
    $("#profileLocation").textContent = user.location || "Location not added";
    $("#profileRole").textContent = (user.role || "member").replace(/^./, c => c.toUpperCase());
    $("#profileBio").textContent = user.bio || "Add a short introduction about yourself.";
    $("#profileJoined").textContent = user.created_at ? `Member since ${new Date(`${user.created_at} UTC`).toLocaleDateString()}` : "VillageConnect member";
    $("#profilePostCount").textContent = data.stats?.posts ?? 0;
    $("#profileGroupCount").textContent = data.stats?.groups ?? 0;
    $("#profileReportCount").textContent = data.stats?.reports ?? 0;
    $("#profileEmail").textContent = user.email || "Not available";
    $("#profileForm [name=name]").value = user.name || "";
    $("#profileForm [name=username]").value = user.username || "";
    $("#profileForm [name=location]").value = user.location || "";
    $("#profileForm [name=bio]").value = user.bio || "";
    $("#profileAvatarInput").value = "";
    avatar("#profileAvatarLarge", user.avatar_path, user.name);
    avatar("#profileAvatarPreview", user.avatar_path, user.name);
    $("#accountStatus").textContent = "Signed in";
  }

  $("#profileAvatarInput").addEventListener("change", event => {
    const file = event.target.files?.[0];
    if (!file) return;
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type) || file.size > 3 * 1024 * 1024) {
      message("Choose a JPG, PNG or WEBP image under 3 MB.", true);
      event.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const preview = $("#profileAvatarPreview");
      preview.replaceChildren();
      const img = document.createElement("img");
      img.src = reader.result;
      img.alt = "Selected profile photo preview";
      preview.append(img);
    };
    reader.readAsDataURL(file);
  });

  $("#profileForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#saveProfileButton");
    button.disabled = true;
    button.textContent = "Saving…";
    try {
      const data = await api("/api/profile", { method: "PUT", body: new FormData(event.currentTarget) });
      currentUser = data.user;
      await loadProfile();
      message("Your profile has been updated successfully.");
    } catch (error) {
      message(error.message, true);
    } finally {
      button.disabled = false;
      button.textContent = "Save changes";
    }
  });

  $("#passwordForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    if (values.newPassword !== values.confirmPassword) {
      message("New password and confirmation do not match.", true);
      return;
    }
    const button = $("#changePasswordButton");
    button.disabled = true;
    button.textContent = "Updating…";
    try {
      await api("/api/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: values.currentPassword, newPassword: values.newPassword })
      });
      form.reset();
      message("Password changed successfully. Your account remains signed in.");
    } catch (error) {
      message(error.message, true);
    } finally {
      button.disabled = false;
      button.textContent = "Update password";
    }
  });

  $("#logoutButton").addEventListener("click", async () => {
    const button = $("#logoutButton");
    button.disabled = true;
    try {
      await api("/api/auth/logout", { method: "POST" });
      window.location.href = "/";
    } catch (error) {
      message(error.message, true);
      button.disabled = false;
    }
  });

  async function init() {
    try {
      const session = await api("/api/me");
      if (!session.user) throw new Error("not signed in");
      $("#loginRequired").classList.add("hidden");
      $("#profileContent").classList.remove("hidden");
      await loadProfile();
    } catch (_error) {
      $("#accountStatus").textContent = "Not signed in";
      $("#profileContent").classList.add("hidden");
      $("#loginRequired").classList.remove("hidden");
      $("#logoutButton").classList.add("hidden");
    }
  }

  init();
})();
