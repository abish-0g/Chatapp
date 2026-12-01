import { firebaseConfig as cfg } from "./firebase-config.js";
const $ = s => document.querySelector(s), show = (s, v = true) => $(s).classList.toggle("hide", !v);
if (cfg.apiKey.startsWith("YOUR")) { show("#setup"); throw new Error("Firebase config missing"); }

const V = "https://www.gstatic.com/firebasejs/10.12.2/firebase-";
const [{ initializeApp }, A, F, S] = await Promise.all(["app", "auth", "firestore", "storage"].map(n => import(`${V}${n}.js`)));
const app = initializeApp(cfg), auth = A.getAuth(app), db = F.getFirestore(app), st = S.getStorage(app);
const { doc, getDoc, setDoc, updateDoc, addDoc, deleteDoc, collection, query, where, orderBy, limit, onSnapshot, serverTimestamp, runTransaction, arrayUnion, arrayRemove, increment, deleteField } = F;

const BOOK = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' fill='#2c2a27'/><path d='M14 16h15c3 0 3 2 3 4v28c0-2-1-3-4-3H14zM50 16H35c-3 0-3 2-3 4v28c0-2 1-3 4-3h14z' fill='none' stroke='#9a9d6b' stroke-width='3' stroke-linejoin='round'/></svg>`);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ms = t => t?.toMillis?.() ?? Date.now(), hm = t => new Date(ms(t)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
let me, chats = {}, users = {}, cur = null, msgs = [], unM, unC, showArch = false, reply = null, editing = null, selId = null;

// ---------- helpers ----------
function modal(html) { $("#md").innerHTML = html; show("#ov"); return $("#md"); }
const closeModal = () => show("#ov", false);
$("#ov").onclick = e => { if (e.target.id === "ov") closeModal(); };
const err = e => { console.error(e); alert(e.message || e); };
async function ensure(uid) { if (users[uid]) return users[uid]; const s = await getDoc(doc(db, "users", uid)); users[uid] = s.exists() ? s.data() : { uid, displayName: "Unknown" }; return users[uid]; }
const online = u => u?.online && Date.now() - ms(u.lastSeen) < 120000;
const seen = u => online(u) ? "online" : u?.lastSeen ? "last seen " + new Date(ms(u.lastSeen)).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "offline";
function meta(c) {
  if (c.type === "saved") return { name: "Saved messages", photo: BOOK, sub: "Notes to self" };
  if (c.type === "group") return { name: c.name, photo: c.photoURL || BOOK, sub: c.members.length + " members" };
  const u = users[c.members.find(x => x !== me.uid)] || {};
  return { name: u.displayName || "…", photo: u.photoURL || BOOK, sub: seen(u), u };
}

