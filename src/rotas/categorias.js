const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');

// GET /api/categorias
router.get('/', async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM categorias WHERE ativo = true ORDER BY nome');
        res.json({ data: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/categorias
router.post('/', authMiddleware, async (req, res) => {
    try {
        const { nome, descricao, icone } = req.body;
        if (!nome) return res.status(400).json({ error: 'Nome é obrigatório' });

        // Verificar se já existe (mesmo inativa)
        const { rows: existing } = await pool.query('SELECT * FROM categorias WHERE LOWER(nome) = LOWER($1)', [nome.trim()]);
        if (existing.length > 0) {
            // Reativar a existente
            await pool.query(
                `UPDATE categorias SET ativo=true, descricao=COALESCE($1,descricao), icone=COALESCE($2,icone), updated_at=NOW() WHERE id=$3`,
                [descricao || null, icone || null, existing[0].id]
            );
            const { rows } = await pool.query('SELECT * FROM categorias WHERE id = $1', [existing[0].id]);
            return res.status(200).json(rows[0]);
        }

        const { rows } = await pool.query(
            'INSERT INTO categorias (nome, descricao, icone) VALUES ($1, $2, $3) RETURNING *',
            [nome.trim(), descricao || '', icone || '']
        );
        res.status(201).json(rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/categorias/:id
router.put('/:id', authMiddleware, async (req, res) => {
    try {
        const { nome, descricao, icone, ativo } = req.body;
        await pool.query(
            `UPDATE categorias SET nome=COALESCE($1,nome), descricao=COALESCE($2,descricao), icone=COALESCE($3,icone), ativo=COALESCE($4,ativo), updated_at=NOW() WHERE id=$5`,
            [nome, descricao, icone, ativo !== undefined ? (ativo ? true : false) : null, req.params.id]
        );
        const { rows } = await pool.query('SELECT * FROM categorias WHERE id = $1', [req.params.id]);
        res.json(rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/categorias/:id
router.delete('/:id', authMiddleware, async (req, res) => {
    try {
        await pool.query(`UPDATE categorias SET ativo = false, updated_at = NOW() WHERE id = $1`, [req.params.id]);
        res.json({ message: 'Categoria desativada' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
