const { Pool } = require('pg');

const pool = new Pool({
  connectionString: 'postgresql://cipba_admin:cGw8lhdqtpokJCER3Cb88nCNnMaukK8J@dpg-dcpqj43rjlhs738fud5g-a.oregon-postgres.render.com/cipba_d2_db',
  ssl: { rejectUnauthorized: false }
});

async function checkCount() {
  const client = await pool.connect();
  try {
    const res = await client.query('SELECT count(*) FROM notas');
    console.log(`TOTAL NOTES IN RENDER POSTGRESQL: ${res.rows[0].count}`);
  } catch (err) {
    console.error("Error counting:", err);
  } finally {
    client.release();
    pool.end();
  }
}

checkCount();
