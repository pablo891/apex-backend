const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');

// GET /api/configuracoes
router.get('/', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM configuracoes');
        const obj = {};
        rows.forEach(c => obj[c.chave] = c.valor);
        res.json(obj);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/configuracoes/whatsapp (public)
router.get('/whatsapp', async (req, res) => {
    try {
        const { rows } = await pool.query("SELECT valor FROM configuracoes WHERE chave = 'whatsapp'");
        res.json({ whatsapp: rows[0]?.valor || '' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/configuracoes
router.put('/', authMiddleware, async (req, res) => {
    try {
        const configs = req.body;
        for (const [chave, valor] of Object.entries(configs)) {
            await pool.query(
                'INSERT INTO configuracoes (chave, valor) VALUES ($1, $2) ON CONFLICT(chave) DO UPDATE SET valor = EXCLUDED.valor',
                [chave, String(valor)]
            );
        }
        res.json({ message: 'Configurações atualizadas' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
