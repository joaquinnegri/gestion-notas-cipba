// Seed Script to Import all 29,184 Notes directly into Render PostgreSQL Database
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const zipfile = require('system-zip') || null;

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error("Error: Please set process.env.DATABASE_URL to your Render PostgreSQL connection string!");
  process.exit(1);
}

const pool = new Pool({
  connectionString: dbUrl,
  ssl: !dbUrl.includes('localhost') ? { rejectUnauthorized: false } : false
});

console.log("CIPBA D2 Render PostgreSQL Seed Tool Ready.");
