const pool = require("../src/config/db");
require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
});

module.exports = pool;

async function main() {
    try {
        const result = await pool.query("SELECT NOW() AS waktu_db");
        console.log("Koneksi DB berhasil:", result.rows[0]);
    } catch (error) {
        console.error("Koneksi DB gagal:", error.message);
    } finally {
        await pool.end();
    }
}

main();
