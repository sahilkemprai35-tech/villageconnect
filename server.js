require("dotenv").config();

const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const helmet = require("helmet");
const multer = require("multer");
const rateLimit = require("express-rate-limit");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6 });

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const UPLOAD_DIR = path.join(ROOT, "uploads");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error("Set SESSION_SECRET in .env (at least 32 characters).");
  process.exit(1);
}
if (process.env.TRUST_PROXY === "true") app.set("trust proxy", 1);

const db = new Database(path.join(DATA_DIR, "villageconnect.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  bio TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  avatar_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL DEFAULT '',
  media_path TEXT,
  media_type TEXT,
  status TEXT NOT NULL DEFAULT 'published'
    CHECK(status IN ('published','hidden')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL DEFAULT '',
  media_path TEXT,
  media_type TEXT,
  status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published','hidden')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS likes (
  user_id INTEGER NOT NULL REFERENCES users(id),
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(user_id, post_id)
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  location TEXT DEFAULT '',
  media_path TEXT,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','reviewing','in_progress','resolved','rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS report_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL,
  note TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  location TEXT DEFAULT '',
  event_date TEXT NOT NULL,
  image_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS wiki_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'General',
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published','pending','hidden')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS wiki_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES wiki_articles(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  room TEXT NOT NULL DEFAULT 'village',
  recipient_id INTEGER REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS chat_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS chat_group_members (
  group_id INTEGER NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','member')),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(group_id,user_id)
);
CREATE INDEX IF NOT EXISTS idx_messages_room_id ON messages(room,id);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS content_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  content_type TEXT NOT NULL,
  content_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Safe, additive account/profile migrations. Existing users and records are preserved.
const userColumns = db.prepare("PRAGMA table_info(users)").all().map(column => column.name);
if (!userColumns.includes("avatar_path")) db.exec("ALTER TABLE users ADD COLUMN avatar_path TEXT DEFAULT ''");
if (!userColumns.includes("username")) db.exec("ALTER TABLE users ADD COLUMN username TEXT");
if (!userColumns.includes("location")) db.exec("ALTER TABLE users ADD COLUMN location TEXT DEFAULT ''");
// Backfill unique usernames for accounts created before usernames existed.
const usersWithoutUsername = db.prepare("SELECT id,name FROM users WHERE username IS NULL OR username='' ORDER BY id").all();
const setMigratedUsername = db.prepare("UPDATE users SET username=? WHERE id=?");
for (const oldUser of usersWithoutUsername) {
  const base = (String(oldUser.name || "member").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 16) || "member");
  let candidate = base;
  let suffix = 1;
  while (db.prepare("SELECT 1 FROM users WHERE username=? AND id<>?").get(candidate, oldUser.id)) {
    candidate = `${base.slice(0, 19)}${suffix++}`;
  }
  setMigratedUsername.run(candidate, oldUser.id);
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users(username COLLATE NOCASE)");

const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || "";
if (adminEmail && adminPassword && !db.prepare("SELECT id FROM users WHERE email=?").get(adminEmail)) {
  const hash = bcrypt.hashSync(adminPassword, 12);
  const base = (adminEmail.split("@")[0].toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 18) || "villageadmin");
  let username = base;
  let suffix = 1;
  while (db.prepare("SELECT 1 FROM users WHERE username=? COLLATE NOCASE").get(username)) username = `${base.slice(0, 19)}${suffix++}`;
  db.prepare("INSERT INTO users(name,username,email,password_hash,role) VALUES(?,?,?,?,'admin')")
    .run("Village Administrator", username, adminEmail, hash);
  console.log("Initial admin account created from .env. Change its password after first login.");
}

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "https://cdn.socket.io"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      mediaSrc: ["'self'", "blob:"],
      connectSrc: ["'self'", "ws:", "wss:"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: null
    }
  }
}));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

const sessionMiddleware = session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: DATA_DIR }),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  name: "vc.sid",
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
});
app.use(sessionMiddleware);

