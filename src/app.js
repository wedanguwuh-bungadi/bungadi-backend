const express = require('express');
const cors = require('cors');
const { createCorsOriginValidator } = require('./config/cors');
const apiRoutes = require('./routes');
const notFound = require('./middlewares/not-found');
const errorHandler = require('./middlewares/error-handler');

const app = express();

app.use(
    cors({
        origin: createCorsOriginValidator(),
        credentials: true,
    }),
);

app.use(express.json());

app.use('/api/v1', apiRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
