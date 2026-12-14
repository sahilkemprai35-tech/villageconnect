const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
let me = null, socket = null, authMode = "login", activeGroup = null, groupsCache = [], profileTargetId = null;
const translations = {
  en:{feed:"Community",reports:"Report an issue",events:"Events",chat:"Village chat",wiki:"Village wiki",profile:"My profile",latest:"Latest from the village"},
  hi:{feed:"समुदाय",reports:"समस्या बताएं",events:"कार्यक्रम",chat:"गांव की चैट",wiki:"गांव का ज्ञान",profile:"मेरी प्रोफ़ाइल",latest:"गांव की ताज़ा खबरें"},
  as:{feed:"সমাজ",reports:"সমস্যা জনাওক",events:"অনুষ্ঠান",chat:"গাঁৱৰ আড্ডা",wiki:"গাঁৱৰ তথ্য",profile:"মোৰ প্ৰ'ফাইল",latest:"গাঁৱৰ শেহতীয়া খবৰ"}
};
function toast(msg){const el=$("#toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2800)}
async function api(url, options={}) {
  const res=await fetch(url,{credentials:"same-origin",...options});
  const type=res.headers.get("content-type")||"";
  const data=type.includes("application/json")?await res.json():{};
  if(!res.ok) throw new Error(data.error||`Request failed (${res.status})`);
  return data;
}
function formData(form){return new FormData(form)}
function showView(name){
  $$(".view").forEach(v=>v.classList.toggle("active",v.id===`view-${name}`));
  $$(".nav-link").forEach(b=>b.classList.toggle("active",b.dataset.view===name));
  if(name==="chat") { loadChat(); loadGroups(); } if(name==="reports") loadReports();
  if(name==="events") loadEvents(); if(name==="wiki") loadWiki(); if(name==="profile") loadProfile(profileTargetId);
  window.scrollTo({top:0,behavior:"smooth"});
}
$$("[data-view]").forEach(b=>b.addEventListener("click",()=>{if(b.dataset.view==="profile")profileTargetId=null;showView(b.dataset.view)}));
$("#authButton").onclick=()=>openAuth();
$("#closeModal").addEventListener("click",()=>$("#authModal").classList.add("hidden"));
function openAuth(mode="login"){authMode=mode;$("#authModal").classList.remove("hidden");setAuthMode(mode)}
function setAuthMode(mode){
  authMode=mode;
  $$('[data-auth]').forEach(b=>b.classList.toggle('active',b.dataset.auth===mode));
  $('#nameField').classList.toggle('hidden',mode!=='register');
  $('#usernameField').classList.toggle('hidden',mode!=='register');
  $('#nameField input').required=mode==='register';
  $('#usernameField input').required=mode==='register';
  $('#identifierLabel').textContent=mode==='register'?'Email address':'Email or username';
  const identifier=$('#authForm [name=identifier]');
  identifier.type=mode==='register'?'email':'text';
  identifier.autocomplete=mode==='register'?'email':'username';
  identifier.placeholder=mode==='register'?'you@example.com':'Email or username';
  $('#authTitle').textContent=mode==='register'?'Create your community account':'Welcome back';
}
$$("[data-auth]").forEach(b=>b.addEventListener("click",()=>setAuthMode(b.dataset.auth)));

$("#authForm").addEventListener("submit", async e => {
  e.preventDefault();

  const form = e.currentTarget;
  const fd = Object.fromEntries(new FormData(form));

  try {
    const payload = authMode === "login"
      ? { identifier: fd.identifier, password: fd.password }
      : {
          name: fd.name,
          username: fd.username,
          email: fd.identifier,
          password: fd.password
        };

    const data = await api(`/api/auth/${authMode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    me = data.user;
    $("#authModal").classList.add("hidden");

    form.reset();
    updateAuth();
    toast("Welcome to VillageConnect!");

    await loadFeed();
    connectChat();
    loadGroups();

  } catch (err) {
    console.error("Authentication error:", err);
    toast(err.message);
  }
});

function updateAuth(){
  $("#authButton").textContent=me?`${me.name} · Account`:"Login / Join";
  $("#authButton").onclick=me?()=>{profileTargetId=null;showView('profile')}:()=>openAuth();
  $("#postComposer").classList.toggle("hidden",!me);
  $("#reportForm").classList.toggle("hidden",!me);
  $("#wikiForm").classList.toggle("hidden",!me);
  $$(".staff-only").forEach(el=>el.classList.toggle("hidden",!me||!["admin","moderator"].includes(me.role)));
  $("#adminNav").classList.toggle("hidden",!me||me.role!=="admin");
  $("#profileNav").classList.toggle("hidden",!me);
  $("#chatForm input").disabled=!me;$("#chatForm button").disabled=!me;
  $("#chatStatus").textContent=me?"Connected as "+me.name:"Sign in to chat";
}
function avatarMarkup(path,name,classes="avatar"){
  if(path) return `<img class="${classes} avatar-image" src="${esc(path)}" alt="${esc(name)} profile photo">`;
  return `<div class="${classes}">${esc((name||"VC").slice(0,2).toUpperCase())}</div>`;
}
function paintProfileAvatar(target,path,name,large=false){
  const el=$(target);if(!el)return;
  el.innerHTML=path?`<img src="${esc(path)}" alt="Profile photo">`:esc((name||"VC").slice(0,2).toUpperCase());
}
async function loadProfile(targetId=null){
  if(!targetId&&!me){openAuth();showView("feed");return}
  try{
    const d=await api(targetId?`/api/profile/${targetId}`:"/api/profile");
    const viewingOwn=!targetId||(me&&Number(targetId)===me.id);
    if(viewingOwn)me=d.user;
    $("#profilePageTitle").textContent=viewingOwn?"My profile":`${d.user.name}'s profile`;
    $("#profilePageSubtitle").textContent=viewingOwn?"Manage how neighbours see you on VillageConnect.":"Community member profile";
    $("#profileForm").classList.toggle("hidden",!viewingOwn);
    $("#passwordForm").classList.toggle("hidden",!viewingOwn);
    $("#profileDisplayName").textContent=d.user.name;
    $("#profileUsername").textContent=d.user.username?`@${d.user.username}`:"";
    $("#profileLocation").textContent=d.user.location||"";
    $("#profileRole").textContent=d.user.role.charAt(0).toUpperCase()+d.user.role.slice(1);
    $("#profileBio").textContent=d.user.bio||"Add a short introduction about yourself.";
    $("#profileJoined").textContent=`Member since ${new Date(d.user.created_at+" UTC").toLocaleDateString()}`;
    $("#profilePostCount").textContent=d.stats.posts;
    $("#profileGroupCount").textContent=d.stats.groups;
    $("#profileReportStat").classList.toggle("hidden",d.stats.reports===undefined);
    if(d.stats.reports!==undefined)$("#profileReportCount").textContent=d.stats.reports;
    if(viewingOwn){
      $("#profileForm [name=name]").value=me.name;
      $("#profileForm [name=username]").value=me.username||"";
      $("#profileForm [name=location]").value=me.location||"";
      $("#profileForm [name=bio]").value=me.bio||"";
      $("#profileEmail").textContent=me.email||"";
      $("#profileAvatarInput").value="";
      paintProfileAvatar("#profileAvatarPreview",me.avatar_path,me.name);
    }
    paintProfileAvatar("#profileAvatarLarge",d.user.avatar_path,d.user.name);
  }catch(e){toast(e.message)}
}
$("#profileAvatarInput").addEventListener("change",e=>{
  const file=e.target.files[0];if(!file)return;
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>3*1024*1024){toast("Choose a JPG, PNG or WEBP image under 3 MB.");e.target.value="";return}
  const reader=new FileReader();reader.onload=()=>{$("#profileAvatarPreview").innerHTML=`<img src="${reader.result}" alt="Profile photo preview">`};reader.readAsDataURL(file);
});
$("#profileForm").addEventListener("submit",async e=>{
  e.preventDefault();
  try{
    const d=await api("/api/profile",{method:"PUT",body:formData(e.currentTarget)});
    me=d.user;updateAuth();
    if(socket){socket.disconnect();socket=null;}
    connectChat();await Promise.all([loadProfile(),loadFeed()]);toast("Your profile has been updated.");
  }catch(err){toast(err.message)}
});

$('#passwordForm').addEventListener('submit', async e => {
  e.preventDefault();

  const form = e.currentTarget;
  const data = Object.fromEntries(new FormData(form));

  if (data.newPassword !== data.confirmPassword) {
    toast('New password and confirmation do not match.');
    return;
  }

  try {
    await api('/api/account/password', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        currentPassword: data.currentPassword,
        newPassword: data.newPassword
      })
    });

    form.reset();

    if (socket) {
      socket.disconnect();
      socket = null;
    }

    connectChat();
    toast('Password changed successfully.');

  } catch (err) {
    toast(err.message);
  }
});