io.engine.use(sessionMiddleware);
io.use((socket, next) => {
  if (socket.request.session && socket.request.session.user) return next();
  next(new Error("Please log in to use village chat."));
});

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 15, standardHeaders: true, legacyHeaders: false });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false });
app.use("/api", apiLimiter);

function clean(value, max = 3000) {
  return String(value ?? "").trim().slice(0, max);
}
function currentUser(req) {
  if (!req.session.user) return null;
  return db.prepare("SELECT id,name,username,email,role,bio,location,avatar_path,created_at FROM users WHERE id=?").get(req.session.user.id) || null;
}
function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: "Please log in first." });
  req.user = user;
  next();
}
function requireStaff(req, res, next) {
  requireAuth(req, res, () => {
    if (!["admin", "moderator"].includes(req.user.role)) return res.status(403).json({ error: "Moderator access required." });
    next();
  });
}
function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== "admin") return res.status(403).json({ error: "Admin access required." });
    next();
  });
}
function slugify(s) {
  return clean(s, 100).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || crypto.randomUUID();
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext}`);
  }
});
const allowed = new Set(["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm"]);
const upload = multer({
  storage,
  limits: { fileSize: Math.max(1, Number(process.env.MAX_UPLOAD_MB || 25)) * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => allowed.has(file.mimetype) ? cb(null, true) : cb(new Error("Only JPG, PNG, WEBP, GIF, MP4 and WEBM files are allowed."))
});
const avatarUpload = multer({
  storage,
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)
    ? cb(null, true) : cb(new Error("Profile photos must be JPG, PNG or WEBP images."))
});
app.use("/uploads", express.static(UPLOAD_DIR, { fallthrough: false, maxAge: "1d" }));
app.use(express.static(path.join(ROOT, "public")));

app.get("/api/health", (_req, res) => res.json({ status: "online", app: "VillageConnect", village: "Lairusa Hatho" }));
app.get("/api/me", (req, res) => res.json({ user: currentUser(req) }));

// Profile endpoints expose only public profile fields; email and account credentials stay private.
app.get("/api/profile", requireAuth, (req, res) => {
  const user = currentUser(req);
  const stats = {
    posts: db.prepare("SELECT COUNT(*) AS count FROM posts WHERE user_id=? AND status='published'").get(req.user.id).count,
    groups: db.prepare("SELECT COUNT(*) AS count FROM chat_group_members WHERE user_id=?").get(req.user.id).count,
    reports: db.prepare("SELECT COUNT(*) AS count FROM reports WHERE user_id=?").get(req.user.id).count
  };
  res.json({ user, stats });
});
app.get("/api/profile/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid profile." });
  const user = db.prepare("SELECT id,name,username,role,bio,location,avatar_path,created_at FROM users WHERE id=?").get(id);
  if (!user) return res.status(404).json({ error: "Profile not found." });
  const stats = {
    posts: db.prepare("SELECT COUNT(*) AS count FROM posts WHERE user_id=? AND status='published'").get(id).count,
    groups: db.prepare("SELECT COUNT(*) AS count FROM chat_group_members WHERE user_id=?").get(id).count
  };
  res.json({ user, stats });
});
app.put("/api/profile", requireAuth, avatarUpload.single("avatar"), (req, res) => {
  const name = clean(req.body.name, 70);
  const username = clean(req.body.username, 24).toLowerCase();
  const bio = clean(req.body.bio, 280);
  const location = clean(req.body.location, 100);
  if (name.length < 2 || !/^[a-z0-9_]{3,24}$/.test(username)) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: "Enter a name and a username (3–24 letters, numbers or underscores)." });
  }
  const old = currentUser(req);
  if (req.file) {
    const bytes = fs.readFileSync(req.file.path);
    const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const isWebp = bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    if (!isJpeg && !isPng && !isWebp) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: "The uploaded file is not a valid JPG, PNG or WEBP image." });
    }
  }
  const avatarPath = req.file ? `/uploads/${req.file.filename}` : old.avatar_path;
  const usernameOwner = db.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND id<>?").get(username, req.user.id);
  if (usernameOwner) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(409).json({ error: "That username is already taken. Choose another one." });
  }
  db.prepare("UPDATE users SET name=?,username=?,bio=?,location=?,avatar_path=? WHERE id=?")
    .run(name, username, bio, location, avatarPath || "", req.user.id);
  if (req.file && old.avatar_path && old.avatar_path.startsWith("/uploads/")) {
    const oldPath = path.join(UPLOAD_DIR, path.basename(old.avatar_path));
    if (oldPath !== path.join(UPLOAD_DIR, req.file.filename)) fs.unlink(oldPath, () => {});
  }
  res.json({ user: currentUser(req) });
});

app.post("/api/auth/register", authLimiter, async (req, res) => {
  const name = clean(req.body.name, 70);
  const username = clean(req.body.username, 24).toLowerCase();
  const email = clean(req.body.email, 160).toLowerCase();
  const password = String(req.body.password || "");
  if (name.length < 2 || !/^[a-z0-9_]{3,24}$/.test(username) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10) {
    return res.status(400).json({ error: "Enter a name, a username (3–24 letters/numbers/underscores), valid email and password of at least 10 characters." });
  }
  try {
    const hash = await bcrypt.hash(password, 12);
    const result = db.prepare("INSERT INTO users(name,username,email,password_hash) VALUES(?,?,?,?)").run(name, username, email, hash);
    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: "Account created, but session could not start. Please log in." });
      req.session.user = { id: Number(result.lastInsertRowid) };
      req.session.save(saveErr => {
        if (saveErr) return res.status(500).json({ error: "Account created, but session could not be saved. Please log in." });
        res.json({ user: currentUser(req) });
      });
    });
  } catch (e) {
    if (String(e.code).includes("SQLITE_CONSTRAINT")) return res.status(409).json({ error: "That email or username is already registered." });
    res.status(500).json({ error: "Could not create account." });
  }
});
app.post("/api/auth/login", authLimiter, async (req, res) => {
  const identifier = clean(req.body.identifier || req.body.email, 160).toLowerCase();
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE email=? COLLATE NOCASE OR username=? COLLATE NOCASE").get(identifier, identifier);
  if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "Incorrect email/username or password." });
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Could not start session." });
    req.session.user = { id: user.id };
    req.session.save(saveErr => {
      if (saveErr) return res.status(500).json({ error: "Could not save session." });
      res.json({ user: currentUser(req) });
    });
  });
});
app.post("/api/account/password", requireAuth, async (req, res) => {
  const currentPassword = String(req.body.currentPassword || "");
  const newPassword = String(req.body.newPassword || "");
  if (newPassword.length < 10 || newPassword.length > 200) return res.status(400).json({ error: "New password must be 10–200 characters." });
  const account = db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.user.id);
  if (!account || !(await bcrypt.compare(currentPassword, account.password_hash))) return res.status(401).json({ error: "Your current password is incorrect." });
  const hash = await bcrypt.hash(newPassword, 12);
  db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(hash, req.user.id);
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Password changed. Please log in again." });
    req.session.user = { id: req.user.id };
    req.session.save(saveErr => {
      if (saveErr) return res.status(500).json({ error: "Password changed. Please log in again." });
      res.json({ ok: true });
    });
  });
});
app.post("/api/auth/logout", requireAuth, (req,res) => req.session.destroy(() => {
  res.clearCookie("vc.sid");
  res.json({ ok: true });
}));

app.get("/api/users", requireAuth, (req,res) => {
  const users = db.prepare("SELECT id,name,role FROM users ORDER BY name LIMIT 300").all();
  res.json({ users });
});

app.get("/api/posts", (req,res) => {
  const posts = db.prepare(`
    SELECT p.id,p.body,p.media_path,p.media_type,p.created_at,u.id AS user_id,u.name,u.avatar_path,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) AS likes,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) AS comments,
      EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.user_id=?) AS liked
    FROM posts p JOIN users u ON u.id=p.user_id
    WHERE p.status='published' ORDER BY p.id DESC LIMIT 100
  `).all(req.session.user?.id || 0);
  res.json({ posts });
});
app.post("/api/posts", requireAuth, upload.single("media"), (req,res) => {
  const body = clean(req.body.body, 3000);
  if (!body && !req.file) return res.status(400).json({ error: "Write something or attach a photo/video." });
  const mediaType = req.file ? (req.file.mimetype.startsWith("video/") ? "video" : "image") : null;
  const result = db.prepare("INSERT INTO posts(user_id,body,media_path,media_type) VALUES(?,?,?,?)")
    .run(req.user.id,body,req.file ? `/uploads/${req.file.filename}` : null,mediaType);
  res.json({ id: Number(result.lastInsertRowid) });
});
app.post("/api/posts/:id/like", requireAuth, (req,res) => {
  const id = Number(req.params.id);
  const exists = db.prepare("SELECT 1 FROM posts WHERE id=? AND status='published'").get(id);
  if (!exists) return res.status(404).json({ error: "Post not found." });
  const liked = db.prepare("SELECT 1 FROM likes WHERE user_id=? AND post_id=?").get(req.user.id,id);
  if (liked) db.prepare("DELETE FROM likes WHERE user_id=? AND post_id=?").run(req.user.id,id);
  else db.prepare("INSERT OR IGNORE INTO likes(user_id,post_id) VALUES(?,?)").run(req.user.id,id);
  res.json({ liked: !liked });
});
app.get("/api/posts/:id/comments", (req,res) => {
  const comments = db.prepare("SELECT c.id,c.body,c.created_at,u.name FROM comments c JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.id ASC").all(Number(req.params.id));
  res.json({ comments });
});
app.post("/api/posts/:id/comments", requireAuth, (req,res) => {
  const body = clean(req.body.body,1000);
  if (!body) return res.status(400).json({ error: "Comment cannot be empty." });
  const result = db.prepare("INSERT INTO comments(post_id,user_id,body) VALUES(?,?,?)").run(Number(req.params.id),req.user.id,body);
  res.json({ id: Number(result.lastInsertRowid) });
});
app.post("/api/flags", requireAuth, (req,res) => {
  const type = clean(req.body.content_type,30);
  const id = Number(req.body.content_id);
  const reason = clean(req.body.reason,500);
  if (!["post","wiki"].includes(type) || !id || !reason) return res.status(400).json({ error: "Invalid report." });
  db.prepare("INSERT INTO content_flags(user_id,content_type,content_id,reason) VALUES(?,?,?,?)").run(req.user.id,type,id,reason);
  res.json({ ok: true });
});

app.get("/api/reports", requireAuth, (req,res) => {
  const reports = db.prepare(`
    SELECT r.*,u.name AS reporter FROM reports r JOIN users u ON u.id=r.user_id
    WHERE (?=1 OR r.user_id=?) ORDER BY r.id DESC LIMIT 100
  `).all(["admin","moderator"].includes(req.user.role) ? 1 : 0,req.user.id);
  res.json({ reports });
});
app.post("/api/reports", requireAuth, upload.single("media"), (req,res) => {
  const category = clean(req.body.category,50);
  const title = clean(req.body.title,120);
  const description = clean(req.body.description,2500);
  const location = clean(req.body.location,200);
  if (!category || title.length < 4 || description.length < 10) return res.status(400).json({ error: "Complete the category, title and description." });
  const result = db.prepare("INSERT INTO reports(user_id,category,title,description,location,media_path) VALUES(?,?,?,?,?,?)")
    .run(req.user.id,category,title,description,location,req.file ? `/uploads/${req.file.filename}` : null);
  res.json({ id: Number(result.lastInsertRowid) });
});
app.post("/api/reports/:id/status", requireStaff, (req,res) => {
  const id = Number(req.params.id);
  const status = clean(req.body.status,30);
  const note = clean(req.body.note,500);
  if (!["submitted","reviewing","in_progress","resolved","rejected"].includes(status)) return res.status(400).json({ error: "Invalid status." });
  const result = db.prepare("UPDATE reports SET status=? WHERE id=?").run(status,id);
  if (!result.changes) return res.status(404).json({ error: "Report not found." });
  db.prepare("INSERT INTO report_updates(report_id,user_id,status,note) VALUES(?,?,?,?)").run(id,req.user.id,status,note);
  const owner = db.prepare("SELECT user_id FROM reports WHERE id=?").get(id);
  db.prepare("INSERT INTO notifications(user_id,body) VALUES(?,?)").run(owner.user_id,`Your report #${id} is now ${status.replace("_"," ")}.`);
  res.json({ ok: true });
});

