/**
 * Mengembalikan tanggal kalender WIB (YYYY-MM-DD) dari objek Date.
 */
function getWibDateString(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(date);
}

/**
 * Menggeser tanggal ISO kalender (YYYY-MM-DD) sebanyak deltaDays hari.
 */
function shiftIsoDate(isoDate, deltaDays) {
    const [year, month, day] = isoDate.split('-').map(Number);
    const utcDate = new Date(Date.UTC(year, month - 1, day + deltaDays));
    return utcDate.toISOString().slice(0, 10);
}

/**
 * Menghitung selisih hari inklusif antara dua tanggal ISO kalender (YYYY-MM-DD).
 */
function diffIsoDaysInclusive(startDate, endDate) {
    const startMs = Date.parse(`${startDate}T00:00:00Z`);
    const endMs = Date.parse(`${endDate}T00:00:00Z`);
    return Math.floor((endMs - startMs) / 86400000) + 1;
}

module.exports = {
    getWibDateString,
    shiftIsoDate,
    diffIsoDaysInclusive,
};