async function logout(){try{await api("/api/auth/logout",{method:"POST"});me=null;if(socket)socket.disconnect();socket=null;activeGroup=null;updateAuth();loadGroups();toast("You have logged out.");}catch(e){toast(e.message)}}
async function init(){
  try{const d=await api("/api/me");me=d.user}catch(e){}
  updateAuth();await Promise.all([loadFeed(),loadEvents(),loadWiki()]);if(me){connectChat();loadGroups()}
}
function esc(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function mediaHtml(path,type){if(!path)return"";return type==="video"?`<video class="post-media" controls preload="metadata" src="${esc(path)}"></video>`:`<img class="post-media" loading="lazy" src="${esc(path)}" alt="Community upload">`}
async function loadFeed(){
  try{
    const {posts}=await api("/api/posts");$("#statPosts").textContent=posts.length;
    $("#feedList").innerHTML=posts.length?posts.map(p=>`<article class="panel post-card" data-post="${p.id}">
      <div class="post-head">${avatarMarkup(p.avatar_path,p.name,"avatar")}<div><button class="profile-link" data-user-id="${p.user_id}" type="button">${esc(p.name)}</button><small>${esc(p.created_at)}</small></div></div>
      ${p.body?`<div class="post-body">${esc(p.body)}</div>`:""}${mediaHtml(p.media_path,p.media_type)}
      <div class="post-actions"><button class="text-button like-button">${p.liked?"♥":"♡"} ${p.likes} likes</button><button class="text-button comments-toggle">Comments (${p.comments})</button><button class="text-button flag-button">Report</button></div>
      <div class="comments-area hidden"><div class="comment-list"></div><form class="comment-box"><input name="body" maxlength="1000" placeholder="Write a comment…" required><button class="text-button">Send</button></form></div>
    </article>`).join(""):'<div class="panel empty">No posts yet. Be the first to share a village update.</div>';
    $$(".post-card").forEach(card=>{
      $(".profile-link",card).onclick=()=>{profileTargetId=Number($(".profile-link",card).dataset.userId);showView("profile")};
      $(".like-button",card).onclick=async()=>{if(!me)return openAuth();try{await api(`/api/posts/${card.dataset.post}/like`,{method:"POST"});loadFeed()}catch(e){toast(e.message)}};
      $(".comments-toggle",card).onclick=async()=>{const area=$(".comments-area",card);area.classList.toggle("hidden");if(!area.classList.contains("hidden")){const d=await api(`/api/posts/${card.dataset.post}/comments`);$(".comment-list",card).innerHTML=d.comments.map(c=>`<p><b>${esc(c.name)}:</b> ${esc(c.body)}</p>`).join("")}};
      
$(".comment-box", card).onsubmit = async e => {
  e.preventDefault();

  if (!me) return openAuth();

  const form = e.currentTarget;
  const body = new FormData(form).get("body");

  try {
    await api(`/api/posts/${card.dataset.post}/comments`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({body})
    });

    form.reset();
    toast("Comment added.");

  } catch (err) {
    toast(err.message);
  }
};

      $(".flag-button",card).onclick=async()=>{if(!me)return openAuth();const reason=prompt("Why are you reporting this post?");if(!reason)return;try{await api("/api/flags",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({content_type:"post",content_id:Number(card.dataset.post),reason})});toast("Report sent to moderators.");}catch(e){toast(e.message)}};
    });
  }catch(e){$("#feedList").innerHTML=`<div class="empty">${esc(e.message)}</div>`}
}
$("#postForm").addEventListener("submit", async e => {
  e.preventDefault();

  const form = e.currentTarget;

  try {
    await api("/api/posts", {
      method: "POST",
      body: formData(form)
    });

    form.reset();
    toast("Post published successfully!");
    await loadFeed();

  } catch (err) {
    console.error("Post error:", err);
    toast(err.message);
  }
});
async function loadReports(){
  if(!me){$("#reportList").innerHTML='<div class="panel empty">Log in to submit and view reports.</div>';return}
  try{const {reports}=await api("/api/reports");$("#reportList").innerHTML=reports.map(r=>`<div class="report-card"><b>#${r.id} · ${esc(r.title)}</b><p>${esc(r.category)} · ${esc(r.location)}<br>${esc(r.description)}</p><span class="status-pill">${esc(r.status.replace("_"," "))}</span>${["admin","moderator"].includes(me.role)?`<select class="status-change" data-id="${r.id}"><option value="">Update status…</option>${["reviewing","in_progress","resolved","rejected"].map(s=>`<option value="${s}">${s}</option>`)}</select>`:""}</div>`).join("")||'<div class="empty">No reports submitted yet.</div>';
    $$(".status-change").forEach(sel=>sel.onchange=async()=>{if(!sel.value)return;try{await api(`/api/reports/${sel.dataset.id}/status`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:sel.value})});toast("Report status updated.");loadReports()}catch(e){toast(e.message)}});
  }catch(e){toast(e.message)}
}

