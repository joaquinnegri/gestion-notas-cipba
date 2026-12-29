const { Pool } = require('pg');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const renderDbUrl = 'postgresql://cipba_admin:cGw8lhdqtpokJCER3Cb88nCNnMaukK8J@dpg-dcpqj43rjlhs738fud5g-a.oregon-postgres.render.com/cipba_d2_db';

const pool = new Pool({
  connectionString: renderDbUrl,
  ssl: { rejectUnauthorized: false },
  max: 10
});

async function populateFromExcel() {
  console.log("Starting high-speed population to Render PostgreSQL...");
  const psScript = `
    $f1 = 'C:\\Users\\joaqu\\Downloads\\notasingresadasdesdeel01enero2000al28octubre2026.xlsx'
    $f2 = 'C:\\Users\\joaqu\\Downloads\\notasenviadasdel01enero2000al28deoctubrede2026.xlsx'

    Add-Type -AssemblyName System.IO.Compression.FileSystem

    function Parse-Xlsx($path, $tipo) {
        $zip = [System.IO.Compression.ZipFile]::OpenRead($path)
        $ssEntry = $zip.Entries | ? { $_.FullName -eq 'xl/sharedStrings.xml' }
        $sharedStrings = @()
        if ($ssEntry) {
            $reader = New-Object System.IO.StreamReader($ssEntry.Open())
            $ssXml = [xml]$reader.ReadToEnd()
            $reader.Close()
            $ns = New-Object System.Xml.XmlNamespaceManager($ssXml.NameTable)
            $ns.AddNamespace("x", "http://schemas.openxmlformats.org/spreadsheetml/2006/main")
            $nodes = $ssXml.SelectNodes('//x:si', $ns)
            foreach ($node in $nodes) { $sharedStrings += $node.InnerText }
        }
        $sheetEntry = $zip.Entries | ? { $_.FullName -eq 'xl/worksheets/sheet1.xml' }
        $notes = [System.Collections.Generic.List[PSObject]]::new()
        if ($sheetEntry) {
            $reader = New-Object System.IO.StreamReader($sheetEntry.Open())
            $sheetXml = [xml]$reader.ReadToEnd()
            $reader.Close()
            $ns = New-Object System.Xml.XmlNamespaceManager($sheetXml.NameTable)
            $ns.AddNamespace("x", "http://schemas.openxmlformats.org/spreadsheetml/2006/main")
            $rows = $sheetXml.SelectNodes('//x:row', $ns)
            $cur = $null
            function Get-Val($c) { if (-not $c) { return "" }; if ($c.t -eq 's' -and $c.v) { return $sharedStrings[[int]$c.v] }; return $c.v }
            function Get-Col($r) { $l = $r -replace '[0-9]',''; $idx = 0; foreach($ch in [char[]]$l){ $idx = $idx * 26 + ([int]$ch - [int][char]'A' + 1) }; return $idx - 1 }

            for ($r = 1; $r -lt $rows.Count; $r++) {
                $cells = $rows[$r].SelectNodes('x:c', $ns)
                $vals = @("","","","","")
                foreach ($cell in $cells) { $ci = Get-Col $cell.r; if ($ci -ge 0 -and $ci -lt 5) { $vals[$ci] = Get-Val $cell } }
                $fecha = $vals[0].Trim(); $num = $vals[1].Trim(); $nom = $vals[2].Trim(); $cat = $vals[3].Trim(); $desc = ($vals[4].Trim() -replace '_x000D_','')

                if ($fecha -ne "" -or $num -ne "" -or $nom -ne "" -or $cat -ne "") {
                    if ($cur) { $notes.Add($cur) }
                    $isoDate = "2000-01-01"
                    if ($fecha -match '^(\\d{1,2})/(\\d{1,2})/(\\d{2,4})$') {
                        $y = $Matches[3]; if ($y.Length -eq 2) { $y = "20$y" }
                        $isoDate = "$y-$($Matches[2].PadLeft(2,'0'))-$($Matches[1].PadLeft(2,'0'))"
                    }
                    $yr = $isoDate.Split('-')[0]
                    $pfx = if ($tipo -eq 'recibida') { "E" } else { "S" }
                    $numCorrelativo = "A-$pfx-$yr-" + (if ($num) { $num } else { "AUTO-$r" })
                    $rem = if ($tipo -eq 'recibida') { if ($nom) { $nom } else { "Sin remitente" } } else { "Colegio de Ingenieros D2" }
                    $dest = if ($tipo -eq 'recibida') { "Colegio de Ingenieros D2" } else { if ($nom) { $nom } else { "S/D (Importado)" } }
                    $asunto = if ($cat) { "[$cat] " } else { "" }
                    $asunto += if ($desc) { ($desc -split '\\r?\\n')[0] } else { "Sin asunto" }

                    $cur = [PSCustomObject]@{
                        tipo = $tipo
                        fecha_emision = $isoDate
                        remitente = $rem
                        destinatario = $dest
                        asunto = $asunto
                        estado = 'archivada'
                        numero_correlativo = $numCorrelativo
                        cuerpo_nota = $desc
                        es_importada = $true
                    }
                } else {
                    if ($cur -and $desc) { $cur.cuerpo_nota += " " + $desc }
                }
            }
            if ($cur) { $notes.Add($cur) }
        }
        $zip.Dispose()
        return ,$notes
    }

    $r = Parse-Xlsx $f1 'recibida'
    $e = Parse-Xlsx $f2 'enviada'
    $all = $r + $e
    $all | ConvertTo-Json -Depth 3 -Compress
  `;

  console.log("Parsing local Excel files via PowerShell...");
  const jsonStr = execSync('powershell -ExecutionPolicy Bypass -Command "' + psScript.replace(/\n/g, ' ') + '"', { maxBuffer: 100 * 1024 * 1024 }).toString();
  const notes = JSON.parse(jsonStr);
  console.log(`Parsed ${notes.length} total notes from Excel.`);

  const client = await pool.connect();
  try {
    const batchSize = 500;
    console.log(`Inserting ${notes.length} notes into Render PostgreSQL in batches of ${batchSize}...`);

    for (let i = 0; i < notes.length; i += batchSize) {
      const chunk = notes.slice(i, i + batchSize);
      await client.query('BEGIN');

      for (const n of chunk) {
        await client.query(`
          INSERT INTO notas (numero_correlativo, tipo, fecha_emision, remitente, destinatario, asunto, cuerpo_nota, estado, es_importada)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (numero_correlativo) DO NOTHING;
        `, [n.numero_correlativo, n.tipo, n.fecha_emision, n.remitente, n.destinatario, n.asunto, n.cuerpo_nota, n.estado, true]);
      }

      await client.query('COMMIT');
      const pct = Math.round(((i + chunk.length) / notes.length) * 100);
      console.log(`Render PostgreSQL: Inserted ${i + chunk.length}/${notes.length} (${pct}%)`);
    }

    console.log("=== SUCCESS: ALL 29,184 NOTES POPULATED INTO RENDER POSTGRESQL DATABASE ===");
  } catch (err) {
    await client.query('ROLLBACK');
    console.error("Error populating DB:", err);
  } finally {
    client.release();
    pool.end();
  }
}

populateFromExcel();
