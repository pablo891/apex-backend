const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');
const { upload } = require('../intermediarios/envio');

// GET /api/produtos - list all (public for e-commerce, with filters)
router.get('/', async (req, res) => {
    try {
        const { categoria, marca, busca, ativo, estoque_baixo, ordenar, page = 1, limit = 20 } = req.query;
        let sql = `SELECT p.*, c.nome as categoria_nome, m.nome as marca_nome,
      COALESCE((SELECT SUM(v.estoque) FROM variacoes v WHERE v.produto_id = p.id), 0) as estoque_total
      FROM produtos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      LEFT JOIN marcas m ON p.marca_id = m.id WHERE 1=1`;
        const params = [];
        let idx = 1;

        if (ativo !== undefined) { sql += ` AND p.ativo = $${idx++}`; params.push(ativo === 'true'); }
        if (categoria) { sql += ` AND p.categoria_id = $${idx++}`; params.push(categoria); }
        if (marca) { sql += ` AND p.marca_id = $${idx++}`; params.push(marca); }
        if (busca) { sql += ` AND (p.nome ILIKE $${idx} OR p.sku ILIKE $${idx})`; params.push(`%${busca}%`); idx++; }

        if (ordenar === 'preco_asc') sql += ' ORDER BY p.preco_venda ASC';
        else if (ordenar === 'preco_desc') sql += ' ORDER BY p.preco_venda DESC';
        else if (ordenar === 'nome') sql += ' ORDER BY p.nome ASC';
        else if (ordenar === 'mais_vendidos') sql += ' ORDER BY p.total_vendas_mes DESC';
        else sql += ' ORDER BY p.created_at DESC';

        const offset = (page - 1) * limit;
        const countSql = sql.replace(/SELECT .* FROM/, 'SELECT COUNT(*) as total FROM');
        const { rows: countRows } = await pool.query(countSql, params);
        const total = parseInt(countRows[0]?.total) || 0;

        sql += ` LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(parseInt(limit), parseInt(offset));

        const { rows: produtos } = await pool.query(sql, params);

        res.json({ data: produtos, total, page: parseInt(page), totalPages: Math.ceil(total / limit) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/produtos/publicos - public products for e-commerce
router.get('/publicos', async (req, res) => {
    try {
        const { categoria, busca, ordenar, page = 1, limit = 20 } = req.query;
        let sql = `SELECT p.*, c.nome as categoria_nome, m.nome as marca_nome,
      COALESCE((SELECT SUM(v.estoque) FROM variacoes v WHERE v.produto_id = p.id), 0) as estoque_total
      FROM produtos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      LEFT JOIN marcas m ON p.marca_id = m.id
      WHERE p.ativo = true`;

        const params = [];
        let idx = 1;

        if (categoria) { sql += ` AND p.categoria_id = $${idx++}`; params.push(categoria); }
        if (busca) { sql += ` AND (p.nome ILIKE $${idx} OR p.descricao ILIKE $${idx})`; params.push(`%${busca}%`); idx++; }

        if (ordenar === 'preco_asc') sql += ' ORDER BY p.preco_venda ASC';
        else if (ordenar === 'preco_desc') sql += ' ORDER BY p.preco_venda DESC';
        else if (ordenar === 'mais_vendidos') sql += ' ORDER BY p.total_vendas_mes DESC';
        else sql += ' ORDER BY p.created_at DESC';

        const offset = (page - 1) * limit;
        sql += ` LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(parseInt(limit), parseInt(offset));

        const { rows: produtos } = await pool.query(sql, params);

        res.json({ data: produtos });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/produtos/:id
router.get('/:id', async (req, res) => {
    try {
        const { rows } = await pool.query(`SELECT p.*, c.nome as categoria_nome, m.nome as marca_nome
      FROM produtos p
      LEFT JOIN categorias c ON p.categoria_id = c.id
      LEFT JOIN marcas m ON p.marca_id = m.id
      WHERE p.id = $1`, [req.params.id]);
        if (!rows[0]) return res.status(404).json({ error: 'Produto não encontrado' });

        const { rows: variacoes } = await pool.query('SELECT * FROM variacoes WHERE produto_id = $1', [req.params.id]);

        res.json({ ...rows[0], variacoes });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/produtos (admin)
router.post('/', authMiddleware, async (req, res) => {
    try {
        const { nome, descricao, categoria_id, marca_id, sku, preco_custo, preco_venda, preco_venda_original, tags, variacoes } = req.body;
        if (!nome || !sku) return res.status(400).json({ error: 'Nome e SKU são obrigatórios' });

        // Check SKU uniqueness
        const { rows: existing } = await pool.query('SELECT id FROM produtos WHERE sku = $1', [sku]);
        if (existing.length > 0) return res.status(409).json({ error: 'SKU já existe. Edite o produto existente.' });

        const margem = preco_venda && preco_custo ? (((preco_venda - preco_custo) / preco_venda) * 100).toFixed(2) : 0;

        const { rows: [produto] } = await pool.query(
            `INSERT INTO produtos (nome, descricao, categoria_id, marca_id, sku, preco_custo, preco_custo_medio, preco_venda, preco_venda_original, margem_lucro, tags)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
            [nome, descricao || '', categoria_id || null, marca_id || null, sku,
                preco_custo || 0, preco_custo || 0, preco_venda || 0, preco_venda_original || null,
                margem, JSON.stringify(tags || [])]
        );

        // Create variations
        if (variacoes && variacoes.length > 0) {
            for (const v of variacoes) {
                await pool.query(
                    'INSERT INTO variacoes (produto_id, tamanho, cor, estoque) VALUES ($1, $2, $3, $4)',
                    [produto.id, v.tamanho, v.cor || '', v.estoque || 0]
                );
            }
        }

        res.status(201).json(produto);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/produtos/:id (admin)
router.put('/:id', authMiddleware, async (req, res) => {
    try {
        const { nome, descricao, categoria_id, marca_id, sku, preco_custo, preco_venda, preco_venda_original, tags, ativo, variacoes } = req.body;
        const { rows } = await pool.query('SELECT * FROM produtos WHERE id = $1', [req.params.id]);
        const existing = rows[0];
        if (!existing) return res.status(404).json({ error: 'Produto não encontrado' });

        // Business rules for activation
        if (ativo === true || ativo === 1) {
            const pv = preco_venda || existing.preco_venda;
            if (!pv || pv <= 0) return res.status(400).json({ error: 'Produto não pode ser ativado sem preço de venda' });
            const catId = categoria_id || existing.categoria_id;
            if (!catId) return res.status(400).json({ error: 'Produto não pode ser ativado sem categoria' });
        }

        const margem = (preco_venda || existing.preco_venda) && (preco_custo || existing.preco_custo)
            ? ((((preco_venda || existing.preco_venda) - (preco_custo || existing.preco_custo)) / (preco_venda || existing.preco_venda)) * 100).toFixed(2)
            : existing.margem_lucro;

        await pool.query(
            `UPDATE produtos SET nome=$1, descricao=$2, categoria_id=$3, marca_id=$4, sku=$5, preco_custo=$6, preco_venda=$7, preco_venda_original=$8, margem_lucro=$9, tags=$10, ativo=$11, updated_at=NOW()
      WHERE id = $12`,
            [
                nome || existing.nome, descricao !== undefined ? descricao : existing.descricao,
                categoria_id !== undefined ? (categoria_id || null) : existing.categoria_id,
                marca_id !== undefined ? (marca_id || null) : existing.marca_id,
                sku || existing.sku, preco_custo !== undefined ? preco_custo : existing.preco_custo,
                preco_venda !== undefined ? preco_venda : existing.preco_venda,
                preco_venda_original !== undefined ? (preco_venda_original || null) : existing.preco_venda_original,
                margem, tags ? JSON.stringify(tags) : existing.tags,
                ativo !== undefined ? !!ativo : existing.ativo,
                req.params.id
            ]
        );

        // Update variations if provided
        if (variacoes) {
            const { rows: varExisting } = await pool.query('SELECT id FROM variacoes WHERE produto_id = $1', [req.params.id]);
            const variacoesExistentes = varExisting.map(v => v.id);
            const variacoesParaManter = variacoes.map(v => v.id).filter(Boolean);

            for (const id of variacoesExistentes) {
                if (!variacoesParaManter.includes(id)) {
                    try {
                        await pool.query('DELETE FROM variacoes WHERE id = $1', [id]);
                    } catch (err) {
                        if (err.message.includes('foreign key') || err.code === '23503') {
                            await pool.query('UPDATE variacoes SET ativo = false WHERE id = $1', [id]);
                        } else throw err;
                    }
                }
            }

            for (const v of variacoes) {
                if (v.id && variacoesExistentes.includes(v.id)) {
                    await pool.query(
                        'UPDATE variacoes SET tamanho = $1, cor = $2, estoque = $3, ativo = true WHERE id = $4',
                        [v.tamanho, v.cor || '', v.estoque || 0, v.id]
                    );
                } else {
                    await pool.query(
                        'INSERT INTO variacoes (produto_id, tamanho, cor, estoque) VALUES ($1, $2, $3, $4)',
                        [req.params.id, v.tamanho, v.cor || '', v.estoque || 0]
                    );
                }
            }
        }

        const { rows: [updated] } = await pool.query('SELECT * FROM produtos WHERE id = $1', [req.params.id]);
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/produtos/:id/foto - upload photo
router.post('/:id/foto', authMiddleware, upload.single('foto'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado' });
        const fotoUrl = `/uploads/${req.file.filename}`;
        const { tipo } = req.body; // 'principal' or 'galeria'

        if (tipo === 'galeria') {
            const { rows } = await pool.query('SELECT galeria_fotos FROM produtos WHERE id = $1', [req.params.id]);
            const galeria = rows[0]?.galeria_fotos || [];
            if (galeria.length >= 6) return res.status(400).json({ error: 'Máximo de 6 fotos na galeria' });
            galeria.push(fotoUrl);
            await pool.query(`UPDATE produtos SET galeria_fotos = $1, updated_at = NOW() WHERE id = $2`, [JSON.stringify(galeria), req.params.id]);
        } else {
            await pool.query(`UPDATE produtos SET foto_principal = $1, updated_at = NOW() WHERE id = $2`, [fotoUrl, req.params.id]);
        }

        res.json({ url: fotoUrl });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/produtos/:id (soft delete)
router.delete('/:id', authMiddleware, async (req, res) => {
    try {
        await pool.query(`UPDATE produtos SET ativo = false, updated_at = NOW() WHERE id = $1`, [req.params.id]);
        res.json({ message: 'Produto desativado' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
