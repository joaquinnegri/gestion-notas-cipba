const { Pool } = require('pg');

const pool = new Pool({
  connectionString: 'postgresql://cipba_admin:cGw8lhdqtpokJCER3Cb88nCNnMaukK8J@dpg-dcpqj43rjlhs738fud5g-a.oregon-postgres.render.com/cipba_d2_db',
  ssl: { rejectUnauthorized: false }
});

async function testInsert() {
  const client = await pool.connect();
  try {
    const res = await client.query(`
      INSERT INTO notas (numero_correlativo, tipo, fecha_emision, remitente, destinatario, asunto, cuerpo_nota, estado, es_importada)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (numero_correlativo) DO UPDATE SET asunto = EXCLUDED.asunto
      RETURNING *;
    `, ['TEST-RENDER-001', 'recibida', '2026-11-02', 'DII', 'Colegio de Ingenieros D2', 'Test Nota Render DB', 'Contenido de prueba', 'archivada', true]);

    console.log("SUCCESS! Inserted row in Render PostgreSQL:", res.rows[0]);
  } catch (err) {
    console.error("Error inserting:", err);
  } finally {
    client.release();
    pool.end();
  }
}

testInsert();
