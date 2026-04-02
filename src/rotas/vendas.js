const express = require('express');
const router = express.Router();
const { pool } = require('../banco-dados');
const { authMiddleware } = require('../intermediarios/autenticacao');
const path = require('path');
const { buildPdf, buildPdfFilename, getConfigMap } = require('../utils/pdf-pedido');

// Helper: get next order number
async function getNextOrderNumber() {
    const { rows } = await pool.query("SELECT numero_pedido FROM vendas ORDER BY created_at DESC LIMIT 1");
    if (rows.length === 0) return 'PED-0001';
    const num = parseInt(rows[0].numero_pedido.split('-')[1]) + 1;
    return `PED-${String(num).padStart(4, '0')}`;
}

// GET /api/vendas
router.get('/', authMiddleware, async (req, res) => {
    try {
        const { status_pedido, status_pagamento, forma_pagamento, cliente, data_inicio, data_fim, page = 1, limit = 20 } = req.query;
        let sql = `SELECT v.*, c.nome as cliente_nome, c.telefone as cliente_telefone FROM vendas v LEFT JOIN clientes c ON v.cliente_id = c.id WHERE 1=1`;
        const params = [];
        let idx = 1;

        if (status_pedido) { sql += ` AND v.status_pedido = $${idx++}`; params.push(status_pedido); }
        if (status_pagamento) { sql += ` AND v.status_pagamento = $${idx++}`; params.push(status_pagamento); }
        if (forma_pagamento) { sql += ` AND v.forma_pagamento = $${idx++}`; params.push(forma_pagamento); }
        if (cliente) { sql += ` AND (c.nome ILIKE $${idx} OR c.telefone ILIKE $${idx})`; params.push(`%${cliente}%`); idx++; }
        if (data_inicio) { sql += ` AND v.created_at >= $${idx++}`; params.push(data_inicio); }
        if (data_fim) { sql += ` AND v.created_at <= $${idx++}`; params.push(data_fim); }

        sql += ' ORDER BY v.created_at DESC';
        const offset = (page - 1) * limit;
        sql += ` LIMIT $${idx++} OFFSET $${idx++}`;
        params.push(parseInt(limit), parseInt(offset));

        const { rows: vendas } = await pool.query(sql, params);

        // Load items for each sale
        for (const v of vendas) {
            const { rows: itens } = await pool.query(
                `SELECT vi.*, p.nome as produto_nome, p.sku, va.tamanho, va.cor
        FROM venda_itens vi JOIN produtos p ON vi.produto_id = p.id LEFT JOIN variacoes va ON vi.variacao_id = va.id WHERE vi.venda_id = $1`,
                [v.id]
            );
            v.itens = itens;
        }

        const { rows: countRows } = await pool.query('SELECT COUNT(*) as total FROM vendas');
        const total = parseInt(countRows[0].total);
        res.json({ data: vendas, total });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/vendas/:id/pdf
router.get('/:id/pdf', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query(`SELECT v.*, c.nome as cliente_nome, c.telefone as cliente_telefone, c.email as cliente_email,
            c.endereco_rua, c.endereco_numero, c.endereco_bairro, c.endereco_cidade, c.endereco_estado, c.endereco_cep
            FROM vendas v LEFT JOIN clientes c ON v.cliente_id = c.id WHERE v.id = $1`, [req.params.id]);
        const venda = rows[0];
        if (!venda) return res.status(404).json({ error: 'Venda não encontrada' });

        const { rows: itens } = await pool.query(`SELECT vi.*, p.nome as produto_nome, p.sku, va.tamanho, va.cor
            FROM venda_itens vi JOIN produtos p ON vi.produto_id = p.id
            LEFT JOIN variacoes va ON vi.variacao_id = va.id WHERE vi.venda_id = $1`, [req.params.id]);

        const config = await getConfigMap(pool);
        const logoPath = path.join(__dirname, '..', 'utils', 'logo-apex.png');

        const filename = buildPdfFilename(venda);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        buildPdf({ venda, itens, config, logoPath, res });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/vendas/:id
router.get('/:id', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query(`SELECT v.*, c.nome as cliente_nome, c.telefone as cliente_telefone, c.email as cliente_email
      FROM vendas v LEFT JOIN clientes c ON v.cliente_id = c.id WHERE v.id = $1`, [req.params.id]);
        const venda = rows[0];
        if (!venda) return res.status(404).json({ error: 'Venda não encontrada' });
        const { rows: itens } = await pool.query(`SELECT vi.*, p.nome as produto_nome, p.sku, p.foto_principal, va.tamanho, va.cor
      FROM venda_itens vi JOIN produtos p ON vi.produto_id = p.id LEFT JOIN variacoes va ON vi.variacao_id = va.id WHERE vi.venda_id = $1`, [req.params.id]);
        res.json({ ...venda, itens });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/vendas
router.post('/', authMiddleware, async (req, res) => {
    try {
        const { cliente_id, itens, desconto, forma_pagamento, status_pagamento, observacoes } = req.body;
        if (!itens || itens.length === 0) return res.status(400).json({ error: 'Adicione ao menos um produto' });

        // Validate required fields on items
        for (const item of itens) {
            if (!item.produto_id) return res.status(400).json({ error: 'produto_id é obrigatório em todos os itens' });
        }

        const numeroPedido = await getNextOrderNumber();

        // Pre-calculate subtotal
        const subtotal = itens.reduce((sum, item) => sum + (item.preco_unitario * item.quantidade), 0);
        const descontoVal = parseFloat(desconto) || 0;
        const valorTotal = subtotal - descontoVal;

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // 1. Create the sale
            const { rows: [venda] } = await client.query(
                `INSERT INTO vendas (numero_pedido, cliente_id, subtotal, desconto, valor_total, forma_pagamento, status_pagamento, status_pedido, observacoes)
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'novo', $8) RETURNING *`,
                [numeroPedido, cliente_id || null, subtotal, descontoVal, valorTotal,
                    forma_pagamento || 'pix', status_pagamento || 'pendente', observacoes || null]
            );

            // 2. Validate stock and insert items
            for (const item of itens) {
                if (item.variacao_id) {
                    const { rows: [variacao] } = await client.query('SELECT * FROM variacoes WHERE id = $1', [item.variacao_id]);
                    if (!variacao || variacao.estoque < item.quantidade) {
                        throw new Error(`Estoque insuficiente para variação ${variacao?.tamanho || ''} ${variacao?.cor || ''}`);
                    }
                    // Decrement stock
                    await client.query('UPDATE variacoes SET estoque = estoque - $1 WHERE id = $2', [item.quantidade, item.variacao_id]);
                }

                const itemSubtotal = item.preco_unitario * item.quantidade;
                await client.query(
                    'INSERT INTO venda_itens (venda_id, produto_id, variacao_id, quantidade, preco_unitario, subtotal) VALUES ($1, $2, $3, $4, $5, $6)',
                    [venda.id, item.produto_id, item.variacao_id || null, item.quantidade, item.preco_unitario, itemSubtotal]
                );
            }

            // 3. Update client total spent
            if (cliente_id) {
                await client.query(`UPDATE clientes SET total_gasto = total_gasto + $1, updated_at = NOW() WHERE id = $2`, [valorTotal, cliente_id]);
            }

            // 4. Update product stats
            for (const item of itens) {
                await client.query(
                    `UPDATE produtos SET total_vendas_mes = total_vendas_mes + $1, ultima_venda_em = NOW(), updated_at = NOW() WHERE id = $2`,
                    [item.quantidade, item.produto_id]
                );
            }

            await client.query('COMMIT');

            const { rows: vendaItens } = await pool.query('SELECT * FROM venda_itens WHERE venda_id = $1', [venda.id]);
            res.status(201).json({ ...venda, itens: vendaItens });
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// PUT /api/vendas/:id - editar venda
router.put('/:id', authMiddleware, async (req, res) => {
    try {
        const { cliente_id, itens, desconto, forma_pagamento, status_pagamento, observacoes, status_pedido } = req.body;
        if (!itens || itens.length === 0) return res.status(400).json({ error: 'Adicione ao menos um produto' });

        for (const item of itens) {
            if (!item.produto_id) return res.status(400).json({ error: 'produto_id é obrigatório em todos os itens' });
        }

        const { rows } = await pool.query('SELECT * FROM vendas WHERE id = $1', [req.params.id]);
        const venda = rows[0];
        if (!venda) return res.status(404).json({ error: 'Venda não encontrada' });

        const { rows: itensAntigos } = await pool.query('SELECT * FROM venda_itens WHERE venda_id = $1', [req.params.id]);

        const oldByVar = {};
        const oldByProd = {};
        for (const it of itensAntigos) {
            if (it.variacao_id) oldByVar[it.variacao_id] = (oldByVar[it.variacao_id] || 0) + it.quantidade;
            oldByProd[it.produto_id] = (oldByProd[it.produto_id] || 0) + it.quantidade;
        }

        const newByVar = {};
        const newByProd = {};
        for (const it of itens) {
            if (it.variacao_id) newByVar[it.variacao_id] = (newByVar[it.variacao_id] || 0) + it.quantidade;
            newByProd[it.produto_id] = (newByProd[it.produto_id] || 0) + it.quantidade;
        }

        const subtotal = itens.reduce((sum, item) => sum + (item.preco_unitario * item.quantidade), 0);
        const descontoVal = parseFloat(desconto) || 0;
        const valorTotal = subtotal - descontoVal;

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // 1. Ajustar estoque por diferença de variação
            const varIds = new Set([...Object.keys(oldByVar), ...Object.keys(newByVar)]);
            for (const varId of varIds) {
                const oldQty = oldByVar[varId] || 0;
                const newQty = newByVar[varId] || 0;
                const delta = newQty - oldQty;
                if (delta > 0) {
                    const { rows: [variacao] } = await client.query('SELECT * FROM variacoes WHERE id = $1', [varId]);
                    if (!variacao || variacao.estoque < delta) {
                        throw new Error(`Estoque insuficiente para variação ${variacao?.tamanho || ''} ${variacao?.cor || ''}`);
                    }
                    await client.query('UPDATE variacoes SET estoque = estoque - $1 WHERE id = $2', [delta, varId]);
                } else if (delta < 0) {
                    await client.query('UPDATE variacoes SET estoque = estoque + $1 WHERE id = $2', [Math.abs(delta), varId]);
                }
            }

            // 2. Atualizar venda
            await client.query(
                `UPDATE vendas SET cliente_id=$1, subtotal=$2, desconto=$3, valor_total=$4, forma_pagamento=$5, status_pagamento=$6, status_pedido=$7, observacoes=$8, updated_at=NOW()
        WHERE id = $9`,
                [
                    cliente_id !== undefined ? (cliente_id || null) : venda.cliente_id,
                    subtotal, descontoVal, valorTotal,
                    forma_pagamento || venda.forma_pagamento,
                    status_pagamento || venda.status_pagamento,
                    status_pedido || venda.status_pedido,
                    observacoes !== undefined ? (observacoes || null) : venda.observacoes,
                    req.params.id
                ]
            );

            // 3. Atualizar itens
            await client.query('DELETE FROM venda_itens WHERE venda_id = $1', [req.params.id]);
            for (const item of itens) {
                const itemSubtotal = item.preco_unitario * item.quantidade;
                await client.query(
                    'INSERT INTO venda_itens (venda_id, produto_id, variacao_id, quantidade, preco_unitario, subtotal) VALUES ($1, $2, $3, $4, $5, $6)',
                    [req.params.id, item.produto_id, item.variacao_id || null, item.quantidade, item.preco_unitario, itemSubtotal]
                );
            }

            // 4. Atualizar total gasto do cliente
            const oldClienteId = venda.cliente_id;
            const newClienteId = cliente_id !== undefined ? (cliente_id || null) : venda.cliente_id;
            const deltaTotal = valorTotal - parseFloat(venda.valor_total);
            if (oldClienteId && newClienteId && oldClienteId === newClienteId) {
                await client.query(`UPDATE clientes SET total_gasto = GREATEST(0, total_gasto + $1), updated_at = NOW() WHERE id = $2`, [deltaTotal, newClienteId]);
            } else {
                if (oldClienteId) {
                    await client.query(`UPDATE clientes SET total_gasto = GREATEST(0, total_gasto - $1), updated_at = NOW() WHERE id = $2`, [parseFloat(venda.valor_total), oldClienteId]);
                }
                if (newClienteId) {
                    await client.query(`UPDATE clientes SET total_gasto = total_gasto + $1, updated_at = NOW() WHERE id = $2`, [valorTotal, newClienteId]);
                }
            }

            // 5. Atualizar stats de produtos
            const prodIds = new Set([...Object.keys(oldByProd), ...Object.keys(newByProd)]);
            for (const prodId of prodIds) {
                const oldQty = oldByProd[prodId] || 0;
                const newQty = newByProd[prodId] || 0;
                const delta = newQty - oldQty;
                if (delta !== 0) {
                    await client.query(
                        `UPDATE produtos SET total_vendas_mes = GREATEST(0, total_vendas_mes + $1), ultima_venda_em = NOW(), updated_at = NOW() WHERE id = $2`,
                        [delta, prodId]
                    );
                }
            }

            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }

        const { rows: [updated] } = await pool.query(`SELECT v.*, c.nome as cliente_nome, c.telefone as cliente_telefone FROM vendas v LEFT JOIN clientes c ON v.cliente_id = c.id WHERE v.id = $1`, [req.params.id]);
        const { rows: itensAtualizados } = await pool.query(`SELECT vi.*, p.nome as produto_nome, p.sku, p.foto_principal, va.tamanho, va.cor
      FROM venda_itens vi JOIN produtos p ON vi.produto_id = p.id LEFT JOIN variacoes va ON vi.variacao_id = va.id WHERE vi.venda_id = $1`, [req.params.id]);
        res.json({ ...updated, itens: itensAtualizados });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// PATCH /api/vendas/:id/status - update order status (used by Kanban)
router.patch('/:id/status', authMiddleware, async (req, res) => {
    try {
        const { status_pedido } = req.body;
        const validStatuses = ['novo', 'confirmado', 'separacao', 'enviado', 'entregue', 'cancelado'];
        if (!validStatuses.includes(status_pedido)) return res.status(400).json({ error: 'Status inválido' });

        const { rows } = await pool.query('SELECT * FROM vendas WHERE id = $1', [req.params.id]);
        const venda = rows[0];
        if (!venda) return res.status(404).json({ error: 'Venda não encontrada' });

        // If cancelling, restore stock
        if (status_pedido === 'cancelado' && venda.status_pedido !== 'cancelado') {
            const { rows: itens } = await pool.query('SELECT * FROM venda_itens WHERE venda_id = $1', [req.params.id]);
            for (const item of itens) {
                if (item.variacao_id) {
                    await pool.query('UPDATE variacoes SET estoque = estoque + $1 WHERE id = $2', [item.quantidade, item.variacao_id]);
                }
            }
            // Reverse client total
            if (venda.cliente_id) {
                await pool.query(`UPDATE clientes SET total_gasto = GREATEST(0, total_gasto - $1), updated_at = NOW() WHERE id = $2`, [parseFloat(venda.valor_total), venda.cliente_id]);
            }
        }

        await pool.query(`UPDATE vendas SET status_pedido = $1, updated_at = NOW() WHERE id = $2`, [status_pedido, req.params.id]);

        const { rows: [updated] } = await pool.query(`SELECT v.*, c.nome as cliente_nome FROM vendas v LEFT JOIN clientes c ON v.cliente_id = c.id WHERE v.id = $1`, [req.params.id]);
        const { rows: itens } = await pool.query(`SELECT vi.*, p.nome as produto_nome, va.tamanho, va.cor FROM venda_itens vi JOIN produtos p ON vi.produto_id = p.id LEFT JOIN variacoes va ON vi.variacao_id = va.id WHERE vi.venda_id = $1`, [req.params.id]);
        res.json({ ...updated, itens });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/vendas/:id — cancela e apaga a venda do histórico
router.delete('/:id', authMiddleware, async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM vendas WHERE id = $1', [req.params.id]);
        const venda = rows[0];
        if (!venda) return res.status(404).json({ error: 'Venda não encontrada' });

        const { rows: itens } = await pool.query('SELECT * FROM venda_itens WHERE venda_id = $1', [req.params.id]);

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // 1. Restaurar estoque das variações
            for (const item of itens) {
                if (item.variacao_id) {
                    await client.query('UPDATE variacoes SET estoque = estoque + $1 WHERE id = $2', [item.quantidade, item.variacao_id]);
                }
            }

            // 2. Reverter total gasto do cliente (se houver)
            if (venda.cliente_id) {
                await client.query(`UPDATE clientes SET total_gasto = GREATEST(0, total_gasto - $1), updated_at = NOW() WHERE id = $2`,
                    [parseFloat(venda.valor_total), venda.cliente_id]);
            }

            // 3. Apagar itens e a venda permanentemente
            await client.query('DELETE FROM venda_itens WHERE venda_id = $1', [req.params.id]);
            await client.query('DELETE FROM vendas WHERE id = $1', [req.params.id]);

            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }

        res.json({ message: 'Venda cancelada e removida do histórico' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
