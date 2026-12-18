const STAFF_ROLES = Object.freeze({
    ADMIN: 'admin',
    KASIR: 'kasir',
    DAPUR: 'dapur',
});

const VALID_ROLES = Object.freeze(Object.values(STAFF_ROLES));

const BCRYPT_SALT_ROUNDS = 10;

module.exports = {
    STAFF_ROLES,
    VALID_ROLES,
    BCRYPT_SALT_ROUNDS,
};