$("#reportForm").addEventListener("submit", async (e) => {
  e.preventDefault();

  const form = e.currentTarget;

  try {
    const result = await api("/api/reports", {
      method: "POST",
      body: new FormData(form)
    });

    form.reset();

    toast(`Report #${result.id} submitted successfully!`);

    await loadReports();

  } catch (err) {
    console.error("Report submission error:", err);
    toast(err.message);
  }
});

async function loadEvents(){
  try{const {events}=await api("/api/events");$("#statEvents").textContent=events.length;$("#eventList").innerHTML=events.map(ev=>`<article class="event-card">${ev.image_path?`<img class="post-media" src="${esc(ev.image_path)}" alt="Event">`:""}<span class="event-date">${esc(new Date(ev.event_date).toLocaleString())}</span><h3>${esc(ev.title)}</h3><p>${esc(ev.description)}</p><p>⌖ ${esc(ev.location||"Location to be announced")} · by ${esc(ev.organizer)}</p></article>`).join("")||'<div class="panel empty">No events listed yet. Check back for village announcements.</div>'}catch(e){toast(e.message)}
}
$("#eventForm").addEventListener("submit",async e=>{e.preventDefault();try{await api("/api/events",{method:"POST",body:formData(e.currentTarget)});e.currentTarget.reset();toast("Event published.");loadEvents()}catch(err){toast(err.message)}});
async function loadWiki(){
  try{const {articles}=await api("/api/wiki");$("#wikiList").innerHTML=articles.map(a=>`<article class="wiki-card"><span class="event-date">${esc(a.category)} · Updated ${esc(a.updated_at)}</span><h3>${esc(a.title)}</h3><p>${esc(a.content)}</p><small class="muted">Contributed by ${esc(a.author)}</small><button class="text-button revision-button" data-id="${a.id}">View revision history</button></article>`).join("")||'<div class="panel empty">The village knowledge archive is waiting for its first article.</div>';$$(".revision-button").forEach(b=>b.onclick=async()=>{const d=await api(`/api/wiki/${b.dataset.id}/revisions`);toast(`${d.revisions.length} saved revision(s).`)})}catch(e){toast(e.message)}
}

