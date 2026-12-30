const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

const JWT_SECRET = process.env.JWT_SECRET || 'cipba_d2_secret_key_2026';
const PORT = process.env.PORT || 10000;

// PostgreSQL Connection Pool (Render managed DB)
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && !process.env.DATABASE_URL.includes('localhost') ? { rejectUnauthorized: false } : false
});

// Initial Database Schema Setup
async function initDb() {
  const client = await pool.connect();
  try {
    console.log("Initializing Render PostgreSQL Database...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS usuarios (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        nombre TEXT NOT NULL,
        rol TEXT NOT NULL DEFAULT 'consulta',
        activo BOOLEAN NOT NULL DEFAULT true,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS notas (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        numero_correlativo TEXT UNIQUE NOT NULL,
        tipo TEXT NOT NULL DEFAULT 'recibida',
        fecha_emision DATE NOT NULL DEFAULT CURRENT_DATE,
        fecha_recepcion DATE,
        remitente TEXT NOT NULL,
        destinatario TEXT NOT NULL,
        asunto TEXT NOT NULL,
        cuerpo_nota TEXT,
        numero_expediente TEXT,
        estado TEXT NOT NULL DEFAULT 'archivada',
        es_importada BOOLEAN NOT NULL DEFAULT false,
        responsable_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS vinculos_notas (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        nota_origen_id UUID NOT NULL REFERENCES notas(id) ON DELETE CASCADE,
        nota_relacionada_id UUID NOT NULL REFERENCES notas(id) ON DELETE CASCADE,
        tipo_relacion TEXT NOT NULL DEFAULT 'antecedente',
        creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS archivos (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        nota_id UUID NOT NULL REFERENCES notas(id) ON DELETE CASCADE,
        nombre_original TEXT NOT NULL,
        contenido_base64 TEXT NOT NULL,
        tipo_mime TEXT,
        tamano_bytes BIGINT,
        subido_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_notas_num ON notas(numero_correlativo);
      CREATE INDEX IF NOT EXISTS idx_notas_fecha ON notas(fecha_emision);
      CREATE INDEX IF NOT EXISTS idx_notas_tipo ON notas(tipo);
    `);

    // Ensure default test users exist
    const defaultUsers = [
      { email: 'admin@colegio.org', pass: 'INTERnet1985', nombre: 'Administrador', rol: 'admin' },
      { email: 'mesa@colegio.org', pass: 'mesa123', nombre: 'Comunicación', rol: 'comunicacion' },
      { email: 'tramite@colegio.org', pass: 'tramite123', nombre: 'Técnica', rol: 'tecnica' },
      { email: 'consulta@colegio.org', pass: 'consulta123', nombre: 'Presidencia', rol: 'presidencia' }
    ];

    for (const u of defaultUsers) {
      const hash = bcrypt.hashSync(u.pass, 8);
      await client.query(`
        INSERT INTO usuarios (email, password_hash, nombre, rol, activo)
        VALUES ($1, $2, $3, $4, true)
        ON CONFLICT (email) DO NOTHING;
      `, [u.email, hash, u.nombre, u.rol]);
    }

    console.log('Database initialized successfully with default users!');
  } catch (err) {
    console.error('Error initializing database:', err);
  } finally {
    client.release();
  }
}

// Auth Middleware
function authMiddleware(req, res, next) {
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token requerido' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Token inválido' });
  }
}

// ================= ENDPOINTS =================

// Healthcheck
app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'CIPBA D2 Backend' }));

// Auth Login
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const result = await pool.query('SELECT * FROM usuarios WHERE email = $1', [email]);
    if (result.rows.length === 0) return res.status(400).json({ error: 'Usuario no encontrado' });

    const user = result.rows[0];
    if (user.activo === false) return res.status(403).json({ error: 'Cuenta inactiva' });

    const isValid = bcrypt.compareSync(password, user.password_hash);
    if (!isValid) return res.status(400).json({ error: 'Contraseña incorrecta' });

    const token = jwt.sign({ id: user.id, email: user.email, rol: user.rol, nombre: user.nombre }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, email: user.email, nombre: user.nombre, rol: user.rol } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List Notes (Recent)
app.get('/api/notas', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const result = await pool.query('SELECT * FROM notas ORDER BY fecha_emision DESC, creado_en DESC LIMIT $1', [limit]);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Search Notes
app.get('/api/notas/search', async (req, res) => {
  const { texto, estado, tipo, desde, hasta } = req.query;
  try {
    let whereClauses = [];
    let params = [];
    let pIdx = 1;

    if (texto) {
      whereClauses.push(`(
        numero_correlativo ILIKE $${pIdx} OR
        asunto ILIKE $${pIdx} OR
        remitente ILIKE $${pIdx} OR
        destinatario ILIKE $${pIdx} OR
        cuerpo_nota ILIKE $${pIdx} OR
        numero_expediente ILIKE $${pIdx}
      )`);
      params.push(`%${texto.trim()}%`);
      pIdx++;
    }

    if (estado) {
      whereClauses.push(`estado = $${pIdx}`);
      params.push(estado);
      pIdx++;
    }

    if (tipo) {
      whereClauses.push(`tipo = $${pIdx}`);
      params.push(tipo);
      pIdx++;
    }

    if (desde) {
      whereClauses.push(`fecha_emision >= $${pIdx}`);
      params.push(desde);
      pIdx++;
    }

    if (hasta) {
      whereClauses.push(`fecha_emision <= $${pIdx}`);
      params.push(hasta);
      pIdx++;
    }

    const whereStr = whereClauses.length > 0 ? 'WHERE ' + whereClauses.join(' AND ') : '';
    const sql = `SELECT * FROM notas ${whereStr} ORDER BY fecha_emision DESC LIMIT 200`;

    const result = await pool.query(sql, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Note Detail by ID
app.get('/api/notas/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const notaRes = await pool.query('SELECT * FROM notas WHERE id = $1', [id]);
    if (notaRes.rows.length === 0) return res.status(404).json({ error: 'Nota no encontrada' });

    const vincRes = await pool.query(`
      SELECT v.*,
             o.numero_correlativo as origen_num, o.asunto as origen_asunto,
             r.numero_correlativo as rel_num, r.asunto as rel_asunto
      FROM vinculos_notas v
      LEFT JOIN notas o ON v.nota_origen_id = o.id
      LEFT JOIN notas r ON v.nota_relacionada_id = r.id
      WHERE v.nota_origen_id = $1 OR v.nota_relacionada_id = $1
    `, [id]);

    const archRes = await pool.query('SELECT id, nota_id, nombre_original, tipo_mime, tamano_bytes, subido_en FROM archivos WHERE nota_id = $1', [id]);

    res.json({
      nota: notaRes.rows[0],
      vinculos: vincRes.rows,
      archivos: archRes.rows
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create Note
app.post('/api/notas', async (req, res) => {
  const { tipo, fecha_emision, fecha_recepcion, remitente, destinatario, asunto, cuerpo_nota, numero_expediente, estado, responsable_id } = req.body;
  try {
    const year = fecha_emision ? fecha_emision.split('-')[0] : new Date().getFullYear();
    const prefix = tipo === 'recibida' ? 'E' : tipo === 'enviada' ? 'S' : 'I';

    const countRes = await pool.query('SELECT COUNT(*) FROM notas WHERE tipo = $1 AND EXTRACT(YEAR FROM fecha_emision) = $2', [tipo, year]);
    const nextSeq = String(parseInt(countRes.rows[0].count) + 1).padStart(4, '0');
    const numCorrelativo = `${prefix}-${year}-${nextSeq}`;

    const sql = `
      INSERT INTO notas (numero_correlativo, tipo, fecha_emision, fecha_recepcion, remitente, destinatario, asunto, cuerpo_nota, numero_expediente, estado, responsable_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING *;
    `;

    const result = await pool.query(sql, [numCorrelativo, tipo, fecha_emision, fecha_recepcion || null, remitente, destinatario, asunto, cuerpo_nota || null, numero_expediente || null, estado || 'pendiente', responsable_id || null]);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Users List & Management
app.get('/api/usuarios', async (req, res) => {
  try {
    const result = await pool.query('SELECT id, email, nombre, rol, activo, creado_en FROM usuarios ORDER BY nombre');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/usuarios', async (req, res) => {
  const { email, password, nombre, rol } = req.body;
  try {
    const hash = bcrypt.hashSync(password, 8);
    const result = await pool.query(`
      INSERT INTO usuarios (email, password_hash, nombre, rol, activo)
      VALUES ($1, $2, $3, $4, true)
      RETURNING id, email, nombre, rol, activo, creado_en;
    `, [email, hash, nombre, rol || 'consulta']);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/usuarios/:id', async (req, res) => {
  const { id } = req.params;
  const { nombre, rol, activo } = req.body;
  try {
    const result = await pool.query(`
      UPDATE usuarios SET nombre = $1, rol = $2, activo = $3
      WHERE id = $4
      RETURNING id, email, nombre, rol, activo;
    `, [nombre, rol, activo, id]);
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Start Server & Init DB
app.listen(PORT, async () => {
  console.log(`CIPBA D2 Backend listening on port ${PORT}`);
  if (process.env.DATABASE_URL) {
    await initDb();
  }
});
