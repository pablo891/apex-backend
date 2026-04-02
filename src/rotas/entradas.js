const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');

// POST /api/entradas - register product entry (updates stock automatically)
router.post('/', authMiddleware, async (req, res) => {
    try {
        const { produto_id, variacao_id, quantidade, preco_custo_unitario, fornecedor, nota_fiscal, data_entrada, observacoes, sku } = req.body;

        let prodId = produto_id;

        // If SKU provided, look up product
        if (sku && !prodId) {
            const { rows } = await pool.query('SELECT id FROM produtos WHERE sku = $1', [sku]);
            if (rows[0]) prodId = rows[0].id;
            else return res.status(404).json({ error: 'Produto com este SKU não encontrado. Cadastre o produto primeiro.', sku_not_found: true });
        }

        if (!prodId || !quantidade) return res.status(400).json({ error: 'Produto e quantidade são obrigatórios' });

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // Register entry
            const { rows: [entrada] } = await client.query(
                `INSERT INTO entradas (produto_id, variacao_id, quantidade, preco_custo_unitario, fornecedor, nota_fiscal, data_entrada, observacoes)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
                [prodId, variacao_id || null, quantidade, preco_custo_unitario || 0,
                    fornecedor || null, nota_fiscal || null, data_entrada || new Date().toISOString().split('T')[0], observacoes || null]
            );

            // Update stock
            if (variacao_id) {
                await client.query('UPDATE variacoes SET estoque = estoque + $1 WHERE id = $2', [quantidade, variacao_id]);
            }

            // Update average cost
            if (preco_custo_unitario !== undefined && preco_custo_unitario !== null) {
                const { rows: [prod] } = await client.query('SELECT preco_custo, preco_custo_medio, preco_venda FROM produtos WHERE id = $1', [prodId]);
                const { rows: [stockRow] } = await client.query('SELECT COALESCE(SUM(estoque), 0) as total FROM variacoes WHERE produto_id = $1', [prodId]);
                const totalStock = parseInt(stockRow.total);
                const prevCost = prod.preco_custo_medio || prod.preco_custo;
                const prevStock = Math.max(0, totalStock - quantidade);
                const newAvgCost = prevStock > 0
                    ? ((prevCost * prevStock) + (preco_custo_unitario * quantidade)) / totalStock
                    : preco_custo_unitario;

                const margem = prod.preco_venda ? (((prod.preco_venda - newAvgCost) / prod.preco_venda) * 100).toFixed(2) : 0;
                await client.query(
                    `UPDATE produtos SET preco_custo = $1, preco_custo_medio = $2, margem_lucro = $3, updated_at = NOW() WHERE id = $4`,
                    [preco_custo_unitario, newAvgCost.toFixed(2), margem, prodId]
                );
            }

            // Re-activate product if it was deactivated due to zero stock
            const { rows: [stockCheck] } = await client.query('SELECT COALESCE(SUM(estoque), 0) as total FROM variacoes WHERE produto_id = $1', [prodId]);
            if (parseInt(stockCheck.total) > 0) {
                const { rows: [prodCheck] } = await client.query('SELECT foto_principal, preco_venda, categoria_id FROM produtos WHERE id = $1', [prodId]);
                if (prodCheck.preco_venda > 0 && prodCheck.categoria_id) {
                    await client.query(`UPDATE produtos SET ativo = true, updated_at = NOW() WHERE id = $1`, [prodId]);
                }
            }

            await client.query('COMMIT');
            res.status(201).json(entrada);
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/entradas
router.get('/', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query(`SELECT e.*, p.nome as produto_nome, p.sku, v.tamanho, v.cor
      FROM entradas e JOIN produtos p ON e.produto_id = p.id LEFT JOIN variacoes v ON e.variacao_id = v.id
      ORDER BY e.created_at DESC LIMIT 100`);
        res.json({ data: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
