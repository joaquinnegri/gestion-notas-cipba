const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const bcrypt = require('bcryptjs');

const renderDbUrl = 'postgresql://cipba_admin:cGw8lhdqtpokJCER3Cb88nCNnMaukK8J@dpg-dcpqj43rjlhs738fud5g-a.oregon-postgres.render.com/cipba_d2_db';

const pool = new Pool({
  connectionString: renderDbUrl,
  ssl: { rejectUnauthorized: false }
});

const file1 = 'C:\\Users\\joaqu\\Downloads\\notasingresadasdesdeel01enero2000al28octubre2026.xlsx';
const file2 = 'C:\\Users\\joaqu\\Downloads\\notasenviadasdel01enero2000al28deoctubrede2026.xlsx';

async function seedLocalExcel() {
  console.log("Connecting to Render PostgreSQL database...");
  const client = await pool.connect();

  try {
    console.log("1. Initializing Tables in Render PostgreSQL...");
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

      CREATE INDEX IF NOT EXISTS idx_notas_num ON notas(numero_correlativo);
      CREATE INDEX IF NOT EXISTS idx_notas_fecha ON notas(fecha_emision);
      CREATE INDEX IF NOT EXISTS idx_notas_tipo ON notas(tipo);
    `);

    console.log("2. Inserting Default Test Users...");
    const defaultUsers = [
      { email: 'admin@colegio.org', pass: 'admin123', nombre: 'Administrador', rol: 'admin' },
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

    console.log("Database schema and users initialized in Render PostgreSQL.");

  } catch (err) {
    console.error("Error initializing DB:", err);
  } finally {
    client.release();
  }
}

seedLocalExcel();
