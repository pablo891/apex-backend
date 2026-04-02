const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');

// GET /api/clientes
router.get('/', authMiddleware, async (req, res) => {
    try {
        const { busca, page = 1, limit = 20 } = req.query;
        let sql = 'SELECT * FROM clientes WHERE 1=1';
        const params = [];
        let idx = 1;
        if (busca) {
            sql += ` AND (nome ILIKE $${idx} OR cpf ILIKE $${idx} OR telefone ILIKE $${idx} OR email ILIKE $${idx})`;
            params.push(`%${busca}%`);
            idx++;
        }
        sql += ' ORDER BY nome ASC';
        const offset = (page - 1) * limit;
        sql += ` LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(parseInt(limit), parseInt(offset));

        const { rows: clientes } = await pool.query(sql, params);
        const { rows: countRows } = await pool.query('SELECT COUNT(*) as total FROM clientes');
        const total = parseInt(countRows[0].total);
        res.json({ data: clientes, total });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/clientes/:id
router.get('/:id', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM clientes WHERE id = $1', [req.params.id]);
        const cliente = rows[0];
        if (!cliente) return res.status(404).json({ error: 'Cliente não encontrado' });
        const { rows: vendas } = await pool.query(`SELECT v.*,
      (SELECT STRING_AGG(p.nome, ', ') FROM venda_itens vi JOIN produtos p ON vi.produto_id = p.id WHERE vi.venda_id = v.id) as produtos_nomes
      FROM vendas v WHERE v.cliente_id = $1 ORDER BY v.created_at DESC`, [req.params.id]);
        res.json({ ...cliente, vendas });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/clientes
router.post('/', authMiddleware, async (req, res) => {
    try {
        const { nome, cpf, telefone, email, endereco_rua, endereco_numero, endereco_bairro, endereco_cidade, endereco_estado, endereco_cep, data_nascimento, tags, observacoes } = req.body;
        if (!nome) return res.status(400).json({ error: 'Nome é obrigatório' });
        if (cpf) {
            const { rows } = await pool.query('SELECT id FROM clientes WHERE cpf = $1', [cpf]);
            if (rows.length > 0) return res.status(409).json({ error: 'CPF já cadastrado' });
        }
        const { rows: [created] } = await pool.query(
            `INSERT INTO clientes (nome, cpf, telefone, email, endereco_rua, endereco_numero, endereco_bairro, endereco_cidade, endereco_estado, endereco_cep, data_nascimento, tags, observacoes)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
            [nome, cpf || null, telefone || null, email || null, endereco_rua || null, endereco_numero || null,
                endereco_bairro || null, endereco_cidade || null, endereco_estado || null, endereco_cep || null,
                data_nascimento || null, JSON.stringify(tags || []), observacoes || null]
        );
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/clientes/:id
router.put('/:id', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM clientes WHERE id = $1', [req.params.id]);
        const existing = rows[0];
        if (!existing) return res.status(404).json({ error: 'Cliente não encontrado' });
        const { nome, cpf, telefone, email, endereco_rua, endereco_numero, endereco_bairro, endereco_cidade, endereco_estado, endereco_cep, data_nascimento, tags, observacoes } = req.body;
        await pool.query(
            `UPDATE clientes SET nome=$1, cpf=$2, telefone=$3, email=$4, endereco_rua=$5, endereco_numero=$6, endereco_bairro=$7, endereco_cidade=$8, endereco_estado=$9, endereco_cep=$10, data_nascimento=$11, tags=$12, observacoes=$13, updated_at=NOW() WHERE id = $14`,
            [
                nome || existing.nome, cpf !== undefined ? cpf : existing.cpf, telefone !== undefined ? telefone : existing.telefone,
                email !== undefined ? email : existing.email, endereco_rua || existing.endereco_rua, endereco_numero || existing.endereco_numero,
                endereco_bairro || existing.endereco_bairro, endereco_cidade || existing.endereco_cidade, endereco_estado || existing.endereco_estado,
                endereco_cep || existing.endereco_cep, data_nascimento || existing.data_nascimento,
                tags ? JSON.stringify(tags) : existing.tags, observacoes !== undefined ? observacoes : existing.observacoes, req.params.id
            ]
        );
        const { rows: [updated] } = await pool.query('SELECT * FROM clientes WHERE id = $1', [req.params.id]);
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/clientes/:id
router.delete('/:id', authMiddleware, async (req, res) => {
    try {
        await pool.query('DELETE FROM clientes WHERE id = $1', [req.params.id]);
        res.json({ message: 'Cliente removido' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