// ---------- auth ----------
$("#go").onclick = () => A.signInWithPopup(auth, new A.GoogleAuthProvider()).catch(e => $("#lerr").textContent = e.message);
A.onAuthStateChanged(auth, async u => {
  unC?.(); unM?.();
  if (!u) { show("#app", false); show("#login"); return; }
  const ref = doc(db, "users", u.uid); let s = await getDoc(ref);
  if (!s.exists()) await setDoc(ref, { uid: u.uid, displayName: u.displayName || "Reader", photoURL: u.photoURL || "", email: u.email, username: "", bio: "", blocked: [], archived: [], muted: [], online: true, lastSeen: serverTimestamp() });
  onSnapshot(ref, s => { me = s.data(); users[me.uid] = me; $("#meav").src = me.photoURL || BOOK; if (!me.username && !$("#md input[name=un]")) profile(true); renderList(); });
  while (!me) await new Promise(r => setTimeout(r, 50));
  show("#login", false); show("#app");
  const pres = on => updateDoc(ref, { online: on, lastSeen: serverTimestamp() }).catch(() => { });
  pres(true); setInterval(() => !document.hidden && pres(true), 60000);
  document.addEventListener("visibilitychange", () => pres(!document.hidden)); addEventListener("pagehide", () => pres(false));
  unC = onSnapshot(query(collection(db, "chats"), where("members", "array-contains", u.uid)), async snap => {
    snap.docChanges().forEach(ch => { const c = { id: ch.doc.id, ...ch.doc.data() };
      if (ch.type === "removed") delete chats[c.id]; else {
        const old = chats[c.id]; chats[c.id] = c;
        if (old && c.lastMessage?.from !== me.uid && ms(c.lastAt) !== ms(old.lastAt) && document.hidden && !(me.muted || []).includes(c.id) && Notification.permission === "granted")
          new Notification(meta(c).name, { body: c.lastMessage?.text }); } });
    await Promise.all(Object.values(chats).flatMap(c => c.members.map(ensure)));
    renderList(); if (cur && chats[cur]) head();
  }, err);
  if (Notification.permission === "default") Notification.requestPermission();
  const h = location.hash.match(/^#u=(\w+)/); if (h) openUsername(h[1]);
});

// ---------- profile ----------
function profile(first) {
  const m = modal(`<h2>${first ? "Choose your username" : "Your profile"}</h2>
  <img class="av" id="pav" src="${esc(me.photoURL || BOOK)}" style="width:80px;height:80px;justify-self:center">
  <input type="file" id="pf" accept="image/*"><input name="un" placeholder="username (a–z, 0–9, _)" value="${esc(me.username)}">
  <input name="dn" placeholder="Display name" value="${esc(me.displayName)}"><textarea name="bio" placeholder="Bio" rows="2">${esc(me.bio)}</textarea>
  <p class="mu">User ID: <b>${me.uid}</b><br>Profile link: ${location.origin + location.pathname}#u=${esc(me.username)}</p>
  <button class="btn" id="sv">Save</button>${first ? "" : `<button class="btn g" id="so">Sign out</button>`}<p id="pe" class="mu"></p>`);
  if (first) $("#ov").onclick = null; else $("#ov").onclick = e => { if (e.target.id === "ov") closeModal(); };
  $("#so")?.addEventListener("click", () => { closeModal(); A.signOut(auth); });
  $("#sv").onclick = async () => {
    try {
      const un = m.querySelector("[name=un]").value.trim().toLowerCase();
      if (!/^[a-z0-9_]{3,20}$/.test(un)) throw Error("Username: 3–20 letters, numbers or underscores.");
      let photoURL = me.photoURL; const f = $("#pf").files[0];
      if (f) { const r = S.ref(st, "avatars/" + me.uid); await S.uploadBytes(r, f); photoURL = await S.getDownloadURL(r); }
      if (un !== me.username) await runTransaction(db, async t => {
        const r = doc(db, "usernames", un); if ((await t.get(r)).exists()) throw Error("That username is taken.");
        t.set(r, { uid: me.uid }); if (me.username) t.delete(doc(db, "usernames", me.username));
      });
      await updateDoc(doc(db, "users", me.uid), { username: un, displayName: m.querySelector("[name=dn]").value.trim() || me.displayName, bio: m.querySelector("[name=bio]").value, photoURL });
      closeModal(); $("#ov").onclick = e => { if (e.target.id === "ov") closeModal(); };
    } catch (e) { $("#pe").textContent = e.message; }
  };
}
$("#meav").onclick = () => profile(false);

// ---------- chat list ----------
function renderList() {
  if (!me) return; const q = $("#q").value.trim().toLowerCase().replace(/^@/, "");
  const l = Object.values(chats).filter(c => (me.archived || []).includes(c.id) === showArch && (!q || meta(c).name.toLowerCase().includes(q)))
    .sort((a, b) => ms(b.lastAt) - ms(a.lastAt));
  $("#list").innerHTML = (showArch ? `<div class="lbl">Archived</div>` : "") + (l.map(c => { const m = meta(c), n = c.unread?.[me.uid] || 0;
    return `<div class="row ${c.id === cur ? "on" : ""}" data-c="${c.id}"><img class="av" src="${esc(m.photo)}"><div><div class="nm"><span>${esc(m.name)}${(me.muted || []).includes(c.id) ? " 🔕" : ""}</span><span class="mu">${c.lastAt ? hm(c.lastAt) : ""}</span></div>
    <div class="pv">${n ? `<span class="bd" style="float:right">${n}</span>` : ""}${typingNow(c) ? "<i>typing…</i>" : esc(c.lastMessage?.text || "No messages yet")}</div></div></div>`; }).join("") || `<div class="lbl">${showArch ? "Nothing archived." : "No chats yet — search a username above."}</div>`)
    + `<div id="ppl"></div>`;
}
const typingNow = c => Object.entries(c.typing || {}).some(([u, t]) => u !== me.uid && Date.now() - t < 5000);
$("#list").onclick = e => { const r = e.target.closest("[data-c]"); if (r) openChat(r.dataset.c); const p = e.target.closest("[data-u]"); if (p) openWith(p.dataset.u); };
$("#arch").onclick = () => { showArch = !showArch; renderList(); };
let qt; $("#q").oninput = () => { renderList(); clearTimeout(qt); const q = $("#q").value.trim().toLowerCase().replace(/^@/, ""); if (q.length < 2) return;
  qt = setTimeout(async () => { try {
    let r = []; const byId = await getDoc(doc(db, "users", q.length > 20 ? $("#q").value.trim() : "_")); if (byId.exists()) r.push(byId.data());
    const s = await F.getDocs(query(collection(db, "users"), where("username", ">=", q), where("username", "<=", q + "\uf8ff"), limit(8)));
    s.forEach(d => r.push(d.data())); r = r.filter((u, i) => u.uid !== me.uid && r.findIndex(x => x.uid === u.uid) === i);
    $("#ppl").innerHTML = `<div class="lbl">People</div>` + (r.map(u => (users[u.uid] = u, `<div class="row" data-u="${u.uid}"><img class="av" src="${esc(u.photoURL || BOOK)}"><div><div class="nm">${esc(u.displayName)}</div><div class="pv">@${esc(u.username)}</div></div></div>`)).join("") || `<div class="lbl">No one found with that username.</div>`);
  } catch (e) { err(e); } }, 300); };
async function openUsername(n) { const s = await getDoc(doc(db, "usernames", n.toLowerCase())); if (s.exists()) openWith(s.data().uid); else alert("No user @" + n); }

async function openWith(uid) {
  const id = uid === me.uid ? "saved_" + uid : [me.uid, uid].sort().join("_"), ref = doc(db, "chats", id);
  try { if (!chats[id] && !(await getDoc(ref).catch(() => null))?.exists?.()) await setDoc(ref, { type: uid === me.uid ? "saved" : "direct", members: uid === me.uid ? [uid] : [me.uid, uid].sort(), lastAt: serverTimestamp(), unread: {}, typing: {}, pinned: [] });
    $("#q").value = ""; await ensure(uid); openChat(id); } catch (e) { err(e); }
}
$("#saved").onclick = () => openWith(me.uid);

// ---------- chat view ----------
function head() { const c = chats[cur], m = meta(c); $("#cav").src = m.photo; $("#cn").textContent = m.name; $("#cs").textContent = typingNow(c) ? "typing…" : m.sub;
  const p = (c.pinned || []).slice(-1)[0]; show("#pin", !!p); if (p) { $("#pin").textContent = "📌 " + p.text; $("#pin").dataset.id = p.id; } }
function openChat(id) {
  unM?.(); cur = id; msgs = []; reply = editing = null; show("#bar", false); $("#cq").value = ""; show("#empty", false); show("#ch"); $("#app").classList.add("chat");
  if (!chats[id]) { const t = setInterval(() => { if (chats[id]) { clearInterval(t); head(); } }, 100); } else head();
  unM = onSnapshot(query(collection(db, "chats", id, "messages"), orderBy("at"), limit(300)), s => {
    msgs = s.docs.map(d => ({ id: d.id, ...d.data() })); renderMsgs();
    const unread = msgs.filter(m => m.from !== me.uid && !(m.readBy || []).includes(me.uid));
    unread.forEach(m => updateDoc(doc(db, "chats", id, "messages", m.id), { readBy: arrayUnion(me.uid) }).catch(() => { }));
    if (chats[id]?.unread?.[me.uid]) updateDoc(doc(db, "chats", id), { ["unread." + me.uid]: 0 }).catch(() => { });
    msgs.forEach(m => ensure(m.from));
  }, err);
  renderList();
}
$("#back").onclick = () => $("#app").classList.remove("chat");
function renderMsgs() {
  const f = $("#cq").value.toLowerCase(), box = $("#msgs"), bottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120, c = chats[cur];
  box.innerHTML = msgs.filter(m => !f || (m.text || "").toLowerCase().includes(f)).map(m => { const mine = m.from === me.uid, md = m.media;
    const rx = Object.entries(m.reactions || {}).filter(([, a]) => a.length).map(([e, a]) => `<b data-a="react" data-e="${e}" class="${a.includes(me.uid) ? "on" : ""}">${e} ${a.length}</b>`).join("");
    const body = m.deleted ? `<i class="mu">Message deleted</i>` : (md ? (md.type?.startsWith("image") ? `<img src="${esc(md.url)}" loading="lazy">` : md.type?.startsWith("video") ? `<video src="${esc(md.url)}" controls preload="metadata"></video>` : `<a href="${esc(md.url)}" target="_blank" rel="noopener">📄 ${esc(md.name)}</a>`) : "") + esc(m.text);
    return `<div class="m ${mine ? "me" : ""} ${m.id === selId ? "sel" : ""}" data-id="${m.id}">${c?.type === "group" && !mine ? `<div class="who">${esc(users[m.from]?.displayName)}</div>` : ""}
    ${m.replyTo ? `<div class="rp">${esc(m.replyTo.text)}</div>` : ""}${body}<div class="rx">${rx}</div>
    <small>${m.edited ? "edited · " : ""}${m.at ? hm(m.at) : "…"} ${mine && c?.type !== "saved" ? ((m.readBy || []).length > 1 ? "✓✓" : "✓") : ""}</small>
    ${m.deleted ? "" : `<div class="ac">${["👍", "❤️", "😂", "🔥"].map(e => `<b data-a="react" data-e="${e}">${e}</b>`).join("")}<b data-a="reply">Reply</b><b data-a="fwd">Forward</b><b data-a="pin">${(c?.pinned || []).some(p => p.id === m.id) ? "Unpin" : "Pin"}</b>${mine ? `<b data-a="edit">Edit</b><b data-a="del">Delete</b>` : ""}</div>`}</div>`; }).join("")
    || `<div id="empty" style="margin:auto"><p>${f ? "No matching messages." : "No messages yet. Say hello."}</p></div>`;
  if (bottom) box.scrollTop = box.scrollHeight;
}
$("#cq").oninput = renderMsgs;
$("#pin").onclick = () => $(`[data-id="${$("#pin").dataset.id}"]`)?.scrollIntoView({ block: "center" });
$("#msgs").onclick = async e => {
  const el = e.target.closest("[data-id]"); if (!el) return; const m = msgs.find(x => x.id === el.dataset.id), a = e.target.dataset.a || e.target.closest("[data-a]")?.dataset.a, mref = doc(db, "chats", cur, "messages", m.id);
  if (!a) { selId = selId === m.id ? null : m.id; return renderMsgs(); }
  try {
    if (a === "react") { const em = (e.target.closest("[data-e]")).dataset.e, has = (m.reactions?.[em] || []).includes(me.uid); await updateDoc(mref, { ["reactions." + em]: has ? arrayRemove(me.uid) : arrayUnion(me.uid) }); }
    if (a === "reply") { reply = { id: m.id, text: (m.text || m.media?.name || "").slice(0, 80) }; bar("Replying to: " + reply.text); }
    if (a === "edit") { editing = m.id; $("#txt").value = m.text; bar("Editing message"); }
    if (a === "del" && confirm("Delete this message for everyone?")) await updateDoc(mref, { deleted: true, text: "", media: deleteField() });
    if (a === "pin") { const p = (chats[cur].pinned || []), ex = p.find(x => x.id === m.id); await updateDoc(doc(db, "chats", cur), { pinned: ex ? p.filter(x => x.id !== m.id) : [...p, { id: m.id, text: (m.text || m.media?.name || "").slice(0, 80) }] }); }
    if (a === "fwd") { const md = modal(`<h2>Forward to…</h2>` + Object.values(chats).map(c => `<div class="row" data-f="${c.id}"><img class="av" src="${esc(meta(c).photo)}"><div class="nm">${esc(meta(c).name)}</div></div>`).join(""));
      md.onclick = async ev => { const t = ev.target.closest("[data-f]"); if (!t) return; closeModal(); await send(m.text, m.media, t.dataset.f, "↪ "); }; }
  } catch (x) { err(x); }
};
function bar(t) { $("#bt").textContent = t; show("#bar"); $("#txt").focus(); }
$("#bx").onclick = () => { reply = editing = null; $("#txt").value = ""; show("#bar", false); };

// ---------- sending ----------
async function send(text, media, to = cur, prefix = "") {
  const c = chats[to]; if (!c) return;
  if (c.type === "direct" && (me.blocked || []).includes(c.members.find(x => x !== me.uid))) return alert("You blocked this user. Unblock them in chat info to send messages.");
  const m = { from: me.uid, text: prefix + (text || ""), at: serverTimestamp(), readBy: [me.uid], reactions: {} };
  if (reply && to === cur) m.replyTo = reply; if (media) m.media = media;
  await addDoc(collection(db, "chats", to, "messages"), m);
  const u = { lastMessage: { text: m.text || "📎 " + media.name, from: me.uid }, lastAt: serverTimestamp(), ["typing." + me.uid]: deleteField() };
  c.members.forEach(x => { if (x !== me.uid) u["unread." + x] = increment(1); });
  await updateDoc(doc(db, "chats", to), u);
}
async function submit() {
  const t = $("#txt").value.trim(); if (!t) return;
  try {
    if (editing) await updateDoc(doc(db, "chats", cur, "messages", editing), { text: t, edited: true }); else await send(t);
    $("#txt").value = ""; reply = editing = null; show("#bar", false);
  } catch (e) { err(e); }
}
$("#snd").onclick = submit; $("#txt").onkeydown = e => { if (e.key === "Enter") submit(); };
let tt = 0; $("#txt").oninput = () => { if (Date.now() - tt > 2500 && cur) { tt = Date.now(); updateDoc(doc(db, "chats", cur), { ["typing." + me.uid]: Date.now() }).catch(() => { }); } };
setInterval(() => { if (cur && chats[cur]) { head(); renderList(); } }, 3000);
$("#file").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try { $("#snd").textContent = "Uploading…"; const r = S.ref(st, `chats/${cur}/${Date.now()}_${f.name}`); await S.uploadBytes(r, f);
    await send("", { url: await S.getDownloadURL(r), type: f.type, name: f.name, size: f.size }); } catch (x) { err(x); } finally { $("#snd").textContent = "Send"; }
};

