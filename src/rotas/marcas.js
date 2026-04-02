const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');

// GET /api/marcas
router.get('/', async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM marcas WHERE ativo = true ORDER BY nome');
        res.json({ data: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/marcas
router.post('/', authMiddleware, async (req, res) => {
    try {
        const { nome } = req.body;
        if (!nome) return res.status(400).json({ error: 'Nome é obrigatório' });

        // Verificar se já existe (mesmo inativa)
        const { rows: existing } = await pool.query('SELECT * FROM marcas WHERE LOWER(nome) = LOWER($1)', [nome.trim()]);
        if (existing.length > 0) {
            await pool.query(`UPDATE marcas SET ativo=true, updated_at=NOW() WHERE id=$1`, [existing[0].id]);
            const { rows } = await pool.query('SELECT * FROM marcas WHERE id = $1', [existing[0].id]);
            return res.status(200).json(rows[0]);
        }

        const { rows } = await pool.query('INSERT INTO marcas (nome) VALUES ($1) RETURNING *', [nome.trim()]);
        res.status(201).json(rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/marcas/:id
router.delete('/:id', authMiddleware, async (req, res) => {
    try {
        await pool.query(`UPDATE marcas SET ativo = false, updated_at = NOW() WHERE id = $1`, [req.params.id]);
        res.json({ message: 'Marca desativada' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