app.get("/api/events", (_req,res) => res.json({ events: db.prepare("SELECT e.*,u.name AS organizer FROM events e JOIN users u ON u.id=e.user_id ORDER BY event_date ASC LIMIT 100").all() }));
app.post("/api/events", requireStaff, upload.single("media"), (req,res) => {
  const title=clean(req.body.title,120), description=clean(req.body.description,2000);
  const location=clean(req.body.location,200), date=clean(req.body.event_date,30);
  if (!title || !description || !/^\d{4}-\d{2}-\d{2}T/.test(date)) return res.status(400).json({error:"Enter an event title, description and date."});
  const result=db.prepare("INSERT INTO events(user_id,title,description,location,event_date,image_path) VALUES(?,?,?,?,?,?)")
    .run(req.user.id,title,description,location,date,req.file?`/uploads/${req.file.filename}`:null);
  res.json({id:Number(result.lastInsertRowid)});
});
app.delete("/api/events/:id", requireStaff, (req,res) => {
  db.prepare("DELETE FROM events WHERE id=?").run(Number(req.params.id));
  res.json({ok:true});
});

app.get("/api/wiki", (_req,res) => res.json({articles:db.prepare("SELECT a.id,a.title,a.slug,a.category,a.content,a.updated_at,u.name AS author FROM wiki_articles a JOIN users u ON u.id=a.user_id WHERE a.status='published' ORDER BY a.updated_at DESC").all()}));
app.post("/api/wiki", requireAuth, (req,res) => {
  const title=clean(req.body.title,140), category=clean(req.body.category,60)||"General", content=clean(req.body.content,12000);
  if(title.length<4||content.length<30) return res.status(400).json({error:"Title must be 4+ characters and article 30+ characters."});
  const slug=slugify(title)+"-"+crypto.randomBytes(3).toString("hex");
  const result=db.prepare("INSERT INTO wiki_articles(user_id,title,slug,category,content) VALUES(?,?,?,?,?)")
    .run(req.user.id,title,slug,category,content);
  db.prepare("INSERT INTO wiki_revisions(article_id,user_id,title,content) VALUES(?,?,?,?)").run(Number(result.lastInsertRowid),req.user.id,title,content);
  res.json({id:Number(result.lastInsertRowid),slug});
});
app.put("/api/wiki/:id", requireAuth, (req,res) => {
  const id=Number(req.params.id), article=db.prepare("SELECT * FROM wiki_articles WHERE id=?").get(id);
  if(!article) return res.status(404).json({error:"Article not found."});
  if(article.user_id!==req.user.id && !["admin","moderator"].includes(req.user.role)) return res.status(403).json({error:"You can edit your own article only."});
  const title=clean(req.body.title,140), content=clean(req.body.content,12000);
  if(title.length<4||content.length<30) return res.status(400).json({error:"Title or content is too short."});
  db.prepare("INSERT INTO wiki_revisions(article_id,user_id,title,content) VALUES(?,?,?,?)").run(id,req.user.id,article.title,article.content);
  db.prepare("UPDATE wiki_articles SET title=?,content=?,updated_at=datetime('now') WHERE id=?").run(title,content,id);
  res.json({ok:true});
});
app.get("/api/wiki/:id/revisions", (req,res) => res.json({revisions:db.prepare("SELECT r.id,r.title,r.created_at,u.name FROM wiki_revisions r JOIN users u ON u.id=r.user_id WHERE r.article_id=? ORDER BY r.id DESC LIMIT 50").all(Number(req.params.id))}));

