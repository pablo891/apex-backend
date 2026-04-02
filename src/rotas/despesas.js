const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');

// GET /api/despesas
router.get('/', authMiddleware, async (req, res) => {
    try {
        const { categoria, status, data_inicio, data_fim, page = 1, limit = 20 } = req.query;
        let sql = 'SELECT * FROM despesas WHERE 1=1';
        const params = [];
        let idx = 1;
        if (categoria) { sql += ` AND categoria = $${idx++}`; params.push(categoria); }
        if (status) { sql += ` AND status = $${idx++}`; params.push(status); }
        if (data_inicio) { sql += ` AND data >= $${idx++}`; params.push(data_inicio); }
        if (data_fim) { sql += ` AND data <= $${idx++}`; params.push(data_fim); }
        sql += ' ORDER BY data DESC';
        const offset = (page - 1) * limit;
        sql += ` LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(parseInt(limit), parseInt(offset));
        const { rows: despesas } = await pool.query(sql, params);
        const { rows: countRows } = await pool.query('SELECT COUNT(*) as total FROM despesas');
        const total = parseInt(countRows[0].total);
        res.json({ data: despesas, total });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/despesas
router.post('/', authMiddleware, async (req, res) => {
    try {
        const { descricao, categoria, valor, data, recorrente, periodicidade, status } = req.body;
        if (!descricao || !valor || !data) return res.status(400).json({ error: 'Descrição, valor e data são obrigatórios' });
        const { rows: [created] } = await pool.query(
            `INSERT INTO despesas (descricao, categoria, valor, data, recorrente, periodicidade, status) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
            [descricao, categoria || 'outros', valor, data, !!recorrente, periodicidade || null, status || 'pendente']
        );
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/despesas/:id
router.put('/:id', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM despesas WHERE id = $1', [req.params.id]);
        const existing = rows[0];
        if (!existing) return res.status(404).json({ error: 'Despesa não encontrada' });
        const { descricao, categoria, valor, data, recorrente, periodicidade, status } = req.body;
        await pool.query(
            `UPDATE despesas SET descricao=$1, categoria=$2, valor=$3, data=$4, recorrente=$5, periodicidade=$6, status=$7, updated_at=NOW() WHERE id = $8`,
            [descricao || existing.descricao, categoria || existing.categoria, valor !== undefined ? valor : existing.valor,
                data || existing.data, recorrente !== undefined ? !!recorrente : existing.recorrente,
                periodicidade !== undefined ? periodicidade : existing.periodicidade,
                status || existing.status, req.params.id]
        );
        const { rows: [updated] } = await pool.query('SELECT * FROM despesas WHERE id = $1', [req.params.id]);
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/despesas/:id
router.delete('/:id', authMiddleware, async (req, res) => {
    try {
        await pool.query('DELETE FROM despesas WHERE id = $1', [req.params.id]);
        res.json({ message: 'Despesa removida' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/despesas/resumo/mensal
router.get('/resumo/mensal', authMiddleware, async (req, res) => {
    try {
        const { rows: resumo } = await pool.query(`SELECT categoria, SUM(valor) as total, COUNT(*) as count
      FROM despesas WHERE TO_CHAR(data::timestamp, 'YYYY-MM') = TO_CHAR(NOW(), 'YYYY-MM')
      GROUP BY categoria ORDER BY total DESC`);
        const total = resumo.reduce((acc, r) => acc + parseFloat(r.total), 0);
        res.json({ categorias: resumo, total });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
