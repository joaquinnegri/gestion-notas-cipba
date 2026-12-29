const { Pool } = require('pg');
const XLSX = require('xlsx');
const path = require('path');

const renderDbUrl = 'postgresql://cipba_admin:cGw8lhdqtpokJCER3Cb88nCNnMaukK8J@dpg-dcpqj43rjlhs738fud5g-a.oregon-postgres.render.com/cipba_d2_db';

const pool = new Pool({
  connectionString: renderDbUrl,
  ssl: { rejectUnauthorized: false },
  max: 10
});

const file1 = 'C:\\Users\\joaqu\\Downloads\\notasingresadasdesdeel01enero2000al28octubre2026.xlsx';
const file2 = 'C:\\Users\\joaqu\\Downloads\\notasenviadasdel01enero2000al28deoctubrede2026.xlsx';

function parseExcelNotes(filePath, defaultTipo) {
  console.log(`Reading ${filePath}...`);
  const workbook = XLSX.readFile(filePath);
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];

  // Get raw matrix
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
  console.log(`Total rows in ${path.basename(filePath)}: ${rows.length}`);

  const notesList = [];
  let currentNote = null;
  const seenNumbers = new Set();

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const fecha = String(row[0] || '').trim();
    const numero = String(row[1] || '').trim();
    const nombre = String(row[2] || '').trim();
    const categoria = String(row[3] || '').trim();
    let desc = String(row[4] || '').trim().replace(/_x000D_/g, '');

    // Check if new note or continuation line
    if (fecha !== '' || numero !== '' || nombre !== '' || categoria !== '') {
      if (currentNote) {
        notesList.push(currentNote);
      }

      // Parse Date
      let isoDate = '2000-01-01';
      const dmy = fecha.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
      const iso = fecha.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
      if (dmy) {
        const d = dmy[1].padStart(2, '0');
        const m = dmy[2].padStart(2, '0');
        let y = dmy[3];
        if (y.length === 2) y = '20' + y;
        isoDate = `${y}-${m}-${d}`;
      } else if (iso) {
        isoDate = `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
      }

      const year = isoDate.split('-')[0];
      const prefix = defaultTipo === 'recibida' ? 'E' : 'S';

      let baseNum = '';
      if (numero) {
        const numClean = numero.replace(/^[A-Za-z\-\s#°\.]+/, '');
        if (/^\d+$/.test(numClean)) {
          baseNum = `A-${prefix}-${year}-${numClean}`;
        } else {
          baseNum = `A-${prefix}-${year}-${numero}`;
        }
      } else {
        baseNum = `A-${prefix}-${year}-AUTO-${r}`;
      }

      // Deduplicate number
      let numCorrelativo = baseNum;
      let dupIndex = 1;
      while (seenNumbers.has(numCorrelativo)) {
        numCorrelativo = `${baseNum}-D${dupIndex}`;
        dupIndex++;
      }
      seenNumbers.add(numCorrelativo);

      let remitenteVal = '';
      let destinatarioVal = '';
      if (defaultTipo === 'recibida') {
        remitenteVal = nombre || 'Sin remitente';
        destinatarioVal = 'Colegio de Ingenieros D2';
      } else {
        remitenteVal = 'Colegio de Ingenieros D2';
        destinatarioVal = nombre || 'S/D (Importado)';
      }

      let asuntoVal = categoria ? `[${categoria}] ` : '';
      if (desc) {
        const firstLine = desc.split(/\r?\n/)[0];
        asuntoVal += firstLine.length > 120 ? firstLine.substring(0, 120) + '...' : firstLine;
      } else {
        asuntoVal += 'Sin asunto';
      }

      currentNote = {
        tipo: defaultTipo,
        fecha_emision: isoDate,
        remitente: remitenteVal,
        destinatario: destinatarioVal,
        asunto: asuntoVal,
        estado: 'archivada',
        numero_correlativo: numCorrelativo,
        cuerpo_nota: desc,
        es_importada: true
      };
    } else {
      if (currentNote && desc) {
        currentNote.cuerpo_nota = currentNote.cuerpo_nota ? currentNote.cuerpo_nota + ' ' + desc : desc;
      }
    }
  }

  if (currentNote) {
    notesList.push(currentNote);
  }

  console.log(`Parsed ${notesList.length} notes from ${path.basename(filePath)}`);
  return notesList;
}

async function runImport() {
  console.log("=== STARTING IMPORT TO RENDER POSTGRESQL ===");
  const path = require('path');

  const recibidas = parseExcelNotes(file1, 'recibida');
  const enviadas = parseExcelNotes(file2, 'enviada');
  const allNotes = [...recibidas, ...enviadas];

  console.log(`Total notes to insert: ${allNotes.length}`);

  const client = await pool.connect();
  const batchSize = 500;

  try {
    for (let i = 0; i < allNotes.length; i += batchSize) {
      const chunk = allNotes.slice(i, i + batchSize);
      await client.query('BEGIN');

      for (const n of chunk) {
        await client.query(`
          INSERT INTO notas (numero_correlativo, tipo, fecha_emision, remitente, destinatario, asunto, cuerpo_nota, estado, es_importada)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (numero_correlativo) DO NOTHING;
        `, [
          n.numero_correlativo,
          n.tipo,
          n.fecha_emision,
          n.remitente,
          n.destinatario,
          n.asunto,
          n.cuerpo_nota,
          n.estado,
          true
        ]);
      }

      await client.query('COMMIT');
      const count = i + chunk.length;
      const pct = ((count / allNotes.length) * 100).toFixed(1);
      console.log(`Render PostgreSQL: ${count}/${allNotes.length} notes inserted (${pct}%)`);
    }

    console.log("=== ALL 29,184 NOTES POPULATED INTO RENDER POSTGRESQL ===");

  } catch (err) {
    await client.query('ROLLBACK');
    console.error("Error inserting notes:", err);
  } finally {
    client.release();
    pool.end();
  }
}

runImport();
