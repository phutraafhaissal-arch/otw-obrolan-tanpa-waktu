import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, collection, collectionGroup, addDoc, getDocs, onSnapshot, query, orderBy,
  serverTimestamp, doc, updateDoc, deleteDoc, arrayUnion, arrayRemove, setDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// =========================================================================
// 1. KONFIGURASI FIREBASE (OTW-Obrolan Tanpa Waktu)
// =========================================================================
const firebaseConfig = {
  apiKey: "AIzaSyCDjMEVmS9hWh6Tr3CrMJ5Xp8RpSviv3vA",
  authDomain: "otw-obrolan-tanpa-waktu.firebaseapp.com",
  projectId: "otw-obrolan-tanpa-waktu",
  storageBucket: "otw-obrolan-tanpa-waktu.firebasestorage.app",
  messagingSenderId: "93613500735",
  appId: "1:93613500735:web:b66ab38b3eb8fafac54b8a",
  measurementId: "G-VSZST175EN"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// =========================================================================
// 2. STATE PENGGUNA, ANTI-SPAM, ADMIN MODERATION, FOTO & PRESENCE
// =========================================================================
let currentUser = JSON.parse(localStorage.getItem("classhub_user")) || null;
let selectedColor = "bg-indigo-600";
let currentRoomId = "global";
let unsubscribeChat = null;
let unsubscribeTyping = null;
let replyContext = null;
let typingTimeout = null;
let presenceInterval = null;

// State Anti-Spam
let lastChatTime = 0;
let lastChatText = "";
let lastPostTime = 0;
let lastPostText = "";

// Daftar Nama & PIN Khusus Admin (Ganti ADMIN_PIN jika perlu)
const ADMIN_NAMES = ["al", "vakrin", "al vakrin"];
const ADMIN_PIN = "2026";

function isUserAdmin() {
  if (!currentUser?.name) return false;
  return ADMIN_NAMES.includes(currentUser.name.trim().toLowerCase());
}
window.isUserAdmin = isUserAdmin;

window.deleteUserAccount = async (targetUserId, targetUserName) => {
  if (!isUserAdmin()) return;
  if (!confirm(`Hapus akun "${targetUserName}" dari kelas dan keluarkan dari obrolan?`)) return;

  try {
    await deleteDoc(doc(db, "users", targetUserId));
    if (window.currentActiveMenu === "dm") {
      setTimeout(() => window.switchMenu("dm"), 200);
    }
  } catch (err) {
    alert("Gagal menghapus akun pengguna.");
  }
};

let pendingChatImage = null;
let pendingPostImage = null;

window.appNotifications = [];
window.dmNotifications = [];
window.classUsersList = [];
let unreadNotifCount = 0;
let unreadDmCount = 0;
let isInitialPostsLoad = true;
let isInitialGlobalLoad = true;
let isInitialDmLoad = true;
const seenDmIds = new Set();

if (window.lucide) {
  lucide.createIcons();
}

// =========================================================================
// 3. FUNGSI KOMPRESI & PREVIEW FOTO
// =========================================================================
function compressImageToBase64(file, maxWidth = 720, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
      img.src = event.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

window.handleChatImageSelect = async (input) => {
  const file = input.files?.[0];
  if (!file) return;
  try {
    pendingChatImage = await compressImageToBase64(file, 720, 0.72);
    document.getElementById("chatImagePreview").src = pendingChatImage;
    document.getElementById("chatImagePreviewBox").classList.remove("hidden");
    document.getElementById("chatInput").focus();
  } catch (err) {
    alert("Gagal memproses gambar. Coba pilih foto lain.");
  }
  input.value = "";
};

window.clearChatImage = () => {
  pendingChatImage = null;
  document.getElementById("chatImagePreviewBox").classList.add("hidden");
  document.getElementById("chatImagePreview").src = "";
};

window.handlePostImageSelect = async (input) => {
  const file = input.files?.[0];
  if (!file) return;
  try {
    pendingPostImage = await compressImageToBase64(file, 800, 0.75);
    document.getElementById("postImagePreview").src = pendingPostImage;
    document.getElementById("postImagePreviewBox").classList.remove("hidden");
  } catch (err) {
    alert("Gagal memproses gambar. Coba pilih foto lain.");
  }
  input.value = "";
};

window.clearPostImage = () => {
  pendingPostImage = null;
  document.getElementById("postImagePreviewBox").classList.add("hidden");
  document.getElementById("postImagePreview").src = "";
};

// =========================================================================
// 4. SISTEM BADGE NOTIFIKASI (AKTIVITAS & DM PRIBADI)
// =========================================================================
function pushNotification(text) {
  const time = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  window.appNotifications.unshift({ text, time });
  if (window.appNotifications.length > 25) window.appNotifications.pop();

  if (window.currentActiveMenu !== "notif") {
    unreadNotifCount++;
    updateNotifBadge();
    playSoftBeep(680);
  } else {
    window.switchMenu("notif");
  }
}

function pushDmNotification(senderId, senderName, text) {
  const time = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  window.dmNotifications = window.dmNotifications.filter(d => d.senderId !== senderId);
  window.dmNotifications.unshift({ senderId, senderName, text, time });

  const isViewingThatDm = window.currentActiveMenu === "chat" && currentRoomId === [currentUser.id, senderId].sort().join("__");
  if (!isViewingThatDm) {
    unreadDmCount++;
    updateDmBadge();
    playSoftBeep(820);
    if (window.currentActiveMenu === "dm") {
      window.switchMenu("dm");
    }
  }
}

function updateNotifBadge() {
  const badge = document.getElementById("notifBadge");
  if (!badge) return;
  if (unreadNotifCount > 0) {
    badge.textContent = unreadNotifCount > 9 ? "9+" : unreadNotifCount;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

function updateDmBadge() {
  const badge = document.getElementById("dmBadge");
  if (!badge) return;
  if (unreadDmCount > 0) {
    badge.textContent = unreadDmCount > 9 ? "9+" : unreadDmCount;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

window.markNotificationsRead = () => {
  unreadNotifCount = 0;
  updateNotifBadge();
};

window.clearNotifications = () => {
  window.appNotifications = [];
  unreadNotifCount = 0;
  updateNotifBadge();
  window.switchMenu("notif");
};

window.markDmRead = () => {
  unreadDmCount = 0;
  updateDmBadge();
};

window.clearDmNotifications = () => {
  window.dmNotifications = [];
  unreadDmCount = 0;
  updateDmBadge();
  window.switchMenu("dm");
};

function playSoftBeep(freq = 680) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(0.045, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch (_) {}
}

// =========================================================================
// 5. PRESENCE HEARTBEAT & LISTENER REAL-TIME
// =========================================================================
async function updateUserPresence() {
  if (!currentUser) return;
  try {
    await setDoc(doc(db, "users", currentUser.id), {
      id: currentUser.id,
      name: currentUser.name,
      color: currentUser.color,
      lastPing: Date.now(),
      lastActive: serverTimestamp()
    }, { merge: true });
  } catch (_) {}
}

function startPresenceHeartbeat() {
  updateUserPresence();
  if (presenceInterval) clearInterval(presenceInterval);
  presenceInterval = setInterval(updateUserPresence, 25000);
}

function listenToIncomingDMs() {
  const q = query(collectionGroup(db, "messages"));
  onSnapshot(q, (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      if (change.type === "added") {
        const msg = change.doc.data();
        const docId = change.doc.id;
        const roomId = msg.roomId || change.doc.ref.parent.parent?.id || "";
        const isMyDmRoom = roomId !== "global" && roomId.includes(currentUser.id);

        if (isMyDmRoom && msg.senderId !== currentUser.id && !seenDmIds.has(docId)) {
          seenDmIds.add(docId);
          if (!isInitialDmLoad) {
            const previewText = msg.imageUrl ? (msg.text ? `📷 ${msg.text}` : "📷 Mengirim foto") : msg.text;
            pushDmNotification(msg.senderId, msg.senderName, previewText);
          }
        }
      }
    });
    isInitialDmLoad = false;
  });
}

// =========================================================================
// 6. FITUR BERANDA SOSIAL (POSTING TEKS + FOTO, LIKE, KOMENTAR, ADMIN DELETE)
// =========================================================================
function listenToPosts() {
  const q = query(collection(db, "posts"), orderBy("createdAt", "desc"));
  onSnapshot(q, (snapshot) => {
    const container = document.getElementById("postsContainer");
    const adminMode = isUserAdmin();

    if (!isInitialPostsLoad) {
      snapshot.docChanges().forEach((change) => {
        const data = change.doc.data();

        if (change.type === "added" && data.authorId !== currentUser.id) {
          pushNotification(`📢 <b>${escapeHtml(data.authorName)}</b> membuat postingan baru di Beranda.`);
        }

        if (change.type === "modified" && data.authorId === currentUser.id && data.lastEvent) {
          const ev = data.lastEvent;
          if (ev.actorId !== currentUser.id) {
            const snippet = data.content ? data.content.slice(0, 24) + "..." : "foto kamu";
            if (ev.type === "like") {
              pushNotification(`❤️ <b>${escapeHtml(ev.actorName)}</b> menyukai postinganmu: "${escapeHtml(snippet)}"`);
            } else if (ev.type === "comment") {
              pushNotification(`💬 <b>${escapeHtml(ev.actorName)}</b> mengomentari postinganmu: "${escapeHtml(ev.text.slice(0, 28))}..."`);
            }
          }
        }
      });
    }
    isInitialPostsLoad = false;

    if (snapshot.empty) {
      container.innerHTML = `<p class="text-center text-xs text-[var(--text-muted)] py-10">Belum ada status di beranda kelas. Jadilah yang pertama memposting!</p>`;
      return;
    }

    container.innerHTML = "";
    snapshot.forEach((docSnap) => {
      const post = docSnap.data();
      const postId = docSnap.id;
      const isMine = post.authorId === currentUser.id;
      const canDelete = isMine || adminMode;
      const isLiked = post.likes?.includes(currentUser.id);
      const timeStr = post.createdAt
        ? new Date(post.createdAt.toDate()).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
        : "Baru saja";

      const commentsHtml = (post.comments || []).map(c => `
        <div class="theme-input rounded-xl px-3 py-2 text-xs">
          <span class="font-bold text-indigo-500">${escapeHtml(c.userName)}:</span>
          <span>${formatTextWithLinks(c.text)}</span>
        </div>
      `).join("");

      const postImgHtml = post.imageUrl ? `
        <img src="${post.imageUrl}" alt="Foto Postingan" onclick="openLightbox('${post.imageUrl}')"
          class="w-full max-h-80 object-cover rounded-xl border border-[var(--border-main)] cursor-zoom-in" />
      ` : "";

      const card = document.createElement("article");
      card.className = "theme-card rounded-2xl p-4 space-y-3";
      card.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-full ${post.authorColor || "bg-indigo-600"} flex items-center justify-center font-bold text-sm text-white shrink-0 shadow-sm">
              ${escapeHtml(post.authorName.charAt(0).toUpperCase())}
            </div>
            <div class="min-w-0">
              <h3 class="text-sm font-bold truncate leading-tight">${escapeHtml(post.authorName)}</h3>
              <span class="text-[11px] text-[var(--text-muted)]">${timeStr}</span>
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            ${!isMine ? `
              <button onclick="startPrivateChat('${post.authorId}', '${escapeHtml(post.authorName)}')"
                class="text-[11px] bg-indigo-500/10 hover:bg-indigo-600 border border-indigo-500/25 text-indigo-600 dark:text-indigo-300 hover:text-white font-medium px-2.5 py-1.5 rounded-xl transition">
                Chat Pribadi
              </button>
            ` : ""}
            ${canDelete ? `
              <button onclick="deletePost('${postId}')" title="${isMine ? "Hapus Postingan" : "Hapus (Admin)"}"
                class="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 transition">
                <i data-lucide="trash-2" class="w-4 h-4"></i>
              </button>
            ` : ""}
          </div>
        </div>

        ${post.content ? `<p class="text-sm whitespace-pre-line leading-relaxed break-words">${formatTextWithLinks(post.content)}</p>` : ""}
        ${postImgHtml}

        <div class="flex items-center gap-4 pt-2 border-t border-[var(--border-main)] text-xs">
          <button onclick="toggleLike('${postId}', ${isLiked})"
            class="flex items-center gap-1.5 ${isLiked ? "text-rose-500 font-bold" : "text-[var(--text-muted)] hover:text-rose-500"} transition">
            <span>${isLiked ? "❤️" : "🤍"}</span>
            <span>${post.likes?.length || 0} Suka</span>
          </button>
          <span class="text-[var(--text-muted)]">💬 ${post.comments?.length || 0} Komentar</span>
        </div>

        <div class="space-y-1.5">${commentsHtml}</div>

        <form onsubmit="addComment(event, '${postId}')" class="flex gap-2 pt-1">
          <input type="text" required maxlength="250" placeholder="Tulis komentar..."
            class="theme-input flex-1 min-w-0 rounded-xl px-3 py-2 text-xs focus:outline-none" />
          <button type="submit" class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3.5 py-2 rounded-xl font-semibold transition shrink-0">
            Kirim
          </button>
        </form>
      `;
      container.appendChild(card);
    });

    if (window.lucide) lucide.createIcons();
  });
}

window.deletePost = async (postId) => {
  await deleteDoc(doc(db, "posts", postId));
};

window.toggleLike = async (postId, isLiked) => {
  const postRef = doc(db, "posts", postId);
  await updateDoc(postRef, {
    likes: isLiked ? arrayRemove(currentUser.id) : arrayUnion(currentUser.id),
    lastEvent: isLiked ? null : {
      type: "like",
      actorId: currentUser.id,
      actorName: currentUser.name,
      at: Date.now()
    }
  });
};

window.addComment = async (e, postId) => {
  e.preventDefault();
  const input = e.target.querySelector("input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";

  await updateDoc(doc(db, "posts", postId), {
    comments: arrayUnion({
      userName: currentUser.name,
      text: text
    }),
    lastEvent: {
      type: "comment",
      actorId: currentUser.id,
      actorName: currentUser.name,
      text: text,
      at: Date.now()
    }
  });
};

// =========================================================================
// 7. FITUR REAL-TIME CHAT, HITUNGAN TEMAN ONLINE, TYPING & ADMIN MODERATION
// =========================================================================
function listenToUsers() {
  onSnapshot(collection(db, "users"), (snapshot) => {
    // Auto-logout jika akun user saat ini telah dihapus oleh Admin
    if (!snapshot.metadata.hasPendingWrites && snapshot.size > 0) {
      const stillExists = snapshot.docs.some(d => d.id === currentUser.id);
      if (!stillExists && !isUserAdmin()) {
        alert("Akun kamu telah dihapus oleh Admin kelas.");
        localStorage.removeItem("classhub_user");
        location.reload();
        return;
      }
    }

    const dropdown = document.getElementById("mobileRoomSelect");
    const onlineBadge = document.getElementById("onlineCountBadge");
    const currentVal = dropdown ? dropdown.value : "global";
    if (dropdown) dropdown.innerHTML = `<option value="global"># Obrolan Satu Kelas</option>`;

    window.classUsersList = [];
    const now = Date.now();
    let onlineCount = 1;

    snapshot.forEach((docSnap) => {
      const u = docSnap.data();
      if (u.id === currentUser.id) return;

      const isOnline = (now - (u.lastPing || 0)) < 65000;
      if (isOnline) onlineCount++;

      window.classUsersList.push({ ...u, isOnline });

      if (dropdown) {
        const dmRoomId = [currentUser.id, u.id].sort().join("__");
        const opt = document.createElement("option");
        opt.value = `${dmRoomId}|DM: ${u.name}`;
        opt.textContent = `${isOnline ? "🟢" : "⚪"} DM: ${u.name}`;
        dropdown.appendChild(opt);
      }
    });

    if (onlineBadge) {
      onlineBadge.textContent = `${onlineCount} Online`;
    }

    if (dropdown && [...dropdown.options].some(o => o.value === currentVal)) {
      dropdown.value = currentVal;
    }

    if (window.currentActiveMenu === "dm" && typeof window.switchMenu === "function") {
      window.switchMenu("dm");
    }
  });
}

async function setTypingStatus(isTyping) {
  if (!currentUser || !currentRoomId) return;
  try {
    await setDoc(doc(db, "rooms", currentRoomId, "typing", currentUser.id), {
      userName: currentUser.name,
      isTyping: isTyping,
      updatedAt: Date.now()
    });
  } catch (_) {}
}

function listenToTyping(roomId) {
  if (unsubscribeTyping) unsubscribeTyping();
  const indicatorEl = document.getElementById("typingIndicator");
  if (indicatorEl) indicatorEl.classList.add("hidden");

  unsubscribeTyping = onSnapshot(collection(db, "rooms", roomId, "typing"), (snapshot) => {
    const activeTypers = [];
    const now = Date.now();

    snapshot.forEach((docSnap) => {
      const d = docSnap.data();
      if (docSnap.id !== currentUser.id && d.isTyping && (now - (d.updatedAt || 0) < 4000)) {
        activeTypers.push(d.userName);
      }
    });

    if (indicatorEl) {
      if (activeTypers.length > 0) {
        indicatorEl.textContent = `${activeTypers.join(", ")} sedang mengetik...`;
        indicatorEl.classList.remove("hidden");
      } else {
        indicatorEl.classList.add("hidden");
      }
    }
  });
}

function selectRoom(roomId, roomTitle) {
  currentRoomId = roomId;
  document.getElementById("activeRoomTitle").textContent = roomTitle;
  window.cancelReply();
  window.clearChatImage();
  listenToTyping(roomId);

  if (unsubscribeChat) unsubscribeChat();

  const q = query(collection(db, "rooms", roomId, "messages"), orderBy("createdAt", "asc"));
  unsubscribeChat = onSnapshot(q, (snapshot) => {
    const container = document.getElementById("messagesContainer");
    const adminMode = isUserAdmin();

    if (roomId === "global" && !isInitialGlobalLoad) {
      snapshot.docChanges().forEach((change) => {
        const msg = change.doc.data();
        if (change.type === "added" && msg.senderId !== currentUser.id && window.currentActiveMenu !== "chat") {
          const info = msg.imageUrl ? "mengirim foto di Obrolan Kelas." : "mengirim pesan di Obrolan Kelas.";
          pushNotification(`💬 <b>${escapeHtml(msg.senderName)}</b> ${info}`);
        }
      });
    }
    if (roomId === "global") isInitialGlobalLoad = false;

    container.innerHTML = "";

    if (snapshot.empty) {
      container.innerHTML = `
        <div class="my-auto flex flex-col items-center justify-center text-center px-4 py-8">
          <div class="relative w-24 h-20 mb-4 flex items-center justify-center">
            <div class="absolute left-2 bottom-2 w-12 h-10 rounded-2xl bg-indigo-500/15 rotate-[-8deg]"></div>
            <div class="absolute right-2 bottom-2 w-12 h-10 rounded-2xl bg-purple-500/15 rotate-[8deg]"></div>
            <div class="relative w-16 h-12 rounded-2xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-purple-700 shadow-lg shadow-indigo-500/30 flex items-center justify-center gap-1.5">
              <span class="w-1.5 h-1.5 rounded-full bg-white"></span>
              <span class="w-1.5 h-1.5 rounded-full bg-white"></span>
              <span class="w-1.5 h-1.5 rounded-full bg-white"></span>
              <span class="absolute -bottom-1.5 left-3 w-3 h-3 bg-indigo-600 rotate-45"></span>
            </div>
            <span class="absolute -top-1 right-3 w-1 h-3 rounded-full bg-indigo-500 rotate-[25deg]"></span>
            <span class="absolute top-1.5 right-1 w-1 h-2.5 rounded-full bg-purple-500 rotate-[55deg]"></span>
          </div>
          <p class="text-sm text-[var(--text-muted)] font-medium">Mulai percakapan di ${escapeHtml(roomTitle)}...</p>
        </div>
      `;
      return;
    }

    snapshot.forEach((docSnap) => {
      const msg = docSnap.data();
      const msgId = docSnap.id;
      const isMe = msg.senderId === currentUser.id;
      const canDelete = isMe || adminMode;
      const timeStr = msg.createdAt
        ? new Date(msg.createdAt.toDate()).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
        : "...";

      const wrapper = document.createElement("div");
      wrapper.className = `flex flex-col ${isMe ? "items-end" : "items-start"}`;

      const replyBox = msg.replyTo ? `
        <div class="text-[11px] ${isMe ? "bg-black/15 border-white/60 text-white" : "bg-indigo-500/10 border-indigo-500"} border-l-2 px-2 py-1 rounded mb-1">
          <span class="font-bold">${escapeHtml(msg.replyTo.user)}:</span> ${escapeHtml(msg.replyTo.text)}
        </div>
      ` : "";

      const chatImgHtml = msg.imageUrl ? `
        <img src="${msg.imageUrl}" alt="Foto Chat" onclick="openLightbox('${msg.imageUrl}')"
          class="max-w-[230px] sm:max-w-[270px] max-h-64 rounded-xl object-cover cursor-zoom-in ${msg.text ? "mb-1.5" : ""}" />
      ` : "";

      const replySnippet = msg.text ? msg.text.replace(/'/g, "") : "📷 Foto";

      wrapper.innerHTML = `
        <div class="flex items-end gap-2 max-w-[84%]">
          ${!isMe ? `
            <div class="w-7 h-7 rounded-full ${msg.senderColor || "bg-indigo-600"} flex items-center justify-center text-[11px] font-bold text-white shrink-0 mb-1 shadow-sm">
              ${escapeHtml(msg.senderName.charAt(0).toUpperCase())}
            </div>
          ` : ""}
          <div class="${isMe ? "bg-[#5b54d6] text-white rounded-2xl rounded-br-sm shadow-sm" : "bubble-other rounded-2xl rounded-bl-sm"} px-3 py-2">
            ${!isMe ? `<p class="text-[11px] font-bold text-indigo-500 mb-1">${escapeHtml(msg.senderName)}</p>` : ""}
            ${replyBox}
            ${chatImgHtml}
            ${msg.text ? `<p class="text-sm whitespace-pre-line break-words leading-relaxed">${formatTextWithLinks(msg.text, isMe)}</p>` : ""}
            <div class="flex items-center justify-end gap-2 mt-1">
              <span class="text-[10px] ${isMe ? "text-indigo-100" : "text-[var(--text-muted)]"}">${timeStr}</span>
              <button onclick="setReply('${escapeHtml(msg.senderName)}', '${escapeHtml(replySnippet)}')"
                class="text-[10px] underline ${isMe ? "text-indigo-100 hover:text-white" : "text-[var(--text-muted)] hover:text-indigo-500"}">Balas</button>
              ${canDelete ? `
                <button onclick="deleteMessage('${msgId}')" title="${isMe ? "Hapus Pesan" : "Hapus Spam (Admin)"}"
                  class="text-[10px] ${isMe ? "text-indigo-200 hover:text-rose-200" : "text-rose-500 hover:underline"} ml-0.5">Hapus</button>
              ` : ""}
            </div>
          </div>
        </div>
      `;
      container.appendChild(wrapper);
    });

    container.scrollTop = container.scrollHeight;
  });
}

window.selectRoom = selectRoom;

window.startPrivateChat = (targetUserId, targetUserName) => {
  const dmRoomId = [currentUser.id, targetUserId].sort().join("__");
  if (typeof window.switchMenu === "function") {
    window.switchMenu("chat");
  }
  const dropdown = document.getElementById("mobileRoomSelect");
  if (dropdown) {
    dropdown.value = `${dmRoomId}|DM: ${targetUserName}`;
  }
  selectRoom(dmRoomId, `DM: ${targetUserName}`);
};

window.handleMobileRoomChange = (val) => {
  if (val === "global") {
    selectRoom("global", "Obrolan Satu Kelas");
  } else {
    const [roomId, title] = val.split("|");
    selectRoom(roomId, title);
  }
};

window.deleteMessage = async (msgId) => {
  await deleteDoc(doc(db, "rooms", currentRoomId, "messages", msgId));
};

window.setReply = (user, text) => {
  replyContext = { user, text };
  document.getElementById("replyToUser").textContent = user;
  document.getElementById("replyToText").textContent = text;
  document.getElementById("replyPreview").classList.remove("hidden");
  document.getElementById("chatInput").focus();
};

window.cancelReply = () => {
  replyContext = null;
  document.getElementById("replyPreview").classList.add("hidden");
};

function escapeHtml(str) {
  if (!str) return "";
  return str.replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}

// Ubah teks link (https://... atau www...) menjadi tautan yang bisa diklik
function formatTextWithLinks(str, isLightText = false) {
  const safe = escapeHtml(str);
  const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/g;
  return safe.replace(urlRegex, (url) => {
    const href = url.startsWith("http") ? url : `https://${url}`;
    const linkClass = isLightText ? "underline text-indigo-100 hover:text-white font-medium" : "underline text-indigo-500 hover:text-indigo-600 font-medium";
    return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="${linkClass}">${url}</a>`;
  });
}

// =========================================================================
// 8. EVENT LISTENERS (VALIDASI NAMA UNIK + PIN ADMIN + ANTI-SPAM)
// =========================================================================
document.querySelectorAll(".color-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".color-btn").forEach(b => b.classList.remove("ring-2", "ring-offset-2", "ring-indigo-600"));
    btn.classList.add("ring-2", "ring-offset-2", "ring-indigo-600");
    selectedColor = btn.dataset.color;
  });
});

document.getElementById("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const inputEl = document.getElementById("usernameInput");
  const submitBtn = e.target.querySelector("button[type='submit']");
  const name = inputEl.value.trim();
  if (!name) return;

  const normalizedInput = name.toLowerCase();
  const isAdminAttempt = ADMIN_NAMES.includes(normalizedInput);

  submitBtn.disabled = true;
  const originalBtnText = submitBtn.textContent;
  submitBtn.textContent = "Memeriksa nama...";

  try {
    const usersSnap = await getDocs(collection(db, "users"));
    const existingDoc = usersSnap.docs.find(
      (d) => (d.data().name || "").trim().toLowerCase() === normalizedInput
    );

    if (isAdminAttempt) {
      const enteredPin = prompt(`Nama "${name}" dilindungi sebagai Admin. Masukkan PIN Admin:`);
      if (enteredPin !== ADMIN_PIN) {
        alert("PIN Admin salah! Gunakan nama lain jika bukan Admin.");
        inputEl.focus();
        return;
      }

      if (existingDoc) {
        const existingData = existingDoc.data();
        currentUser = {
          id: existingDoc.id,
          name: existingData.name,
          color: selectedColor
        };
      } else {
        currentUser = {
          id: "user_" + normalizedInput.replace(/[^a-z0-9]/g, "") + "_" + Math.floor(100 + Math.random() * 900),
          name: name,
          color: selectedColor
        };
      }
    } else {
      if (existingDoc) {
        alert(`Nama "${name}" sudah terdaftar! Silakan gunakan nama atau kombinasi NIM lain.`);
        inputEl.focus();
        return;
      }

      currentUser = {
        id: "user_" + normalizedInput.replace(/[^a-z0-9]/g, "") + "_" + Math.floor(100 + Math.random() * 900),
        name: name,
        color: selectedColor
      };
    }

    localStorage.setItem("classhub_user", JSON.stringify(currentUser));
    document.getElementById("loginModal").classList.add("hidden");
    initApp();
  } catch (err) {
    alert("Gagal memeriksa ketersediaan nama. Periksa koneksi internet dan coba lagi.");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = originalBtnText;
  }
});

window.logoutUser = async () => {
  try {
    if (currentUser) {
      await setDoc(doc(db, "users", currentUser.id), { lastPing: 0 }, { merge: true });
    }
  } catch (_) {}
  localStorage.removeItem("classhub_user");
  location.reload();
};

// Submit Status Beranda + Anti-Spam
document.getElementById("postForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("postInput");
  const content = input.value.trim();
  if (!content && !pendingPostImage) return;

  const now = Date.now();
  if (now - lastPostTime < 5000) {
    alert("Tunggu 5 detik sebelum membuat status berikutnya.");
    return;
  }
  if (content && content === lastPostText && !pendingPostImage) {
    alert("Status yang sama sudah baru saja kamu bagikan.");
    return;
  }
  if (content.length > 600) {
    alert("Status terlalu panjang (maksimal 600 karakter).");
    return;
  }

  lastPostTime = now;
  lastPostText = content;

  const imageToSend = pendingPostImage;
  input.value = "";
  window.clearPostImage();
  updateUserPresence();

  await addDoc(collection(db, "posts"), {
    authorId: currentUser.id,
    authorName: currentUser.name,
    authorColor: currentUser.color,
    content: content,
    imageUrl: imageToSend || null,
    likes: [],
    comments: [],
    lastEvent: null,
    createdAt: serverTimestamp()
  });
});

const chatInputEl = document.getElementById("chatInput");
chatInputEl.addEventListener("input", () => {
  if (!currentUser) return;
  setTypingStatus(true);
  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(() => setTypingStatus(false), 2000);
});

// Submit Pesan Chat + Anti-Spam
document.getElementById("chatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("chatInput");
  const text = input.value.trim();

  if (!text && !pendingChatImage) return;

  const now = Date.now();
  if (now - lastChatTime < 2000) {
    alert("Tunggu 2 detik sebelum mengirim pesan berikutnya.");
    return;
  }
  if (text && text === lastChatText && !pendingChatImage) {
    alert("Jangan mengirim pesan yang sama berulang kali.");
    return;
  }
  if (text.length > 400) {
    alert("Pesan terlalu panjang (maksimal 400 karakter).");
    return;
  }

  lastChatTime = now;
  lastChatText = text;

  const imageToSend = pendingChatImage;
  input.value = "";
  window.clearChatImage();
  setTypingStatus(false);
  updateUserPresence();

  const payload = {
    roomId: currentRoomId,
    senderId: currentUser.id,
    senderName: currentUser.name,
    senderColor: currentUser.color,
    text: text,
    imageUrl: imageToSend || null,
    replyTo: replyContext,
    createdAt: serverTimestamp()
  };
  window.cancelReply();

  await addDoc(collection(db, "rooms", currentRoomId, "messages"), payload);
});

async function initApp() {
  const nameEl = document.getElementById("currentUserName");
  const avatarEl = document.getElementById("currentUserAvatar");

  if (nameEl) nameEl.textContent = currentUser.name;
  if (avatarEl) {
    avatarEl.textContent = currentUser.name.charAt(0).toUpperCase();
    avatarEl.className = `w-8 h-8 rounded-full ${currentUser.color} flex items-center justify-center text-xs font-bold text-white shadow-sm`;
  }

  startPresenceHeartbeat();
  listenToPosts();
  listenToUsers();
  listenToIncomingDMs();
  selectRoom("global", "Obrolan Satu Kelas");
}

if (currentUser) {
  document.getElementById("loginModal").classList.add("hidden");
  initApp();
}