// ---------- groups & chat info ----------
$("#newg").onclick = () => { const m = modal(`<h2>New group</h2><input name="n" placeholder="Group name"><input name="u" placeholder="Usernames, comma separated"><button class="btn" id="mk">Create</button><p id="pe" class="mu"></p>`);
  $("#mk").onclick = async () => { try { const name = m.querySelector("[name=n]").value.trim(); if (!name) throw Error("Give the group a name.");
    const ids = await resolve(m.querySelector("[name=u]").value); const r = await addDoc(collection(db, "chats"), { type: "group", name, members: [...new Set([me.uid, ...ids])], admins: [me.uid], createdBy: me.uid, lastAt: serverTimestamp(), unread: {}, typing: {}, pinned: [] });
    closeModal(); const t = setInterval(() => { if (chats[r.id]) { clearInterval(t); openChat(r.id); } }, 100); } catch (e) { $("#pe").textContent = e.message; } }; };
async function resolve(str) { const out = []; for (const n of str.split(",").map(s => s.trim().toLowerCase().replace(/^@/, "")).filter(Boolean)) { const s = await getDoc(doc(db, "usernames", n)); if (!s.exists()) throw Error("No user @" + n); out.push(s.data().uid); } return out; }
$("#chead").onclick = () => { const c = chats[cur], m = meta(c), admin = (c.admins || []).includes(me.uid), other = c.members.find(x => x !== me.uid), flag = (k, id) => (me[k] || []).includes(id);
  const media = msgs.filter(x => x.media && /^(image|video)/.test(x.media.type) && !x.deleted);
  const md = modal(`<h2>${esc(m.name)}</h2><p class="mu">${esc(m.u?.bio || "")} ${m.u?.username ? "@" + esc(m.u.username) : ""}</p>
  ${c.type === "group" ? `<h3>Members</h3>` + c.members.map(u => `<div class="row"><img class="av" style="width:32px;height:32px" src="${esc(users[u]?.photoURL || BOOK)}"><div>${esc(users[u]?.displayName)} ${(c.admins || []).includes(u) ? `<span class="mu">admin</span>` : admin ? `<button class="ib" data-p="${u}">Make admin</button>` : ""}</div></div>`).join("")
    + (admin ? `<input id="am" placeholder="Add by username"><button class="btn g" id="ad">Add member</button>` : "") : ""}
  <button class="btn g" id="mt">${flag("muted", cur) ? "Unmute" : "Mute"}</button><button class="btn g" id="ar">${flag("archived", cur) ? "Unarchive" : "Archive"}</button>
  ${c.type === "direct" ? `<button class="btn g" id="bl">${flag("blocked", other) ? "Unblock" : "Block"} user</button>` : ""}
  ${c.type === "group" ? `<button class="btn g" id="lv">Leave group</button>` : ""}
  <h3>Media</h3><div class="gal">${media.map(x => x.media.type.startsWith("image") ? `<img src="${esc(x.media.url)}">` : `<video src="${esc(x.media.url)}"></video>`).join("") || `<p class="mu">No photos or videos shared yet.</p>`}</div>`);
  const tog = (k, id) => updateDoc(doc(db, "users", me.uid), { [k]: flag(k, id) ? arrayRemove(id) : arrayUnion(id) }).then(closeModal).catch(err);
  $("#mt").onclick = () => tog("muted", cur); $("#ar").onclick = () => tog("archived", cur); $("#bl") && ($("#bl").onclick = () => tog("blocked", other));
  $("#lv") && ($("#lv").onclick = async () => { await updateDoc(doc(db, "chats", cur), { members: arrayRemove(me.uid), admins: arrayRemove(me.uid) }).catch(err); closeModal(); cur = null; show("#ch", false); show("#empty"); $("#app").classList.remove("chat"); });
  $("#ad") && ($("#ad").onclick = async () => { try { await updateDoc(doc(db, "chats", cur), { members: arrayUnion(...await resolve($("#am").value)) }); closeModal(); } catch (e) { alert(e.message); } });
  md.querySelectorAll("[data-p]").forEach(b => b.onclick = () => updateDoc(doc(db, "chats", cur), { admins: arrayUnion(b.dataset.p) }).then(closeModal).catch(err)); };
