const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const { initializeDatabase } = require('./banco-dados');

const app = express();

// Middleware
const defaultOrigins = [
    'http://localhost:5173',
    'http://localhost:3000',
    'https://apeximports.com.br',
    'https://www.apeximports.com.br',
];
const envOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    : [];
const allowedOrigins = [...new Set([...defaultOrigins, ...envOrigins])];

app.use(
    cors({
        origin: (origin, cb) => {
            // Se não houver origin (ex: ferramentas de teste) ou se a origin estiver na lista 
            // ou se o curinga "*" estiver presente na lista de permitidos.
            if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
                return cb(null, true);
            }
            console.error(`🔴 CORS Bloqueado para a origin: ${origin}`);
            return cb(new Error('Not allowed by CORS'));
        },
        credentials: true,
    })
);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Serve uploaded files
const uploadDir = path.resolve(process.env.UPLOAD_DIR || './uploads');
app.use('/uploads', express.static(uploadDir));

// Routes
app.use('/api/auth', require('./rotas/autenticacao'));
app.use('/api/produtos', require('./rotas/produtos'));
app.use('/api/clientes', require('./rotas/clientes'));
app.use('/api/vendas', require('./rotas/vendas'));
app.use('/api/despesas', require('./rotas/despesas'));
app.use('/api/entradas', require('./rotas/entradas'));
app.use('/api/dashboard', require('./rotas/painel'));
app.use('/api/categorias', require('./rotas/categorias'));
app.use('/api/marcas', require('./rotas/marcas'));
app.use('/api/configuracoes', require('./rotas/configuracoes'));
app.use('/api/conta', require('./rotas/conta'));
app.use('/api/relatorios', require('./rotas/relatorios'));

// Health check
app.get('/api/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// Error handler
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ error: 'Erro interno do servidor' });
});

const PORT = process.env.PORT || 3001;

(async () => {
    try {
        await initializeDatabase();
        console.log('✅ Database initialized');
        app.listen(PORT, () => {
            console.log(`🚀 Apex Imports API running on http://localhost:${PORT}`);
        });
    } catch (err) {
        console.error('❌ Failed to initialize database:', err);
        process.exit(1);
    }
})();
