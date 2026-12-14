const $ = (selector, root=document) => root.querySelector(selector);
let me = null;
let socket = null;
let groups = [];
let activeGroup = null;
let activeRoom = "village";
let toastTimer = null;

async function api(url, options={}) {
  const response = await fetch(url, {credentials:"same-origin", ...options});
  const type = response.headers.get("content-type") || "";
  const data = type.includes("application/json") ? await response.json() : {};
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function toast(message) {
  const node = $("#chatToast"); node.textContent = message; node.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove("show"), 2800);
}
function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
function setComposer(enabled) {
  $("#messageForm input").disabled = !enabled;
  $("#messageForm button").disabled = !enabled;
  $("#messageForm input").placeholder = enabled ? "Write a message…" : "Sign in or join a group to send messages";
}
function updateHeader() {
  const isGroup = !!activeGroup;
  $("#roomIcon").textContent = isGroup ? "◎" : "#";
  $("#roomTitle").textContent = isGroup ? activeGroup.name : "village-general";
  $("#roomSubtitle").textContent = isGroup ? `${activeGroup.member_count} members · Created by ${activeGroup.creator}` : "Public village conversation · All signed-in members";
  $("#villageRoomButton").classList.toggle("active", !isGroup);
  $("#membersButton").classList.toggle("hidden", !isGroup);
  $("#leaveGroupButton").classList.toggle("hidden", !isGroup || activeGroup.created_by === me?.id);
  setComposer(!!me && (!isGroup || !!activeGroup.joined));
}
function renderMessage(message) {
  const list = $("#messageList");
  const empty = list.querySelector(".empty"); if (empty) empty.remove();
  const item = document.createElement("article");
  item.className = "message" + (me && message.user_id === me.id ? " mine" : "");
  const author = document.createElement("b"); author.textContent = message.name || "Village member";
  const body = document.createElement("span"); body.textContent = message.body || "";
  const time = document.createElement("small");
  const date = new Date(message.created_at); time.textContent = Number.isNaN(date.getTime()) ? "" : date.toLocaleString([], {hour:"2-digit", minute:"2-digit", day:"numeric", month:"short"});
  item.append(author, body, time); list.append(item); list.scrollTop = list.scrollHeight;
}
function showEmpty(text) { $("#messageList").innerHTML = `<div class="empty">${escapeText(text)}</div>`; }
async function loadMessages() {
  if (!me) { showEmpty("Log in to join the conversation."); return; }
  try {
    const data = activeGroup ? await api(`/api/groups/${activeGroup.id}/messages`) : await api("/api/chat/history?room=village");
    $("#messageList").innerHTML = "";
    if (!data.messages.length) showEmpty("No messages yet. Start the conversation.");
    else data.messages.forEach(renderMessage);
    if (socket?.connected && activeGroup) socket.emit("join-room", `group-${activeGroup.id}`);
  } catch (error) { showEmpty(error.message); }
}
function connectSocket() {
  if (!me || socket) return;

  if (typeof window.io !== "function") {
    console.error("Socket.IO client library is not loaded.");
    $("#connectionStatus").textContent = "Chat unavailable";
    return;
  }

  socket = window.io({ withCredentials: true });
  socket.on("connect", () => { $("#connectionStatus").textContent = "Live · connected"; loadMessages(); });
  socket.on("disconnect", () => { $("#connectionStatus").textContent = "Reconnecting…"; });
  socket.on("connect_error", () => { $("#connectionStatus").textContent = "Connection unavailable"; });
  socket.on("chat-message", message => {
    const expectedRoom = activeGroup ? `group-${activeGroup.id}` : "village";
    if (message.room === expectedRoom) renderMessage(message);
  });
}
function renderGroups() {
  const host = $("#groupList");
  if (!me) { host.innerHTML = '<div class="empty">Sign in to view groups.</div>'; return; }
  if (!groups.length) { host.innerHTML = '<div class="empty">No groups yet. Create the first one.</div>'; return; }
  host.innerHTML = groups.map(group => {
    const selected = activeGroup?.id === group.id;
    const actions = group.joined
      ? (group.created_by === me.id || me.role === "admin" ? `<button class="text-button delete-group" data-id="${group.id}" type="button">Delete</button>` : "")
      : `<button class="button button-primary join-group" data-id="${group.id}" type="button">Join</button>`;
    return `<div class="chat-group-item${selected ? " selected" : ""}"><button class="chat-group-open" data-id="${group.id}" type="button"><b>${escapeText(group.name)}</b><small>${escapeText(group.description || "Village discussion group")}</small><span>${group.member_count} members · ${group.joined ? "Joined" : "Open group"}</span></button><div class="group-item-actions">${actions}</div></div>`;
  }).join("");
  host.querySelectorAll(".chat-group-open").forEach(button => button.addEventListener("click", () => {
    const group = groups.find(item => item.id === Number(button.dataset.id));
    if (group?.joined) selectGroup(group); else toast("Join this group before opening its chat.");
  }));
  host.querySelectorAll(".join-group").forEach(button => button.addEventListener("click", async () => {
    try { await api(`/api/groups/${button.dataset.id}/join`, {method:"POST"}); await loadGroups(); const joined = groups.find(item => item.id === Number(button.dataset.id)); if (joined) selectGroup(joined); toast("You joined the group."); }
    catch (error) { toast(error.message); }
  }));
  host.querySelectorAll(".delete-group").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("Delete this group and its message history? This cannot be undone.")) return;
    try { await api(`/api/groups/${button.dataset.id}`, {method:"DELETE"}); if (activeGroup?.id === Number(button.dataset.id)) selectVillageRoom(); await loadGroups(); toast("Group deleted."); }
    catch (error) { toast(error.message); }
  }));
}
async function loadGroups() {
  if (!me) { groups = []; renderGroups(); $("#createGroupForm").classList.add("hidden"); return; }
  $("#createGroupForm").classList.remove("hidden");
  try {
    const data = await api("/api/groups"); groups = data.groups; renderGroups();
    if (activeGroup) {
      const updated = groups.find(group => group.id === activeGroup.id && group.joined);
      if (updated) { activeGroup = updated; updateHeader(); }
      else selectVillageRoom();
    }
  } catch (error) { $("#groupList").innerHTML = `<div class="empty">${escapeText(error.message)}</div>`; }
}
async function selectGroup(group) {
  if (!me) return;
  activeGroup = group; activeRoom = `group-${group.id}`; updateHeader(); renderGroups();
  showEmpty("Loading group messages…"); await loadMessages();
  if (socket?.connected) socket.emit("join-room", activeRoom);
}
function selectVillageRoom() {
  activeGroup = null; activeRoom = "village"; updateHeader(); renderGroups();
  if (socket?.connected) socket.emit("join-room", "village");
  loadMessages();
}
async function showMembers() {
  if (!activeGroup) return;
  try {
    const data = await api(`/api/groups/${activeGroup.id}/members`);
    $("#membersList").innerHTML = data.members.map(member => `<div class="member-row"><b>${escapeText(member.name)}</b><span>${member.role === "owner" ? "Group owner" : "Member"}</span></div>`).join("");
    $("#membersPanel").classList.remove("hidden");
  } catch (error) { toast(error.message); }
}
async function init() {
  try {
    const data = await api("/api/me"); me = data.user || null;
  } catch { me = null; }
  $("#chatUser").textContent = me ? `Signed in as ${me.name}` : "Not signed in";
  $("#loginButton").classList.toggle("hidden", !!me);
  $("#logoutButton").classList.toggle("hidden", !me);
  $("#signedOutNotice").classList.toggle("hidden", !!me);
  if (me) {
    $("#createGroupForm").classList.remove("hidden");
    connectSocket(); await Promise.all([loadGroups(), loadMessages()]);
  } else {
    $("#createGroupForm").classList.add("hidden");
    $("#connectionStatus").textContent = "Sign in required";
    setComposer(false); showEmpty("Log in to join the village conversation."); renderGroups();
  }
  updateHeader();
}

