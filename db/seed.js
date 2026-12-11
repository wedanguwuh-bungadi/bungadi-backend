const pool = require("../src/config/db");

async function seedTables() {
    for (let i = 1; i <= 18; i += 1) {
        const code = `M${String(i).padStart(2, "0")}`;
        const name = `Meja ${i}`;

        await pool.query(
            `INSERT INTO tables (code, name) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING`,
            [code, name],
        );
    }
    console.log("seed 18 meja selesai.");
}

async function main() {
    try {
        await seedTables();
    } catch (error) {
        console.error("Gagal seeding:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

main();
