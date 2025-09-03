// backend/src/server.js

const express = require("express");
const path = require("path");
const sqlite3 = require("sqlite3").verbose();
const crypto = require("crypto");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");

const app = express();
app.use(express.json());
app.use(cookieParser());

// --- DB bootstrap ---
const dbPath = path.join(__dirname, "..", "data.sqlite");
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    displayName TEXT NOT NULL,
    passwordHash TEXT NOT NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    createdAt TEXT NOT NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS diagrams (
    id TEXT PRIMARY KEY,
    ownerId TEXT NOT NULL,
    name TEXT NOT NULL,
    effect TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS bones (
    id TEXT PRIMARY KEY,
    diagramId TEXT NOT NULL,
    parentId TEXT,
    label TEXT NOT NULL,
    info TEXT
  )`);

  db.run(`
    CREATE TABLE IF NOT EXISTS permissions (
      diagramId TEXT NOT NULL,
      userId    TEXT NOT NULL,
      role      TEXT NOT NULL CHECK(role IN ('VIEWER','EDITOR')),
      PRIMARY KEY (diagramId, userId)
    )
  `);
});

// --- small promise helpers ---
const run = (sql, p=[]) => new Promise((res, rej) => db.run(sql, p, function(err){ err?rej(err):res(this); }));
const get = (sql, p=[]) => new Promise((res, rej) => db.get(sql, p, (e,r)=> e?rej(e):res(r)));
const all = (sql, p=[]) => new Promise((res, rej) => db.all(sql, p, (e,r)=> e?rej(e):res(r)));

app.get("/api/hello", (_req, res) => res.json({ message: "Hello from backend" }));

// --- session middleware ---
app.use(async (req, _res, next) => {
  try {
    const sid = req.cookies?.sid;
    if (!sid) return next();
    const s = await get(`SELECT userId FROM sessions WHERE id=?`, [sid]);
    if (!s) return next();
    const u = await get(`SELECT id, email, displayName FROM users WHERE id=?`, [s.userId]);
    if (u) req.user = u;
  } catch (_e) {
    // ignore
  }
  next();
});

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Unauthorized" });
  next();
}

// --- Auth ---
app.get("/api/auth/me", (req, res) => {
  if (!req.user) return res.json(null);
  res.json(req.user);
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const { email, password, displayName } = req.body || {};
    if (!email || !password || !displayName) {
      return res.status(400).json({ error: "email, password, displayName required" });
    }
    const exists = await get(`SELECT id FROM users WHERE email=?`, [email.toLowerCase()]);
    if (exists) return res.status(409).json({ error: "Email already registered" });

    const id = crypto.randomUUID();
    const passwordHash = await bcrypt.hash(password, 10);
    await run(
      `INSERT INTO users (id, email, displayName, passwordHash) VALUES (?,?,?,?)`,
      [id, email.toLowerCase(), displayName, passwordHash]
    );

    const sid = crypto.randomUUID();
    await run(`INSERT INTO sessions (id, userId, createdAt) VALUES (?,?,?)`,
      [sid, id, new Date().toISOString()]
    );
    res.cookie("sid", sid, { httpOnly: true, sameSite: "lax" });
    res.status(201).json({ id, email: email.toLowerCase(), displayName });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: "email and password required" });

    const u = await get(`SELECT * FROM users WHERE email=?`, [email.toLowerCase()]);
    if (!u) return res.status(401).json({ error: "Invalid credentials" });

    const ok = await bcrypt.compare(password, u.passwordHash);
    if (!ok) return res.status(401).json({ error: "Invalid credentials" });

    const sid = crypto.randomUUID();
    await run(`INSERT INTO sessions (id, userId, createdAt) VALUES (?,?,?)`,
      [sid, u.id, new Date().toISOString()]
    );
    res.cookie("sid", sid, { httpOnly: true, sameSite: "lax" });
    res.json({ id: u.id, email: u.email, displayName: u.displayName });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  try {
    const sid = req.cookies?.sid;
    if (sid) await run(`DELETE FROM sessions WHERE id=?`, [sid]);
    res.clearCookie("sid");
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- helper: permission checks ---
async function canWriteDiagram(diagramId, userId) {
  const d0 = await get(`SELECT ownerId FROM diagrams WHERE id=?`, [diagramId]);
  if (!d0) return { exists: false, ok: false };
  if (d0.ownerId === userId) return { exists: true, ok: true };
  const p = await get(`SELECT role FROM permissions WHERE diagramId=? AND userId=?`, [diagramId, userId]);
  return { exists: true, ok: p?.role === 'EDITOR' };
}

// --- Diagrams ---
app.get("/api/diagrams/mine", requireUser, async (req, res) => {
  try {
    const rows = await all(
      `SELECT id, name, effect, createdAt, updatedAt
         FROM diagrams WHERE ownerId=?
         ORDER BY updatedAt DESC`,
      [req.user.id]
    );
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/diagrams/shared", requireUser, async (req, res) => {
  try {
    const rows = await all(
      `SELECT d.id, d.name, d.effect, d.createdAt, d.updatedAt, p.role
         FROM diagrams d
         JOIN permissions p ON p.diagramId = d.id
        WHERE p.userId=?
        ORDER BY d.updatedAt DESC`,
      [req.user.id]
    );
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/diagrams", requireUser, async (req, res) => {
  try {
    const { name, effect } = req.body || {};
    if (!name || !effect) return res.status(400).json({ error: "name/effect required" });
    const id = crypto.randomUUID(), now = new Date().toISOString();
    await run(
      `INSERT INTO diagrams (id, ownerId, name, effect, createdAt, updatedAt)
       VALUES (?,?,?,?,?,?)`,
      [id, req.user.id, name, effect, now, now]
    );
    res.status(201).json({ id, name, effect, bones: [], createdAt: now, updatedAt: now });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/diagrams/:id", requireUser, async (req, res) => {
  try {
    const id = req.params.id;
    const d = await get(
      `SELECT id, ownerId, name, effect, createdAt, updatedAt
         FROM diagrams WHERE id=?`,
      [id]
    );
    if (!d) return res.status(404).json({ error: "Not found" });

    const bones = await all(
      `SELECT id, diagramId, parentId, label, info
         FROM bones WHERE diagramId=?`, [id]
    );

    // annotate role (OWNER/EDITOR/VIEWER) for convenience
    let role = 'VIEWER';
    if (d.ownerId === req.user.id) role = 'OWNER';
    else {
      const p = await get(`SELECT role FROM permissions WHERE diagramId=? AND userId=?`, [id, req.user.id]);
      if (p?.role === 'EDITOR') role = 'EDITOR';
      else role = 'VIEWER';
    }

    res.json({ ...d, bones, role });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// --- PATCHED UPDATE: replace bones ONLY if provided ---
app.put("/api/diagrams/:id", requireUser, async (req, res) => {
  try {
    const id = req.params.id;
    const { name, effect, bones } = req.body || {};
    const now = new Date().toISOString();

    // write permission: owner or EDITOR
    const perm = await canWriteDiagram(id, req.user.id);
    if (!perm.exists) return res.status(404).json({ error: "Not found" });
    if (!perm.ok)    return res.status(403).json({ error: "Forbidden" });

    // keep existing name/effect if not provided
    const current = await get(`SELECT name, effect FROM diagrams WHERE id=?`, [id]);
    const newName = (typeof name === 'string' && name.length) ? name : current.name;
    const newEffect = (typeof effect === 'string' && effect.length) ? effect : current.effect;

    await run(`UPDATE diagrams SET name=?, effect=?, updatedAt=? WHERE id=?`,
      [newName, newEffect, now, id]);

    // ONLY replace bones when client provided an array
    if (Array.isArray(bones)) {
      await run(`DELETE FROM bones WHERE diagramId=?`, [id]);

      const stmt = db.prepare(
        `INSERT INTO bones (id, diagramId, parentId, label, info) VALUES (?,?,?,?,?)`
      );
      for (const b of bones) {
        const bid = b.id || crypto.randomUUID();
        const parentId = b.parentId ?? null;
        const label = (b.label ?? '').toString();
        const info = (b.info ?? null);
        stmt.run([bid, id, parentId, label, info]);
      }
      stmt.finalize();
    }

    const d = await get(
      `SELECT id, ownerId, name, effect, createdAt, updatedAt
         FROM diagrams WHERE id=?`, [id]
    );
    const updatedBones = await all(
      `SELECT id, diagramId, parentId, label, info
         FROM bones WHERE diagramId=?`, [id]
    );
    res.json({ ...d, bones: updatedBones });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/diagrams/:id", requireUser, async (req, res) => {
  try {
    const id = req.params.id;

    // owner or editor can delete? Usually OWNER-only; adjust if you want editors allowed.
    const d0 = await get(`SELECT ownerId FROM diagrams WHERE id=?`, [id]);
    if (!d0) return res.status(404).json({ error: "Not found" });
    if (d0.ownerId !== req.user.id) return res.status(403).json({ error: "Forbidden" });

    await run(`DELETE FROM bones WHERE diagramId=?`, [id]);
    await run(`DELETE FROM permissions WHERE diagramId=?`, [id]);
    await run(`DELETE FROM diagrams WHERE id=?`, [id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// --- Sharing ---
app.post("/api/diagrams/:id/permissions", requireUser, async (req, res) => {
  try {
    const { id } = req.params;
    const { userId, role } = req.body || {};
    if (!userId || !['VIEWER','EDITOR'].includes(role)) {
      return res.status(400).json({ error: "userId and role (VIEWER|EDITOR) required" });
    }

    const d = await get(`SELECT ownerId FROM diagrams WHERE id=?`, [id]);
    if (!d) return res.status(404).json({ error: "Diagram not found" });
    if (d.ownerId !== req.user.id) return res.status(403).json({ error: "Forbidden" });

    await run(
      `INSERT OR REPLACE INTO permissions (diagramId, userId, role) VALUES (?,?,?)`,
      [id, userId, role]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// share by email (used by frontend)
app.post("/api/diagrams/:id/permissions/by-email", requireUser, async (req, res) => {
  try {
    const { id } = req.params;
    const { email, role } = req.body || {};
    if (!email || !['VIEWER','EDITOR'].includes(role)) {
      return res.status(400).json({ error: "email and role (VIEWER|EDITOR) required" });
    }

    const d = await get(`SELECT ownerId FROM diagrams WHERE id=?`, [id]);
    if (!d) return res.status(404).json({ error: "Diagram not found" });
    if (d.ownerId !== req.user.id) return res.status(403).json({ error: "Forbidden" });

    const u = await get(`SELECT id FROM users WHERE email=?`, [email.toLowerCase()]);
    if (!u) return res.status(404).json({ error: "User not found" });

    await run(
      `INSERT OR REPLACE INTO permissions (diagramId, userId, role) VALUES (?,?,?)`,
      [id, u.id, role]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/diagrams/:id/permissions/:userId", requireUser, async (req, res) => {
  try {
    const { id, userId } = req.params;

    const d = await get(`SELECT ownerId FROM diagrams WHERE id=?`, [id]);
    if (!d) return res.status(404).json({ error: "Diagram not found" });
    if (d.ownerId !== req.user.id) return res.status(403).json({ error: "Forbidden" });

    await run(`DELETE FROM permissions WHERE diagramId=? AND userId=?`, [id, userId]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// --- start ---
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
