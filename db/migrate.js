const fs = require('node:fs');
const path = require('node:path');
const pool = require('../src/config/db');

/**
 * Menjalankan db/schema.sql secara idempoten ke database target.
 */
async function main() {
    const schemaPath = path.join(__dirname, 'schema.sql');
    const sql = fs.readFileSync(schemaPath, 'utf-8');
    const client = await pool.connect();

    try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('COMMIT');
        console.log('Migrasi schema.sql selesai.');
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Gagal migrasi schema:', error.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

main();