$("#wikiForm").addEventListener("submit", async e => {
  e.preventDefault();

  const form = e.currentTarget;

  try {
    await api("/api/wiki", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });

    form.reset();
    toast("Article published.");
    loadWiki();

  } catch (err) {
    toast(err.message);
  }
});

function connectChat() {
  if (!me || socket) return;

  if (typeof window.io !== "function") {
    console.error("Socket.IO client library is not loaded.");
    const status = $("#chatStatus");
    if (status) status.textContent = "Chat connection unavailable";
    return;
  }

  socket = window.io({ withCredentials: true });
  socket.on("connect",()=>{$("#chatStatus").textContent="Live · connected";loadChat();if(activeGroup)socket.emit("join-room",`group-${activeGroup.id}`)});
  socket.on("connect_error",()=>{$("#chatStatus").textContent="Reconnect / sign in";});
  socket.on("chat-message",m=>{if(m.room==="village")appendMessage(m);else if(activeGroup && m.room===`group-${activeGroup.id}`)appendGroupMessage(m)});
}
function appendMessage(m){
  const box=$("#chatMessages");const el=document.createElement("div");el.className="message"+(me&&m.user_id===me.id?" mine":"");
  const name=document.createElement("b"),body=document.createElement("span"),time=document.createElement("small");
  name.textContent=m.name;body.textContent=m.body;time.textContent=new Date(m.created_at).toLocaleTimeString();
  el.append(name,body,time);box.append(el);box.scrollTop=box.scrollHeight;
}
async function loadChat(){
  if(!me){$("#chatMessages").innerHTML='<div class="empty">Log in to join the village conversation.</div>';return}
  try{const d=await api("/api/chat/history?room=village");$("#chatMessages").innerHTML="";d.messages.forEach(appendMessage);connectChat()}catch(e){toast(e.message)}
}
$("#chatForm").addEventListener("submit", e => {
  e.preventDefault();

  const input = $("input", e.currentTarget);
  const body = input.value.trim();

  if (!body) return;

  if (!socket || !socket.connected) {
    toast("Chat is disconnected. Please wait or refresh.");
    return;
  }

  socket.emit("chat-message", {
    room: "village",
    body
  });

  input.value = "";
});
function appendGroupMessage(m){
  const box=$("#groupChatMessages");
  const el=document.createElement("div");el.className="message"+(me&&m.user_id===me.id?" mine":"");
  const name=document.createElement("b"),body=document.createElement("span"),time=document.createElement("small");
  name.textContent=m.name;body.textContent=m.body;time.textContent=new Date(m.created_at).toLocaleTimeString();
  el.append(name,body,time);box.append(el);box.scrollTop=box.scrollHeight;
}
async function loadGroups(){
  if(!me){$("#groupList").innerHTML='<div class="empty">Log in to create or join groups.</div>';$("#createGroupForm").classList.add("hidden");activeGroup=null;setActiveGroupUI();return}
  $("#createGroupForm").classList.remove("hidden");
  try{
    const d=await api("/api/groups");groupsCache=d.groups;
    $("#groupList").innerHTML=groupsCache.map(g=>`<div class="group-list-item ${activeGroup&&activeGroup.id===g.id?'selected':''}"><button class="group-select" data-id="${g.id}" type="button"><b>${esc(g.name)}</b><small>${esc(g.description||'Village discussion group')}</small><span>${g.member_count} member${g.member_count===1?'':'s'} · ${g.joined?'Joined':'Open group'}</span></button>${g.joined?'':`<button class="button button-primary group-join" data-id="${g.id}" type="button">Join</button>`}${(g.created_by===me.id||me.role==='admin')?`<button class="text-button group-delete" data-id="${g.id}" type="button" title="Delete group">Delete</button>`:''}</div>`).join("")||'<div class="empty">No groups yet. Create the first one.</div>';
    $$(".group-select").forEach(b=>b.onclick=()=>{const g=groupsCache.find(x=>x.id===Number(b.dataset.id));if(g.joined)selectGroup(g);else toast("Join this group before opening its chat.")});
    $$(".group-delete").forEach(b=>b.onclick=async()=>{if(!confirm("Delete this group and its chat history? This cannot be undone."))return;try{await api(`/api/groups/${b.dataset.id}`,{method:"DELETE"});if(activeGroup&&activeGroup.id===Number(b.dataset.id)){activeGroup=null;setActiveGroupUI();$("#groupChatMessages").innerHTML='<div class="empty">This group was deleted.</div>'}await loadGroups();toast("Group deleted.")}catch(e){toast(e.message)}});
    $$(".group-join").forEach(b=>b.onclick=async()=>{try{await api(`/api/groups/${b.dataset.id}/join`,{method:"POST"});await loadGroups();const g=groupsCache.find(x=>x.id===Number(b.dataset.id));if(g)selectGroup(g);toast("You joined the group.")}catch(e){toast(e.message)}});
    if(activeGroup){const fresh=groupsCache.find(g=>g.id===activeGroup.id&&g.joined);if(fresh){activeGroup=fresh;setActiveGroupUI()}else{activeGroup=null;setActiveGroupUI()}}
  }catch(e){$("#groupList").innerHTML=`<div class="empty">${esc(e.message)}</div>`}
}
function setActiveGroupUI(){
  const joined=!!activeGroup;
  $("#groupChatTitle").textContent=joined?`# ${activeGroup.name}`:"Select a group";
  $("#groupChatMeta").textContent=joined?`${activeGroup.member_count} members · Created by ${activeGroup.creator}`:"Join a group to start chatting.";
  $("#groupChatForm input").disabled=!joined;$("#groupChatForm button").disabled=!joined;
  $("#leaveGroupButton").disabled=!joined||activeGroup.created_by===me?.id;
  $("#groupMembersButton").disabled=!joined;
}
async function selectGroup(group){
  if(!me)return openAuth();activeGroup=group;setActiveGroupUI();
  $$(".group-list-item").forEach(el=>el.classList.toggle("selected",Number($(".group-select",el)?.dataset.id)===group.id));
  try{const d=await api(`/api/groups/${group.id}/messages`);$("#groupChatMessages").innerHTML="";d.messages.forEach(appendGroupMessage);if(socket&&socket.connected)socket.emit("join-room",`group-${group.id}`)}catch(e){toast(e.message)}
}
$("#createGroupForm").addEventListener("submit",async e=>{e.preventDefault();if(!me)return openAuth();try{const data=await api("/api/groups",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget)))});e.currentTarget.reset();await loadGroups();const g=groupsCache.find(x=>x.id===data.id);if(g)selectGroup(g);toast("Group created.")}catch(err){toast(err.message)}});
$("#refreshGroups").addEventListener("click",loadGroups);
$("#groupChatForm").addEventListener("submit",e=>{e.preventDefault();const input=$("input",e.currentTarget),body=input.value.trim();if(!body||!socket||!activeGroup)return;socket.emit("chat-message",{room:`group-${activeGroup.id}`,body});input.value=""});
$("#leaveGroupButton").addEventListener("click",async()=>{if(!activeGroup)return;try{await api(`/api/groups/${activeGroup.id}/leave`,{method:"POST"});activeGroup=null;setActiveGroupUI();$("#groupChatMessages").innerHTML='<div class="empty">You left this group.</div>';await loadGroups();toast("You left the group.")}catch(e){toast(e.message)}});
$("#groupMembersButton").addEventListener("click",async()=>{if(!activeGroup)return;try{const d=await api(`/api/groups/${activeGroup.id}/members`);$("#groupMembersList").innerHTML=d.members.map(m=>`<div class="member-row"><b>${esc(m.name)}</b><span>${m.role==='owner'?'Group owner':'Member'}</span></div>`).join("");$("#groupMembersPanel").classList.remove("hidden")}catch(e){toast(e.message)}});
$("#closeGroupMembers").addEventListener("click",()=>$("#groupMembersPanel").classList.add("hidden"));

$("#languageSelect").addEventListener("change",e=>{const t=translations[e.target.value];$$("[data-i18n]").forEach(el=>{const key=el.dataset.i18n;if(t[key])el.textContent=t[key]});});
init();

// Allow the standalone profile page's "Go to login" link to open the existing login modal.
if (new URLSearchParams(window.location.search).get("login") === "1") openAuth("login");