app.get("/api/chat/history", requireAuth, (req,res) => {
  const room=clean(req.query.room,40)||"village";
  if(!/^[a-zA-Z0-9_-]+$/.test(room)) return res.status(400).json({error:"Invalid chat room."});
  const messages=db.prepare("SELECT m.id,m.body,m.room,m.created_at,u.id AS user_id,u.name FROM messages m JOIN users u ON u.id=m.user_id WHERE m.room=? AND m.recipient_id IS NULL ORDER BY m.id DESC LIMIT 80").all(room).reverse();
  res.json({messages});
});
// Group chat APIs. Group room IDs are generated by the server, never supplied as arbitrary room names.
app.get("/api/groups", requireAuth, (req,res) => {
  const groups = db.prepare(`
    SELECT g.id,g.name,g.description,g.created_at,g.created_by,u.name AS creator,
      (SELECT COUNT(*) FROM chat_group_members gm WHERE gm.group_id=g.id) AS member_count,
      EXISTS(SELECT 1 FROM chat_group_members gm WHERE gm.group_id=g.id AND gm.user_id=?) AS joined
    FROM chat_groups g JOIN users u ON u.id=g.created_by ORDER BY g.id DESC
  `).all(req.user.id);
  res.json({groups});
});
app.post("/api/groups", requireAuth, (req,res) => {
  const name=clean(req.body.name,60), description=clean(req.body.description,300);
  if(name.length<3) return res.status(400).json({error:"Group name must be at least 3 characters."});
  const create=db.transaction(() => {
    const result=db.prepare("INSERT INTO chat_groups(name,description,created_by) VALUES(?,?,?)").run(name,description,req.user.id);
    const id=Number(result.lastInsertRowid);
    db.prepare("INSERT INTO chat_group_members(group_id,user_id,role) VALUES(?,?,'owner')").run(id,req.user.id);
    return id;
  });
  res.json({id:create()});
});
app.post("/api/groups/:id/join", requireAuth, (req,res) => {
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1||!db.prepare("SELECT id FROM chat_groups WHERE id=?").get(id)) return res.status(404).json({error:"Group not found."});
  db.prepare("INSERT OR IGNORE INTO chat_group_members(group_id,user_id) VALUES(?,?)").run(id,req.user.id);
  res.json({ok:true});
});
app.post("/api/groups/:id/leave", requireAuth, (req,res) => {
  const id=Number(req.params.id);
  const membership=db.prepare("SELECT role FROM chat_group_members WHERE group_id=? AND user_id=?").get(id,req.user.id);
  if(!membership) return res.status(404).json({error:"You are not a member of this group."});
  if(membership.role==='owner') return res.status(400).json({error:"The group owner cannot leave. Delete the group or transfer ownership in a future update."});
  db.prepare("DELETE FROM chat_group_members WHERE group_id=? AND user_id=?").run(id,req.user.id);
  for (const connected of io.sockets.sockets.values()) { if (connected.request.session.user?.id===req.user.id) connected.leave(`room:group-${id}`); }
  res.json({ok:true});
});
app.delete("/api/groups/:id", requireAuth, (req,res) => {
  const id=Number(req.params.id), group=db.prepare("SELECT created_by FROM chat_groups WHERE id=?").get(id);
  if(!group) return res.status(404).json({error:"Group not found."});
  if(group.created_by!==req.user.id && req.user.role!=='admin') return res.status(403).json({error:"Only the group creator or a site admin can delete this group."});
  const remove=db.transaction(() => { db.prepare("DELETE FROM messages WHERE room=?").run(`group-${id}`); db.prepare("DELETE FROM chat_groups WHERE id=?").run(id); });
  remove();
  for (const connected of io.sockets.sockets.values()) connected.leave(`room:group-${id}`);
  res.json({ok:true});
});
app.get("/api/groups/:id/members", requireAuth, (req,res) => {
  const id=Number(req.params.id);
  if(!db.prepare("SELECT 1 FROM chat_group_members WHERE group_id=? AND user_id=?").get(id,req.user.id)) return res.status(403).json({error:"Join this group to view its members."});
  const members=db.prepare("SELECT u.id,u.name,gm.role,gm.joined_at FROM chat_group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=? ORDER BY CASE gm.role WHEN 'owner' THEN 0 ELSE 1 END,u.name").all(id);
  res.json({members});
});
app.get("/api/groups/:id/messages", requireAuth, (req,res) => {
  const id=Number(req.params.id);
  if(!db.prepare("SELECT 1 FROM chat_group_members WHERE group_id=? AND user_id=?").get(id,req.user.id)) return res.status(403).json({error:"Join this group to view its messages."});
  const room=`group-${id}`;
  const messages=db.prepare("SELECT m.id,m.body,m.room,m.created_at,u.id AS user_id,u.name FROM messages m JOIN users u ON u.id=m.user_id WHERE m.room=? AND m.recipient_id IS NULL ORDER BY m.id DESC LIMIT 100").all(room).reverse();
  res.json({messages});
});

