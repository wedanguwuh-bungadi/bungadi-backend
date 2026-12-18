require('dotenv').config();
const http = require('http');
const app = require('./app');
const pool = require('./config/db');
const { initSocket } = require('./socket');

const PORT = Number(process.env.PORT) || 3000;
const server = http.createServer(app);
const io = initSocket(server, app);

async function startServer() {
    try {
        await pool.query('SELECT 1');
        console.log('PostgreSQL terhubung.');
    } catch (err) {
        console.error('Peringatan: PostgreSQL belum terhubung saat startup:', err.message);
    }

    server.listen(PORT, () => {
        console.log(`Server berjalan di http://localhost:${PORT}`);
    });
}

function shutdown(signal) {
    console.log(`Menerima ${signal}, menutup server...`);
    io.close(async () => {
        await pool.end();
        process.exit(0);
    });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
