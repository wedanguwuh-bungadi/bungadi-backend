const pool = require('../config/db');

/**
 * Menjalankan operasi database dalam satu transaksi BEGIN/COMMIT dengan rollback otomatis saat gagal.
 */
async function withTransaction(work) {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        try {
            await client.query('ROLLBACK');
        } catch (_rollbackErr) {
            // Biarkan error utama yang diteruskan ke pemanggil
        }
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    withTransaction,
};