$("#villageRoomButton").addEventListener("click", selectVillageRoom);
$("#refreshGroups").addEventListener("click", loadGroups);
$("#createGroupForm").addEventListener("submit", async event => {
  event.preventDefault(); if (!me) return;
  try {
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    const result = await api("/api/groups", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
    event.currentTarget.reset(); await loadGroups(); const created = groups.find(group => group.id === result.id); if (created) selectGroup(created); toast("Group created.");
  } catch (error) { toast(error.message); }
});
$("#messageForm").addEventListener("submit", event => {
  event.preventDefault(); const input = $("input", event.currentTarget); const body = input.value.trim();
  if (!body || !socket?.connected || !me) return;
  socket.emit("chat-message", {room:activeRoom, body}); input.value = "";
});
$("#membersButton").addEventListener("click", showMembers);
$("#closeMembers").addEventListener("click", () => $("#membersPanel").classList.add("hidden"));
$("#leaveGroupButton").addEventListener("click", async () => {
  if (!activeGroup) return;
  try { await api(`/api/groups/${activeGroup.id}/leave`, {method:"POST"}); toast("You left the group."); selectVillageRoom(); await loadGroups(); }
  catch (error) { toast(error.message); }
});
$("#loginButton").addEventListener("click", () => { window.location.href = "/?login=1"; });
$("#logoutButton").addEventListener("click", async () => {
  try { await api("/api/auth/logout", {method:"POST"}); socket?.disconnect(); socket = null; me = null; activeGroup = null; await init(); toast("You have logged out."); }
  catch (error) { toast(error.message); }
});
init();