app.get("/api/notifications", requireAuth, (req,res) => {
  res.json({notifications:db.prepare("SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 30").all(req.user.id)});
});
app.post("/api/notifications/read", requireAuth, (req,res) => {
  db.prepare("UPDATE notifications SET read_at=datetime('now') WHERE user_id=? AND read_at IS NULL").run(req.user.id);
  res.json({ok:true});
});

io.on("connection", socket => {
  const userId=socket.request.session.user.id;
  const user=db.prepare("SELECT id,name FROM users WHERE id=?").get(userId);
  socket.join("room:village");

  socket.on("join-room", room => {
    // The legacy public village room remains available; group rooms require a DB membership check.
    room=clean(room,40);
    if(room==="village") return socket.join("room:village");
    const match=/^group-(\d+)$/.exec(room);
    if(!match) return;
    const groupId=Number(match[1]);
    if(db.prepare("SELECT 1 FROM chat_group_members WHERE group_id=? AND user_id=?").get(groupId,userId)) {
      socket.join(`room:${room}`);
    }
  });

  socket.on("chat-message", payload => {
    const body=clean(payload?.body,1000);
    const room=clean(payload?.room,40)||"village";
    if(!body) return;
    if(room==="village") {
      const result=db.prepare("INSERT INTO messages(user_id,room,body) VALUES(?,?,?)").run(userId,"village",body);
      const message={id:Number(result.lastInsertRowid),body,room:"village",user_id:user.id,name:user.name,created_at:new Date().toISOString()};
      io.to("room:village").emit("chat-message",message);
      return;
    }
    const match=/^group-(\d+)$/.exec(room);
    if(!match) return;
    const groupId=Number(match[1]);
    if(!db.prepare("SELECT 1 FROM chat_group_members WHERE group_id=? AND user_id=?").get(groupId,userId)) return;
    const result=db.prepare("INSERT INTO messages(user_id,room,body) VALUES(?,?,?)").run(userId,room,body);
    const message={id:Number(result.lastInsertRowid),body,room,user_id:user.id,name:user.name,created_at:new Date().toISOString()};
    io.to(`room:${room}`).emit("chat-message",message);
  });
});

app.use((err,_req,res,_next) => {
  console.error(err.message);
  if (err instanceof multer.MulterError) return res.status(400).json({error:err.code==="LIMIT_FILE_SIZE"?"File too large.":"Upload failed."});
  if (err) return res.status(400).json({error:err.message || "Request failed."});
});
app.get("*", (req,res) => res.sendFile(path.join(ROOT,"public","index.html")));

server.listen(PORT,"127.0.0.1",()=>console.log(`VillageConnect running at http://localhost:${PORT}`));

process.on("SIGINT",()=>{db.close();process.exit(0);});




app.listen(3000, () => {
    console.log("Server running at http://localhost:3000");
});